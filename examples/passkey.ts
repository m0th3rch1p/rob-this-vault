/** A passkey for the terminal: what the phone's chip and its fingerprint reader do. An app in a browser does not need this. */
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";

const SITE = "localhost";
const text = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64url");
const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest();

type Asked = { optionsJSON: { challenge: string } };

/** The site that it belongs to, and the two questions that a browser asks a passkey. Both kits take these from outside. */
export function terminalPasskey() {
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
      startRegistration: async ({ optionsJSON }: Asked) => ({
        ...common,
        response: {
          clientDataJSON: text(clientData("webauthn.create", optionsJSON.challenge)), attestationObject: "", transports: ["internal" as const],
          publicKey: text(publicKey.export({ type: "spki", format: "der" })),
        },
      }),
      startAuthentication: async ({ optionsJSON }: Asked) => {
        const data = clientData("webauthn.get", optionsJSON.challenge);
        const signature = sign("sha256", Buffer.concat([authenticatorData, sha256(data)]), privateKey);
        return { ...common, response: { clientDataJSON: text(data), authenticatorData: text(authenticatorData), signature: text(signature) } };
      },
    },
  };
}
