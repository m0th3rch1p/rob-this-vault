// sw.js on its own: what a push says with no page open, and where a tap leads.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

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
      registration: { showNotification: async (title: string, options: unknown) => shown.push({ title, options }) },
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

test("every kind of push has its own words, with the amount where there is one", async () => {
  const w = worker();
  for (const kind of ["watching", "transfer-queued", "change-queued", "recovery-started", "frozen", "forced", "collected", "unfrozen", "recovered"]) {
    await w.push(JSON.stringify({ kind, amount: kind === "collected" ? 8550 : null, vault: VAULT }));
  }
  assert.equal(new Set(w.shown.map((n) => n.title)).size, 9);
  assert.equal(w.shown[1]!.options.body, "A payment is waiting to leave. Open to stop it. Vault CAAA…AAAA.");
  assert.match(w.shown[5]!.options.body, /^Someone may be forcing the owner to pay\. Do not call/);
  assert.equal(w.shown[6]!.options.body, "$85.50 left when its delay ran out. Vault CAAA…AAAA.");
  assert.equal(w.shown[0]!.options.data.vault, VAULT);
  assert.doesNotMatch(JSON.stringify(w.shown), /!/);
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
