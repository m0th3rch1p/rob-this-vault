// sw.js on its own: what a push says with no page open, and where a tap leads.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { notice } from "../../sdk/src/notices";
import { iconFor } from "../src/icons";

const source = await readFile(new URL("../public/sw.js", import.meta.url), "utf8");
const VAULT = `C${"A".repeat(55)}`;

function worker(pages: Array<{ url: string }> = []) {
  const handlers = new Map<string, (event: any) => void>();
  const shown: Array<{ title: string; options: any }> = [];
  const done: string[] = [];
  runInNewContext(source, {
    self: {
      addEventListener: (name: string, handler: (event: any) => void) => handlers.set(name, handler),
      skipWaiting: () => {},
      registration: {
        showNotification: async (title: string, options: unknown) => shown.push({ title, options }),
        getNotifications: async () => shown.map((n) => ({ data: n.options.data, close: () => done.push(`close ${n.title}`) })),
      },
      clients: {
        matchAll: async () => pages.map((p) => ({ ...p, focus: async () => done.push(`focus ${p.url}`) })),
        openWindow: async (url: string) => done.push(`open ${url}`),
      },
    },
  });
  const fire = async (name: string, event: object) => {
    let waited: Promise<unknown> | null = null;
    handlers.get(name)!({ ...event, waitUntil: (p: Promise<unknown>) => (waited = p) });
    assert.ok(waited, `${name} must keep the worker alive`);
    await waited;
  };
  const push = (data: unknown) => fire("push", { data: data === undefined ? null : { json: () => JSON.parse(data as string) } });
  const tap = (vault: string | null) => fire("notificationclick", { notification: { close: () => done.push("close"), data: { vault } } });
  return { shown, done, push, tap };
}

const KINDS = ["watching", "transfer-queued", "change-queued", "recovery-started", "frozen", "forced", "hidden-alarm", "collected", "unfrozen", "recovered", "listening", "call", "no-pin"] as const;
/** Both say that alerts are on. */
const TITLES = KINDS.length - 1;

test("every kind of push has its own words, the same as on an open page", async () => {
  const w = worker();
  for (const kind of KINDS) for (const minutes of [null, 10, 1440]) {
    const sum = kind === "transfer-queued" || kind === "collected" || kind === "hidden-alarm";
    await w.push(JSON.stringify({ kind, amount: sum ? 8550 : null, ...(minutes ? { at: Date.now() + minutes * 60_000 } : {}), vault: VAULT }));
    const { title, options } = w.shown.at(-1)!;
    assert.deepEqual([title, options.body], notice(kind, sum ? "$85.50" : null, minutes && minutes * 60_000));
    assert.equal(options.data.vault, VAULT);
    assert.equal(options.icon, iconFor(kind), "written out, so there is nothing to download before it shows");
  }
  assert.equal(new Set(w.shown.map((n) => n.title)).size, TITLES);
});

test("the picture on an alert is the app's own, and an alarm looks different", async () => {
  const usual = `data:image/png;base64,${await readFile(new URL("../public/icon-192.png", import.meta.url), "base64")}`;
  for (const kind of KINDS) {
    if (!["forced", "hidden-alarm", "call"].includes(kind)) assert.equal(iconFor(kind), usual);
    else assert.ok(iconFor(kind).startsWith("data:image/png;base64,iVBOR") && iconFor(kind) !== usual, kind);
  }
});

test("a reminder replaces the first alert, and a freeze clears what was waiting", async () => {
  const w = worker();
  const send = (kind: string, item?: number, vault = VAULT) => w.push(JSON.stringify({ kind, amount: 8500, item, vault }));
  await send("transfer-queued", 4);
  await send("transfer-queued", 4);
  await send("transfer-queued", 5);
  const tags = w.shown.map((n) => n.options.tag);
  assert.equal(tags[0], tags[1]);
  assert.notEqual(tags[1], tags[2], "two payments, two notices");
  assert.ok(w.shown.every((n) => n.options.renotify === true), "and it sounds again");
  await send("transfer-queued", 4, `C${"B".repeat(55)}`);
  assert.deepEqual(w.done, []);
  await send("forced");
  assert.deepEqual(w.done, Array(3).fill("close Money is leaving the vault"), "not the other vault's");
});

test("an alert says when, and never asks to be opened", async () => {
  assert.equal(notice("transfer-queued", "$85", 598_000)[1], "$85 is waiting. It leaves in 10 minutes unless someone freezes the vault.");
  assert.equal(notice("transfer-queued", "$85", 86_000_000)[1], "$85 is waiting. It leaves in 24 hours unless someone freezes the vault.");
  assert.equal(notice("transfer-queued", "$85", -5)[1], "$85 is waiting.");
  assert.equal(notice("recovery-started", null, 58_000)[1], "It moves in 1 minute. If the owner did not start this, freeze the vault.");
  // These words got alerts hidden as "Possible spam" on a real phone.
  for (const kind of KINDS) for (const ms of [null, 600_000]) assert.doesNotMatch(notice(kind, null, ms).join(" "), /\bopen (it|to|the)\b|\btap\b|\bstop it\b|!|https?:|C[A-Z2-7]{3}…/i);
});

test("a push that cannot be read still shows something", async () => {
  const w = worker();
  for (const data of [undefined, "not json", "{}", JSON.stringify({ kind: "toString", vault: "javascript:alert(1)" })]) await w.push(data);
  assert.equal(w.shown.length, 4);
  for (const n of w.shown) assert.ok(n.title && n.options.body);
  assert.equal(w.shown[3]!.options.data.vault, null);
});

test("a tap brings forward the watch page of that vault, or opens it", async () => {
  const open = worker([{ url: "https://app.example/" }, { url: `https://app.example/#watch/${VAULT}` }]);
  await open.tap(VAULT);
  assert.deepEqual(open.done, ["close", `focus https://app.example/#watch/${VAULT}`]);
  const none = worker([{ url: "https://app.example/" }]);
  await none.tap(VAULT);
  assert.deepEqual(none.done, ["close", `open /#watch/${VAULT}`]);
});
