// Made-up publish files, for tests and screenshots only. They are never read by a build that ships.
import { mkdtemp, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export async function evidenceFixture({ robbedOnMain = true } = {}): Promise<string> {
  const root = await mkdtemp(join(fileURLToPath(new URL("..", import.meta.url)), ".meta-build-"));
  const id = (c: string) => `C${c.repeat(55)}`;
  const step = (name: string, digit: string) => ({ step: name, ok: true, tx: digit.repeat(64) });
  await writeFile(join(root, "package.json"), JSON.stringify({ repository: "https://example.invalid/fixture" }));
  await writeFile(join(root, "testnet-deployment.json"), JSON.stringify({
    contracts: { "passkey verifier": { id: id("A") } },
    vaults: { demo: id("B"), production: id("D") },
    steps: [step("Thief takes $85", "1"), step("Victim enters the panic code", "2"), step("Recovery finishes", "3")],
  }));
  if (robbedOnMain) await writeFile(join(root, "mainnet-robbery.json"), JSON.stringify({
    dollar: "10000", inTheOpenVault: 50, contracts: { open: id("E") },
    vault: { steps: [step("$40 with the alarm PIN: it waits for a day", "4"), step("The freeze, signed beforehand, is sent", "5"), step("Two of the three guardians move the vault to a new phone", "6")] },
  }));
  return root;
}
