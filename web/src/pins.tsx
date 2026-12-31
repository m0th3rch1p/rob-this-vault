// Choosing the two PINs, on a normal day. The same form for a vault of ours and for savings that another wallet opens.
import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import { pinTrouble, randomBytes, randomPins } from "@rob-this-vault/sdk";
import { Button } from "./parts";
import type { Where } from "./where";

/** Which place the alarm names. The browser asks for it here, on a normal day, and never in front of a robber. */
export function WhereChoice({ where }: { where: Where }) {
  const [real, setReal] = useState(where.real());
  const [asking, setAsking] = useState(false);
  const [refused, setRefused] = useState(false);
  const change = async () => {
    if (asking) return;
    setRefused(false);
    if (real) {
      where.useExample();
      return setReal(false);
    }
    setAsking(true);
    const found = await where.useReal();
    setAsking(false);
    setReal(found);
    setRefused(!found);
  };
  return (
    <div class="wherechoice">
      <p><strong>The alarm also says where you are.</strong> {real ? "It will name the place of this phone. Only your sister’s key can read it." : "In this demo it names a park in Nairobi."}</p>
      <Button kind="quiet" onClick={() => void change()}>{asking ? "Asking your browser…" : real ? "Name the park instead" : "Use my real place"}</Button>
      <div role="status">{refused && <p class="small">Your browser did not give a place. The alarm will name the park.</p>}</div>
    </div>
  );
}

/** `enter`: what the Enter key starts. `children`: the buttons, each with its own way to start. */
export function PinForm<How>({ where, enter, ready, onStart, children }: {
  where: Where; enter: How; ready: boolean; onStart: (how: How, pin: string, alarm: string) => void; children: (start: (how: How) => void) => ComponentChildren;
}) {
  const [pin, setPin] = useState("");
  const [alarm, setAlarm] = useState("");
  const [trouble, setTrouble] = useState<string | null>(null);
  const start = (how: How) => {
    if (!ready) return;
    const wrong = pinTrouble(pin, alarm);
    setTrouble(wrong);
    if (wrong) return document.getElementById(/^\d{4}$/.test(pin) ? "alarm-pin" : "pin")?.focus();
    onStart(how, pin, alarm);
  };
  const field = (id: string, label: string, hint: string, value: string, set: (v: string) => void) => (
    <div class="pinfield">
      <label for={id}>{label}</label>
      <input id={id} type="text" inputMode="numeric" autocomplete="off" maxLength={4} value={value} aria-describedby={`${id}-hint`} aria-invalid={!!trouble || undefined}
        onInput={(e) => { set(e.currentTarget.value.replace(/\D/g, "")); setTrouble(null); }} />
      <p id={`${id}-hint`} class="small">{hint}</p>
    </div>
  );
  return (
    <form noValidate onSubmit={(e) => { e.preventDefault(); start(enter); }}>
      <div class="pinfields">
        {field("pin", "Your PIN", "For every normal day.", pin, setPin)}
        {field("alarm-pin", "Your alarm PIN", "Looks the same to them. Calls for help in secret.", alarm, setAlarm)}
      </div>
      <div role="alert">{trouble && <p class="field-error">{trouble}</p>}</div>
      <Button kind="quiet" onClick={() => { const two = randomPins(randomBytes); setPin(two.pin); setAlarm(two.alarm); setTrouble(null); }}>Pick two for me</Button>
      <WhereChoice where={where} />
      {children(start)}
    </form>
  );
}
