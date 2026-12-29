/** The recorded payments that people watch: real ones on the test network, with the seconds each took (scripts/demands.ts). */
import { rounds } from "../../testnet-demands.json";

export interface Round { pin: "pin" | "alarm"; seconds: number; tx: string }
export const ROUNDS = rounds as Round[];

/** One of each kind, in a random order. Places in the list, as the box counts them. */
export function draw(rounds: Round[], random: (below: number) => number): { first: number; second: number } {
  const of = (pin: Round["pin"]) => rounds.flatMap((r, i) => (r.pin === pin ? [i] : []));
  const [normal, alarm] = (["pin", "alarm"] as const).map((pin) => of(pin)[random(of(pin).length)]!) as [number, number];
  return random(2) ? { first: normal, second: alarm } : { first: alarm, second: normal };
}
