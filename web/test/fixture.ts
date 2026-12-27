// A made-up publish file, for tests and screenshots only. It is never read by a build that ships.
import { mkdtemp, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export async function evidenceFixture(): Promise<string> {
  const root = await mkdtemp(join(fileURLToPath(new URL("..", import.meta.url)), ".meta-build-"));
  const id = (c: string) => `C${c.repeat(55)}`;
  const step = (name: string, digit: string) => ({ step: name, ok: true, tx: digit.repeat(64) });
  await writeFile(join(root, "package.json"), JSON.stringify({ repository: "https://example.invalid/fixture" }));
  await writeFile(join(root, "testnet-deployment.json"), JSON.stringify({
    contracts: { "passkey verifier": { id: id("A") } },
    vaults: { demo: id("B"), production: id("D") },
    steps: [step("Thief takes $85", "1"), step("Victim enters the panic code", "2"), step("Recovery finishes", "3")],
  }));
  return root;
}
