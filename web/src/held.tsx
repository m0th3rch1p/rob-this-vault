// For the helper of a wallet with our latch. A payment that waits there is only written down, so this key can still stop it.
import { useEffect, useRef, useState } from "preact/hooks";
import type { Held, Outcome } from "@rob-this-vault/sdk";
import { about } from "./copy";
import { FreezeButton } from "./watch";

export interface HeldPort {
  readHeld: (address: string, alarmKey: Uint8Array | null) => Promise<Held | null>;
  /** With the alarm key, or with the code from the paper. */
  freezeHeld: (address: string, key: Uint8Array | string) => Promise<Outcome>;
}

/** Read again whenever `news` changes; not at all while it is null. The answer null: no latch of ours, or not known yet. */
export function useHeld(port: HeldPort, address: string, alarmKey: Uint8Array | null, news: unknown): [Held | null, () => void] {
  const [held, setHeld] = useState<Held | null>(null);
  const [turn, setTurn] = useState(0);
  const left = useRef(false);
  useEffect(() => () => { left.current = true; }, []);
  useEffect(() => {
    // An answer that does not come leaves what was there: the money does not move by itself.
    if (news !== null) void port.readHeld(address, alarmKey).then((next) => !left.current && setHeld(next), () => {});
  }, [address, alarmKey, news, turn]);
  return [held, () => setTurn((n) => n + 1)];
}

/** `called`: there was a call for help. Otherwise something large waits, and perhaps it is the owner. `freeze`: with the key that is here. */
export function Keep({ held, called, freeze, onFrozen, kind = "primary" }: { held: Held; called: boolean; freeze?: () => Promise<Outcome>; onFrozen: () => void; kind?: "primary" | "secondary" }) {
  if (held.frozen) return <p><strong>The wallet is frozen. What was waiting is thrown out, and nothing can leave.</strong> The owner opens it again together with a person they chose.</p>;
  if (held.leavesInSeconds === null) return null;
  const when = held.leavesInSeconds > 0 ? <>It can leave in <strong>{about(held.leavesInSeconds, 1)}</strong></> : <strong>It can leave now</strong>;
  return (
    <>
      <p>{called ? <>The money is still there. {when}.</> : <>A payment above the daily limit is waiting. {when}. Is this the owner? If you are not sure, freeze the wallet.</>}</p>
      {held.freezes && freeze && <FreezeButton send={freeze} onFrozen={onFrozen} label="Freeze the wallet" what="wallet" kind={kind} />}
      {held.freezes && called && <p class="small">Whoever holds the phone can see a freeze. Get help on its way first, and freeze before the wait is over.</p>}
    </>
  );
}
