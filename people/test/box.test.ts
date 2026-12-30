import assert from "node:assert/strict";
import { test } from "node:test";
import { Box, LIMITS, type Store } from "../src/box";
import { ROUNDS, draw, type Round } from "../src/rounds";

const PAGE = "https://spot.example";
const TOKEN = "for the owner only";
const rounds: Round[] = [{ pin: "pin", seconds: 1 }, { pin: "alarm", seconds: 2 }, { pin: "alarm", seconds: 3 }];

function setup(ownerToken: string | undefined = TOKEN) {
  const kept = new Map<string, unknown>();
  let now = Date.parse("2026-12-29T18:42:31Z");
  const store: Store = {
    get: async (key) => structuredClone(kept.get(key)) as never,
    put: async (key, value) => { await Promise.resolve(); kept.set(key, structuredClone(value)); },
    delete: async (key) => kept.delete(key),
    list: async ({ prefix }) => new Map([...kept].filter(([key]) => key.startsWith(prefix))) as never,
  };
  const box = new Box({ store, rounds, now: () => now, ownerToken });
  let from = 0;
  const post = async (path: string, body: unknown, headers: Record<string, string> = { origin: PAGE }, ip = `${from++}`) => {
    const r = await box.handle(new Request(`${PAGE}/api/${path}`, { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) }), ip);
    return { status: r.status, body: await r.json() as Record<string, unknown> };
  };
  const owner = async (path = "answers", method = "GET", token = TOKEN) => {
    const r = await box.handle(new Request(`${PAGE}/api/${path}`, { method, headers: { authorization: `Bearer ${token}` } }), `${from++}`);
    return { status: r.status, body: await r.json() as Record<string, any> };
  };
  return { kept, box, post, owner, pass: (ms: number) => { now += ms; } };
}

test("a choice is counted against the recordings, not against what the page says", async () => {
  const { post } = setup();
  const wrong = await post("guess", { first: 0, second: 1, picked: 1, right: true });
  assert.deepEqual([wrong.body.right, wrong.body.alarm, wrong.body.people, wrong.body.rightPeople], [false, 2, 1, 0]);
  const right = await post("guess", { first: 2, second: 0, picked: 1 });
  assert.deepEqual([right.body.right, right.body.alarm, right.body.people, right.body.rightPeople], [true, 1, 2, 1]);
});

test("answers that arrive together are all counted", async () => {
  const { post, owner } = setup();
  await Promise.all(Array.from({ length: 25 }, () => post("guess", { first: 0, second: 1, picked: 2 })));
  const { tally, guesses } = (await owner()).body;
  assert.equal(tally.people, 25);
  assert.equal(tally.right, 25);
  assert.equal(Object.keys(guesses).length, 25);
});

test("words are kept only with permission, and never next to the choice or to what happened", async () => {
  const { post, owner, kept } = setup();
  const one = (await post("guess", { first: 0, second: 1, picked: 2 })).body.id;
  assert.equal((await post("say", { id: one, happened: true, would: "no", words: "Keep this private", name: "Someone" })).status, 200);
  assert.ok(![...kept.values()].some((v) => /private|Someone/.test(JSON.stringify(v))));
  const two = (await post("guess", { first: 0, second: 1, picked: 1 })).body.id as string;
  assert.equal((await post("say", { id: two, happened: false, would: "yes", words: "  I would\n\u0007use it ", name: "Asha", mayPublish: true })).status, 200);
  const { tally, words } = (await owner()).body;
  assert.deepEqual(tally, { people: 2, right: 1, happened: { yes: 1, no: 1 }, would: { yes: 1, maybe: 0, no: 1 } });
  assert.deepEqual(Object.values(words), [{ would: "yes", words: "I would use it", name: "Asha", hour: "2026-12-29T18:00Z" }]);
  assert.ok(!JSON.stringify(words).includes(two));
});

test("the public count does not say what happened to a few people", async () => {
  const { post, owner } = setup();
  const say = async (happened: boolean) => {
    const { id } = (await post("guess", { first: 0, second: 1, picked: 2 })).body;
    await post("say", { id, happened, would: "yes" });
  };
  for (let i = 0; i < 10; i++) await say(true);
  assert.deepEqual((await owner("tally")).body, { people: 10, right: 10, would: { yes: 10, maybe: 0, no: 0 } }, "all the same: it would be true for everybody who left a name");
  for (let i = 0; i < 2; i++) await say(false);
  assert.equal((await owner("tally")).body.happened, undefined);
  await say(false);
  assert.deepEqual((await owner("tally")).body.happened, { yes: 10, no: 3 });
});

test("nobody answers twice for one choice, or without one", async () => {
  const { post } = setup();
  const { id } = (await post("guess", { first: 0, second: 1, picked: 2 })).body;
  const say = { id, happened: false, would: "maybe" };
  assert.equal((await post("say", say)).status, 200);
  assert.equal((await post("say", say)).status, 409);
  assert.equal((await post("say", { ...say, id: crypto.randomUUID() })).status, 404);
});

test("nonsense is refused and changes nothing", async () => {
  const { post, kept } = setup();
  for (const body of [{}, { first: 0, second: 0, picked: 1 }, { first: 1, second: 2, picked: 1 }, { first: 0, second: 9, picked: 1 }, { first: 0, second: 1, picked: 3 }, { first: "0", second: 1, picked: 1 }, "null", "not json"]) {
    assert.equal((await post("guess", body)).status, 400, JSON.stringify(body));
  }
  for (const body of [{ id: 7 }, { id: "guess" }, { id: crypto.randomUUID(), happened: "yes", would: "yes" }, { id: crypto.randomUUID(), happened: true, would: "always" }]) {
    assert.equal((await post("say", body)).status, 400, JSON.stringify(body));
  }
  assert.equal((await post("guess", "x".repeat(LIMITS.body + 1))).status, 413);
  assert.equal((await post("guess", { first: 0, second: 1, picked: 1 }, { origin: "https://elsewhere.example" })).status, 403);
  assert.equal((await post("other", {})).status, 404);
  assert.equal(kept.size, 0);
});

test("one address cannot flood the box", async () => {
  const { post, pass } = setup();
  const again = () => post("guess", { first: 0, second: 1, picked: 1 }, { origin: PAGE }, "same");
  for (let i = 0; i < LIMITS.perMinute; i++) assert.equal((await again()).status, 200);
  assert.equal((await again()).status, 429);
  pass(60_000);
  assert.equal((await again()).status, 200);
});

test("only the owner reads the box or takes words out", async () => {
  const { post, owner } = setup();
  const { id } = (await post("guess", { first: 0, second: 1, picked: 2 })).body;
  await post("say", { id, happened: true, would: "yes", words: "Take this out later", mayPublish: true });
  for (const token of ["", "for the owner onlx", `${TOKEN} `]) if (token.trim() !== TOKEN) assert.equal((await owner("answers", "GET", token)).status, 404);
  const [key] = Object.keys((await owner()).body.words);
  assert.equal((await owner("answers", "DELETE")).status, 400);
  assert.equal((await owner(`answers?id=${key!.slice("words:".length)}`, "DELETE")).body.deleted, true);
  assert.deepEqual((await owner()).body.words, {});
  const closed = setup("");
  assert.equal((await closed.owner("answers", "GET", "")).status, 404);
});

test("everyone sees one payment of each kind, in either order, from all the recordings", () => {
  const seen = new Set<number>();
  let alarmFirst = 0;
  for (let i = 0; i < 4_000; i++) {
    const { first, second } = draw(ROUNDS, (n) => Math.floor(Math.random() * n));
    assert.notEqual(ROUNDS[first]!.pin, ROUNDS[second]!.pin);
    seen.add(first).add(second);
    alarmFirst += Number(ROUNDS[first]!.pin === "alarm");
  }
  assert.equal(seen.size, ROUNDS.length);
  assert.ok(alarmFirst > 1_800 && alarmFirst < 2_200, `${alarmFirst}`);
});
