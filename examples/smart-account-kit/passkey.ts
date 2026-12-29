/** A passkey for the terminal: what the phone's chip and its fingerprint reader do. An app in a browser does not need this. */
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import type { SmartAccountConfig } from "smart-account-kit";

const SITE = "localhost";
const text = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64url");
const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest();

export function terminalPasskey(): Pick<SmartAccountConfig, "webAuthn" | "rpId" | "allowedOrigins"> {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const id = text(randomBytes(32));
  const clientData = (type: string, challenge: string) => Buffer.from(JSON.stringify({ type, challenge, origin: `http://${SITE}`, crossOrigin: false }));
  // The site, then "somebody was there and showed a finger", then a counter that passkeys leave at 0.
  const authenticatorData = Buffer.concat([sha256(SITE), Buffer.from([0x1d, 0, 0, 0, 0])]);
  const common = { id, rawId: id, type: "public-key" as const, clientExtensionResults: {} };
  return {
    rpId: SITE,
    allowedOrigins: [`http://${SITE}`],
    webAuthn: {
      startRegistration: async ({ optionsJSON }) => ({
        ...common,
        response: {
          clientDataJSON: text(clientData("webauthn.create", optionsJSON.challenge)), attestationObject: "", transports: ["internal"],
          publicKey: text(publicKey.export({ type: "spki", format: "der" })),
        },
      }),
      startAuthentication: async ({ optionsJSON }) => {
        const data = clientData("webauthn.get", optionsJSON.challenge);
        const signature = sign("sha256", Buffer.concat([authenticatorData, sha256(data)]), privateKey);
        return { ...common, response: { clientDataJSON: text(data), authenticatorData: text(authenticatorData), signature: text(signature) } };
      },
    },
  };
}
