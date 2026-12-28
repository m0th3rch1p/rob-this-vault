// Makes a VAPID key pair. The private half goes only into the file named; the public half is printed.
import { webcrypto } from "node:crypto";
import { writeFile } from "node:fs/promises";

const file = process.argv[2];
if (!file) {
  console.error("usage: node push/scripts/vapid.mjs <file for the private key>");
  process.exit(2);
}
const { privateKey, publicKey } = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const base64url = async (format, key) => Buffer.from(await webcrypto.subtle.exportKey(format, key)).toString("base64url");
try {
  // `wx`: never overwrite, so an existing key (or a link left in its place) is safe.
  await writeFile(file, await base64url("pkcs8", privateKey), { mode: 0o600, flag: "wx" });
} catch (error) {
  console.error(error.code === "EEXIST" ? "That file already exists. Nothing was written." : `Could not write the file (${error.code}).`);
  process.exit(1);
}
console.log(await base64url("raw", publicKey));
