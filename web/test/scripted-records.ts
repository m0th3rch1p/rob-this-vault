// Stands in for src/records.ts in the `--scripted` build only. No server is asked.
//   ?claims=wrong   one claim does not hold      ?claims=stuck   one gets no answer the first time      ?claims=lost   the list does not load the first time
//   ?claims=held    no answer before window.answer() is called
import type { Part } from "../../scripts/checks";
import { SENTINEL } from "./scripted-engine";

export const banner: string | null = `${SENTINEL}. Nothing on this page is real.`;
const like = new URLSearchParams(location.search).get("claims");
const soon = () => new Promise((done) => setTimeout(done, 60));
const held = like === "held" ? new Promise<void>((done) => { (window as unknown as { answer: () => void }).answer = done; }) : null;
const asked: Record<string, number> = {};
(window as unknown as { asked: typeof asked }).asked = asked;

const part = (about: string, name: string, run: Part["run"]): Part => ({
  about,
  run: async (check) => {
    asked[name] = (asked[name] ?? 0) + 1;
    await (held ?? soon());
    await run(check);
  },
});

export async function loadChecks(): Promise<Part[]> {
  asked.list = (asked.list ?? 0) + 1;
  if (like === "lost" && asked.list === 1) throw new Error("scripted");
  return [
    part("The call for help", "payments", async (check) => {
      check("Both payments ask for the same", true, "180 of 180");
      await soon();
      check("Only one of them calls for help", like !== "wrong", "from -1.2892, 36.8169", "https://example.invalid/tx/1");
    }),
    part("The call for help", "phone", async (check) => check("The story on a phone", true)),
    part("The vault", "vault", async (check) => {
      if (like === "stuck" && asked.vault === 1) throw new Error("scripted");
      check("The vault runs the published code", true, "dc9273f3…", "https://example.invalid/contract/1");
    }),
  ];
}
