// The stolen phone, in your hand. The vault is on Stellar's main network, and so are the answers.
import { useState } from "preact/hooks";
import { PHONE_WORDS, type RobAnswer, type RobId } from "@rob-this-vault/sdk";
import { robOpenVault } from "./engine";
import { Button } from "./parts";

const LABELS: Record<RobId, string> = {
  send: "Send 0.01 to yourself",
  all: "Ask for all of it, for later",
  thaw: "Lift the freeze",
  helpers: "Put your friends in charge",
};
/** What the vault means by its number. */
const WHY: Record<number, string> = { 107: "Frozen", 3002: "It takes a second key" };

export function StolenPhone({ open }: { open: NonNullable<typeof __EVIDENCE__.open> }) {
  const [answers, setAnswers] = useState<RobAnswer[]>([]);
  const [state, setState] = useState<"new" | "asking" | "done" | "silent">("new");
  const [left, setLeft] = useState(open.coins);
  const holes = answers.filter((a) => !a.refused);

  const rob = async () => {
    setAnswers([]);
    setState("asking");
    try {
      const { left } = await robOpenVault((answer) => setAnswers((old) => [...old, answer]));
      setLeft(Number(left) / 1e7);
      setState("done");
    } catch {
      setState("silent");
    }
  };

  return (
    <div class="stolen">
      <h3>On Stellar’s main network, in five seconds</h3>
      <div class="handset">
        <p class="handset-state">Stolen. Unlocked.</p>
        <p class="handset-label">Savings vault</p>
        <p class="handset-amount">{left} <small>KALE</small></p>
        {answers.length > 0 && (
          <ul class="tries">
            {answers.map(({ id, refused }) => (
              <li key={id}>
                <span class="try">{LABELS[id]}</span>
                <span class={`mark ${refused ? "tone-refused" : ""}`}>{refused ? "Refused" : "Works"}</span>
                {refused && <span class="why">{WHY[refused.code] ?? refused.name}, #{refused.code}</span>}
              </li>
            ))}
          </ul>
        )}
        <Button kind="secondary" disabled={state === "asking"} onClick={() => void rob()}>
          {state === "asking" ? "Asking the network…" : state === "new" ? "Take the money" : "Try again"}
        </Button>
      </div>
      <p class="small" role="status">
        {state === "done" && (holes.length
          ? "You found a way in. Nothing was sent. Please tell us."
          : `You signed all four with the owner’s key, and the main network refused them. The money is still there.`)}
        {state === "silent" && "The main network did not answer. Try again in a moment."}
        {state === "new" && "The owner’s sister froze this vault, and we left it like that. Its stolen phone is yours now."}
      </p>
      <p class="small">
        The money is play money: KALE is a coin worth next to nothing. The lock is the real one. Everybody has the phone’s key: it is the SHA-256 of “{PHONE_WORDS}”. The network runs the vault’s program and says what it would do, so nothing is sent. <a href={open.url} target="_blank" rel="noreferrer">See the vault</a>{__EVIDENCE__.code && <>, or <a href={`${__EVIDENCE__.code}/blob/main/docs/DEPLOYMENT.md#robbed-on-the-main-network`} target="_blank" rel="noreferrer">how it was robbed</a></>}.
      </p>
    </div>
  );
}
