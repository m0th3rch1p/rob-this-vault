#!/usr/bin/env node
/**
 * Hygiene checks for the public repository. No dependencies.
 *
 *   node scripts/check-repo.mjs              check the tree
 *   node scripts/check-repo.mjs --release    also fail on unfilled facts and stale evidence
 *   node scripts/check-repo.mjs --self-test  plant violations and expect each one to be caught
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { run as renderEvidence } from "./render-evidence.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SKIP_DIRS = new Set([".git", ".cache", "node_modules", "dist", "target"]);
const LOCKFILE = /(^|\/)(package-lock\.json|Cargo\.lock)$/;

function listFiles(root) {
  try {
    const out = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
      { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 1 << 26 });
    const files = out.split("\0").filter(Boolean);
    if (files.length) {
      return files.filter((f) => !f.split("/").some((part) => SKIP_DIRS.has(part)) && existsSync(join(root, f)));
    }
  } catch {
    // Not a git checkout: walk the folder.
  }
  const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return SKIP_DIRS.has(entry.name) ? [] : walk(path);
    return entry.isFile() ? [relative(root, path).split(sep).join("/")] : [];
  });
  return walk(root);
}

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function crc16(bytes) {
  let crc = 0;
  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) crc = ((crc << 1) ^ (crc & 0x8000 ? 0x1021 : 0)) & 0xffff;
  }
  return crc;
}

/** A Stellar secret seed: right shape and a valid StrKey checksum. */
function isSecretSeed(text) {
  const bits = [...text].map((c) => BASE32.indexOf(c).toString(2).padStart(5, "0")).join("");
  const bytes = bits.match(/.{8}/g).map((b) => parseInt(b, 2));
  const crc = crc16(bytes.slice(0, 33));
  return bytes[0] === 0x90 && bytes[33] === (crc & 0xff) && bytes[34] === crc >> 8;
}

/** An all-zero seed, built at run time so that no seed is written in this file. */
function sampleSeed() {
  const bytes = [0x90, ...Array(32).fill(0)];
  const crc = crc16(bytes);
  const bits = [...bytes, crc & 0xff, crc >> 8].map((b) => b.toString(2).padStart(8, "0")).join("");
  return bits.match(/.{5}/g).map((five) => BASE32[parseInt(five, 2)]).join("");
}

const LINE_RULES = [
  { name: "private path", pattern: /(?<![\w.-])\/(?:ope|home)\/[A-Za-z0-9_]/g },
  { name: "email address", pattern: /[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[A-Za-z]{2,}\b/g, skipLockfiles: true,
    allow: (m) => /^(noreply|no-reply|git)@|@users\.noreply\.github\.com$|@example\.(com|org)$/i.test(m) },
  { name: "Stellar secret seed", pattern: /\bS[A-Z2-7]{55}\b/g, allow: (m) => !isSecretSeed(m) },
  { name: "PEM key", pattern: /-----BEGIN [A-Z0-9 ]*KEY-----/g },
  { name: "Kenyan phone number", skipLockfiles: true,
    pattern: /(?<![\w.])(?:\+254|254|0)[ -]?[17]\d{2}[ -]?\d{3}[ -]?\d{3}(?![\w]|\.\d)/g },
  { name: "internal ticket id", pattern: /\b(?:R9-\d+|WS\d+|D9\d\d)\b/g, skipLockfiles: true },
  { name: "copyleft licence text", pattern: /\bA[G]PL|GNU AFF[E]RO/gi },
];

function checkLines(file, text, problems) {
  text.split("\n").forEach((line, index) => {
    for (const rule of LINE_RULES) {
      if (rule.skipLockfiles && LOCKFILE.test(file)) continue;
      for (const [match] of line.matchAll(rule.pattern)) {
        if (!rule.allow?.(match)) problems.push(`${file}:${index + 1}: ${rule.name}`);
      }
    }
  });
}

const escapes = (root, from, spec) => {
  const target = relative(root, resolve(root, dirname(from), spec));
  return target === ".." || target.startsWith(`..${sep}`);
};

function checkImports(root, file, text, problems) {
  const patterns = [];
  if (/\.(ts|tsx|js|mjs|cjs)$/.test(file)) {
    patterns.push(/(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*|new URL\(\s*)["'](\.[^"'\n]*)["']/g);
  }
  if (/\.toml$/.test(file)) patterns.push(/\bpath\s*=\s*"([^"]+)"/g);
  if (/(^|\/)(package|tsconfig[\w.-]*)\.json$/.test(file)) patterns.push(/"(?:file:|link:)?(\.\.\/[^"]*)"/g);
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      if (escapes(root, file, match[1])) problems.push(`${file}: path leaves the repository: ${match[1]}`);
    }
  }
}

const withoutCode = (text) => text.replace(/^```[\s\S]*?^```/gm, "").replace(/`[^`\n]*`/g, "``");

/** The names that GitHub gives to the headings of a page, so that a link can point at one. */
function headings(text) {
  const seen = new Map();
  return new Set([...text.replace(/^```[\s\S]*?^```/gm, "").matchAll(/^#{1,6} +(.+?) *$/gm)].map(([, title]) => {
    const plain = title.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").toLowerCase();
    const name = plain.replace(/[^\p{L}\p{N}\p{M} _-]/gu, "").replace(/ /g, "-");
    const before = seen.get(name) ?? 0;
    seen.set(name, before + 1);
    return before ? `${name}-${before}` : name;
  }));
}

function checkLinks(root, file, text, problems) {
  for (const [, target] of withoutCode(text).matchAll(/\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(target)) continue;
    const [name, section] = target.split("#").map(decodeURIComponent);
    const path = resolve(root, dirname(file), name || file.split("/").pop());
    if ((name && escapes(root, file, name)) || !existsSync(path)) {
      problems.push(`${file}: broken relative link: ${target}`);
    } else if (section && path.endsWith(".md") && !headings(readFileSync(path, "utf8")).has(section)) {
      problems.push(`${file}: link to a section that is not there: ${target}`);
    }
  }
}

function checkExplorerLinks(file, text, recorded, problems) {
  const links = /stellar\.expert\/explorer\/\w+\/(tx|contract)\/([0-9a-fA-F]{64}|C[A-Z2-7]{55})/g;
  for (const [, kind, id] of text.matchAll(links)) {
    if (!recorded.includes(id)) {
      problems.push(`${file}: explorer ${kind} ${id.slice(0, 12)}... is not in our evidence files`);
    }
  }
}

function checkLicences(root, files, problems) {
  const licence = join(root, "LICENSE");
  if (!existsSync(licence) || !/Apache License\s+Version 2\.0/.test(readFileSync(licence, "utf8"))) {
    problems.push("LICENSE: the Apache 2.0 text is missing");
  }
  for (const file of files) {
    if (/(^|\/)package\.json$/.test(file)) {
      const value = JSON.parse(readFileSync(join(root, file), "utf8")).license;
      if (value !== "Apache-2.0") problems.push(`${file}: license is ${value ?? "not set"}, expected Apache-2.0`);
    } else if (/(^|\/)Cargo\.toml$/.test(file)) {
      const text = readFileSync(join(root, file), "utf8");
      for (const [, value] of text.matchAll(/^license\s*=\s*"([^"]*)"/gm)) {
        if (value !== "Apache-2.0") problems.push(`${file}: license is ${value}, expected Apache-2.0`);
      }
      if (/^\[package\]/m.test(text) && !/^license(\.workspace)?\s*=/m.test(text)) {
        problems.push(`${file}: license is not set`);
      }
    }
  }
}

export function check(root, { release = false } = {}) {
  const problems = [];
  const files = listFiles(root);
  const [recorded, ...others] = ["testnet-deployment.json", "testnet-demands.json", "mainnet-alarm.json", "mainnet-robbery.json", "mainnet-payments.json"]
    .map((name) => join(root, name))
    .map((path) => (existsSync(path) ? readFileSync(path, "utf8") : ""));

  for (const file of files) {
    const buffer = readFileSync(join(root, file));
    if (buffer.includes(0)) continue;
    const text = buffer.toString("utf8");
    checkLines(file, text, problems);
    checkImports(root, file, text, problems);
    if (!file.endsWith(".md")) continue;
    checkLinks(root, file, text, problems);
    checkExplorerLinks(file, text, [recorded, ...others].join(""), problems);
    if (release) {
      // Markers written as inline code are documentation about markers.
      for (const [, name] of withoutCode(text).matchAll(/<!-- FILL:([\w-]+) -->/g)) {
        problems.push(`${file}: unfilled fact: ${name}`);
      }
    }
  }
  checkLicences(root, files, problems);
  if (release) {
    if (!recorded) problems.push("testnet-deployment.json: missing");
    for (const file of renderEvidence(root, { check: true }).stale) {
      problems.push(`${file}: evidence tables are out of date`);
    }
  }
  return problems;
}

/** Plants one violation per rule in a throwaway folder. Strings are split so this file stays clean. */
function selfTest() {
  const base = join(ROOT, ".cache");
  mkdirSync(base, { recursive: true });
  const dir = mkdtempSync(join(base, "check-"));
  const cases = [
    ["private path", "a.md", "see /ho" + "me/someone/notes"],
    ["email address", "a.md", "write to someone" + "@mail.test-domain.com"],
    ["Stellar secret seed", "a.md", `key ${sampleSeed()}`],
    ["PEM key", "a.md", "-----BEGIN " + "PRIVATE KEY-----"],
    ["Kenyan phone number", "a.md", "call +2547" + "12345678"],
    ["internal ticket id", "a.md", "fixed in R9" + "-72"],
    ["copyleft licence text", "a.md", "GNU AFF" + "ERO"],
    ["path leaves the repository", "a.ts", `import x from "${"../".repeat(3)}outside.js";`],
    ["broken relative link", "a.md", "[x](./nope" + ".md)"],
    ["link to a section that is not there", "a.md", "# One\n\n[x](#two)"],
    ["is not in our evidence files", "a.md", `https://stellar.expert/explorer/testnet/tx/${"a".repeat(64)}`],
    ["unfilled fact", "a.md", "<!-- FI" + "LL:live-url -->"],
    ["license is", "package.json", '{ "license": "MIT" }'],
  ];
  const failed = [];
  try {
    for (const [expected, name, body] of cases) {
      const sub = mkdtempSync(join(dir, "case-"));
      writeFileSync(join(sub, name), `${body}\n`);
      writeFileSync(join(sub, "LICENSE"), "Apache License\nVersion 2.0\n");
      // The temporary folder is git-ignored here, so give it its own repository boundary.
      execFileSync("git", ["init", "-q"], { cwd: sub });
      if (!check(sub, { release: true }).some((p) => p.includes(expected))) failed.push(expected);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  if (failed.length) {
    console.error(`Self-test failed; not caught: ${failed.join(", ")}`);
    process.exit(1);
  }
  console.log(`Self-test passed: ${cases.length} planted violations caught.`);
}

if (process.argv.includes("--self-test")) {
  selfTest();
} else {
  const release = process.argv.includes("--release");
  const problems = check(ROOT, { release });
  if (problems.length) {
    console.error(problems.join("\n"));
    console.error(`\n${problems.length} problem(s).`);
    process.exit(1);
  }
  console.log(`Repository checks passed${release ? " (release)" : ""}.`);
}
