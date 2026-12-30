// What the tests and the demo stand on: the local server, and a browser that will not start must fail the run, not hang it.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
// @ts-expect-error plain JS modules
import { serve } from "../serve.mjs";

test("a passkey needs a name, so whoever opens the local page by its number is sent to the name", async () => {
  const server = await serve({ dir: fileURLToPath(new URL("../public", import.meta.url)), port: 0 });
  const { port } = server.address() as AddressInfo;
  try {
    const answer = await fetch(`http://127.0.0.1:${port}/favicon.svg?a=1`, { redirect: "manual" });
    assert.deepEqual([answer.status, answer.headers.get("location")], [302, `http://localhost:${port}/favicon.svg?a=1`]);
    assert.equal((await fetch(`http://127.0.0.1:${port}/favicon.svg`)).status, 200);
  } finally {
    server.close();
    server.closeAllConnections();
  }
});

test("the harness lets go of its server when the browser cannot launch", () => {
  const run = spawnSync(
    process.execPath,
    ["--import", "tsx", "--input-type=module", "-e", 'const { start } = await import("./test/harness.ts"); await start();'],
    { cwd: fileURLToPath(new URL("..", import.meta.url)), env: { ...process.env, TEST_BROWSER: "", CHROME: "/nonexistent/chrome" }, timeout: 90_000, encoding: "utf8" },
  );
  assert.equal(run.signal, null, "the process had to be killed: it hung");
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /nonexistent/);
});
