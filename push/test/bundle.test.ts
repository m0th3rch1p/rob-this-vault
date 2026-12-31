// What would be uploaded: one file for a runtime without Node, and nothing that logs.
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = fileURLToPath(new URL("..", import.meta.url));

test("the worker bundles without Node built-ins and exports its two Durable Objects", async () => {
  const result = await build({ absWorkingDir: root, entryPoints: ["src/index.ts"], bundle: true, format: "esm", platform: "neutral", mainFields: ["module", "main"], write: false, metafile: true, logLevel: "silent" });
  for (const name of ["PushHub", "CallHub"]) assert.match(result.outputFiles[0]!.text, new RegExp(`export \\{[^}]*${name}`));
  assert.deepEqual(Object.keys(result.metafile.inputs).filter((i) => /(^|\/)(test|web)\//.test(i) && !i.includes("node_modules")), []);
  const config = await readFile(`${root}wrangler.jsonc`, "utf8");
  assert.match(config, /"name": "rob-this-vault-push"/);
  // What is online already must never change. A new object comes with a step of its own.
  assert.match(config, /"migrations": \[\{ "tag": "v1", "new_sqlite_classes": \["PushHub"\] \}, \{ "tag": "v2", "new_sqlite_classes": \["CallHub"\] \}\]/);
});

test("nothing logs, so no endpoint can end up in a log", async () => {
  for (const file of await readdir(`${root}src`)) assert.doesNotMatch(await readFile(`${root}src/${file}`, "utf8"), /console\./, file);
});
