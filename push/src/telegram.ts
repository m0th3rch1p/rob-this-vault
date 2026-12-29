/**
 * The same alerts as Telegram messages, for a phone that sleeps through a web notification. What matters most is sent again
 * every round until somebody taps "I've seen it". The bot knows a chat only after that person has opened its link.
 */
import { toHex, utf8 } from "../../sdk/src/bytes";
import { notice, type NoticeKind } from "../../sdk/src/notices";
import { isVaultAddress } from "./validate";
import type { Delivery, PushFetch } from "./webpush";

const API = "https://api.telegram.org";
const PAGE = "https://maweng-orbit.binasta.workers.dev/#watch/";
const CHAT = "telegram:";

export const endpointOfChat = (chat: number): string => `${CHAT}${chat}`;
export const chatOf = (endpoint: string): number | null => (endpoint.startsWith(CHAT) ? Number(endpoint.slice(CHAT.length)) : null);

const dollars = (cents: number | null): string | null => (cents === null ? null : `$${(cents / 100).toFixed(2).replace(/\.00$/, "")}`);

/** `rings`: it will be sent again unless somebody answers. */
export interface TelegramAlert { kind: NoticeKind; amount: number | null; at?: number | undefined; vault: string; rings: boolean }

export function message(chat: number, { kind, amount, at, vault, rings }: TelegramAlert, now: number): object {
  const [title, body] = notice(kind, dollars(amount), at === undefined ? null : at - now);
  return {
    chat_id: chat,
    text: `${title}\n\n${body}`,
    reply_markup: { inline_keyboard: [
      ...(kind === "hidden-alarm" ? [[{ text: "Freeze the vault now", callback_data: `freeze:${vault}` }]] : []),
      ...(rings ? [[{ text: "I’ve seen it", callback_data: `seen:${vault}` }]] : []),
      [{ text: "Open the vault’s page", url: `${PAGE}${vault}` }],
    ] },
  };
}

export async function send(fetchFn: PushFetch, token: string, chat: number, alert: TelegramAlert, now: number): Promise<Delivery> {
  try {
    const { status } = await fetchFn(`${API}/bot${token}/sendMessage`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(message(chat, alert, now)),
      redirect: "manual", signal: AbortSignal.timeout(10_000),
    });
    if (status === 200) return "sent";
    // 403: this person has blocked the bot. 400: Telegram will not take this message however often it is sent.
    return status === 403 ? "gone" : status === 400 ? "drop" : "retry";
  } catch {
    return "retry";
  }
}

/** What Telegram has to send along with every call, so that nobody else can make one. scripts/telegram.mjs works it out the same way. */
export async function webhookSecret(token: string): Promise<string> {
  return toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", utf8(`webhook:${token}`) as BufferSource)));
}

export type Said = { chat: number } & ({ does: "watch"; vault: string } | { does: "join"; code: string } | { does: "seen" | "freeze"; vault: string; query: string } | { does: "stop" } | { does: "help" });

/** What a person did, or null for anything else. Only private chats: a group would tell everyone in it. */
export function understand(update: unknown): Said | null {
  const { message: m, callback_query: q } = (update ?? {}) as {
    message?: { chat?: { id?: unknown; type?: unknown }; text?: unknown };
    callback_query?: { id?: unknown; data?: unknown; message?: { chat?: { id?: unknown; type?: unknown } } };
  };
  const chat = m?.chat ?? q?.message?.chat;
  if (chat?.type !== "private" || !Number.isSafeInteger(chat.id)) return null;
  const from = { chat: chat.id as number };
  if (q) {
    const [does, vault] = typeof q.data === "string" ? q.data.split(":") : [];
    return (does === "seen" || does === "freeze") && isVaultAddress(vault) && typeof q.id === "string" ? { ...from, does, vault, query: q.id } : null;
  }
  if (typeof m?.text !== "string") return null;
  const [command, what] = m.text.trim().split(/\s+/);
  if (command === "/stop") return { ...from, does: "stop" };
  if (command === "/start" && isVaultAddress(what)) return { ...from, does: "watch", vault: what };
  return command === "/start" && /^[0-9a-f]{32}$/.test(what ?? "") ? { ...from, does: "join", code: what! } : { ...from, does: "help" };
}

/** Telegram carries out what the answer to its call asks for, which saves a request. */
export const say = (chat: number, text: string): object => ({ method: "sendMessage", chat_id: chat, text });
export const acknowledge = (query: string, text: string): object => ({ method: "answerCallbackQuery", callback_query_id: query, text });

export const WORDS = {
  watching: "Alerts are on for this vault.\n\nIf money is waiting to leave, or the alarm PIN is used, this chat rings every 20 seconds for 10 minutes, until you tap “I’ve seen it”. "
    + "For a louder ring, choose a long sound for this chat in Telegram.\n\nAlerts last 7 days. Open the same link again to keep them. Send /stop to end them.",
  helping: "You are a helper of this vault.\n\nIf its owner uses the alarm PIN, this chat rings every 20 seconds for 10 minutes, until you tap “I’ve seen it”. The person who is forcing them cannot see that. "
    + "Do not call or message the owner then. The vault freezes by itself before money can leave, or at once when you tap “Freeze the vault now”.\n\nThis lasts 7 days. Send /stop to end it.",
  freezing: "Freezing the vault. This chat tells you when it is done.",
  calm: "There is no alarm on this vault now.",
  used: "That link was used already, or is older than an hour. Get a new one on the vault’s page.",
  help: "Open a vault’s watch page and tap “Ring me on Telegram”. Then this chat rings when money is leaving that vault. Send /stop to end all alerts.",
  stopped: "Alerts are off. This service has forgotten this chat.",
  seen: "It stops ringing. The next change rings again.",
  unknown: "That is not a vault of this demo.",
  full: "No more alerts can be added for this vault.",
  later: "The network did not answer. Open the link again in a minute.",
} as const;
