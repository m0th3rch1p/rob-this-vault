// Connects the bot that @BotFather made to the alert service. The token stays in its file and is never printed.
//   node push/scripts/telegram.mjs <file with the bot token> <address of the alert service>
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

const [file, service] = process.argv.slice(2);
if (!file || !service?.startsWith("https://")) {
  console.error("usage: node push/scripts/telegram.mjs <file with the bot token> <https address of the alert service>");
  process.exit(2);
}
const token = (await readFile(file, "utf8")).trim();
if (!/^\d+:[\w-]{30,}$/.test(token)) {
  console.error("That file does not hold a bot token.");
  process.exit(1);
}
async function call(method, body = {}) {
  const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000),
  }).catch(() => null);
  const answer = await response?.json().catch(() => null);
  if (!answer?.ok) {
    console.error(`${method}: ${answer?.description ?? "Telegram did not answer"}`);
    process.exit(1);
  }
  return answer.result;
}
const { username } = await call("getMe");
await call("setWebhook", {
  url: `${service.replace(/\/+$/, "")}/telegram`,
  // The service works it out from the token too, so there is one secret to keep, not two.
  secret_token: createHash("sha256").update(`webhook:${token}`).digest("hex"),
  allowed_updates: ["message", "callback_query"],
  drop_pending_updates: true,
});
await call("setMyCommands", { commands: [{ command: "stop", description: "End all alerts" }] });
await call("setMyDescription", { description: "Rings you when money is about to leave a vault you watch, or when its owner used the alarm PIN. Open a vault’s watch page to start. Stellar testnet demo." });
console.log(username);
