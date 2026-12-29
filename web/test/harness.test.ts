// A browser that will not start must fail the run, not hang it.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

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
