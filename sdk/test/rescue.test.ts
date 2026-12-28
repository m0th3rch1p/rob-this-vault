import assert from "node:assert/strict";
import { test } from "node:test";
import { p256Verify } from "../src/p256";
import { createGuardian, createRescue, type Mailbox } from "../src/rescue";
import { checkNumber, decodeRequest, encodeRequest, mailboxOf, readApproval, requestDigest } from "../src/rescue-request";
import { recoveryChallenge } from "../src/contract";
import { encodePanicCode } from "../src/panic";
import { memoryStorage } from "../src/store";
import { FakeChain, NET, fakePasskeys, harness } from "./fake-chain";

const VAULT = "CCLQARE4JWWELWUDPVFEVL6GCFUX53MA7CQ6RPDMDVGNORW3YUY4PVDN";

function memoryMailbox(): Mailbox & { notes: Map<string, string[]>; down: boolean } {
  const notes = new Map<string, string[]>();
  return {
    notes, down: false,
    async leave(box, note) {
      if (this.down) return false;
      notes.set(box, [...(notes.get(box) ?? []), note]);
      return true;
    },
    async read(box) {
      if (this.down) throw new Error("down");
      return notes.get(box) ?? [];
    },
  };
}

/** Every phone has its own storage; only the ledger and the mailbox are shared. */
async function people() {
  const chain = new FakeChain();
  const { engine } = harness({ chain });
  await engine.create("browser-key");
  const mailbox = memoryMailbox();
  const codes = engine.getState().helperCodes!;
  const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));
  const phone = (storage = memoryStorage()) => createRescue({ net: NET, chain, passkeys: fakePasskeys(), storage, mailbox, random }, VAULT);
  const guardian = (link: string) => createGuardian({ net: NET, chain, mailbox }, link);
  chain.calls = [];
  return { chain, engine, codes, mailbox, phone, guardian };
}

const fails = (out: object | null, text: RegExp) => {
  assert.equal((out as { status?: string }).status, "problem");
  assert.match((out as { detail: string }).detail, text);
};

test("two guardians on their own phones move the vault to a phone that knew nothing", async () => {
  const { chain, codes, phone, guardian, engine } = await people();
  const fresh = phone();
  assert.equal(await fresh.makeKey("browser-key"), null);
  assert.equal(await fresh.ask([0, 2]), null);
  const { link, check } = fresh.state().request!;
  const request = decodeRequest(link);
  assert.ok(p256Verify(request.newOwner.publicKey, recoveryChallenge(VAULT, request.newOwner), request.proof));

  assert.deepEqual(await fresh.collect(), []);
  for (const n of [0, 2]) {
    const g = guardian(link);
    const view = await g.look();
    assert.ok("check" in view && view.check === check, "both screens show the same number");
    const out = await g.approve(codes.guardians[n]!.toLowerCase());
    assert.ok(out.status === "approved" && out.guardian === n && out.delivered);
  }
  assert.deepEqual(await fresh.collect(), [0, 2]);
  assert.equal((await fresh.send()).status, "accepted");
  const [call] = chain.calls;
  assert.equal(call!.ruleId, 4);
  assert.deepEqual(call!.authorization, { nonce: request.nonce, expirationLedger: request.expirationLedger });
  assert.deepEqual(call!.signers.map((s) => s.publicKey), [chain.config!.guardians[0]!.publicKey, chain.config!.guardians[2]!.publicKey]);
  assert.equal(engine.getState().attempts.length, 0, "the old phone took no part");
});

test("wrong cards are named, and nothing is sent", async () => {
  const { chain, engine, codes, phone, guardian, mailbox } = await people();
  const fresh = phone();
  await fresh.makeKey("browser-key");
  await fresh.ask([0, 1]);
  const g = guardian(fresh.state().request!.link);
  fails(await g.approve(codes.guardians[2]!), /for guardians 1 and 2\. Your card is number 3/);
  fails(await g.approve(engine.getState().panicCode!), /That is the panic code/);
  fails(await g.approve(codes.recovery), /That is the recovery code/);
  fails(await g.approve(""), /Type the guardian code/);
  fails(await g.approve(`${codes.guardians[0]!.slice(0, -1)}`), /guardian code has 28 characters/);
  fails(await fresh.useRecoveryCode(codes.guardians[0]!), /That is a guardian code/);
  fails(await g.approve(encodePanicCode(new Uint8Array(16).fill(0xa5))), /does not belong to this vault/);
  fails(await fresh.send(), /Both guardians/);
  assert.equal(mailbox.notes.size, 0);
  assert.equal(chain.calls.length, 0);
});

test("junk, another request's approval and a changed approval do not count", async () => {
  const { chain, codes, phone, guardian, mailbox } = await people();
  const [mine, other] = [phone(), phone()];
  for (const p of [mine, other]) {
    await p.makeKey("browser-key");
    await p.ask([0, 1]);
  }
  const theirs = await guardian(other.state().request!.link).approve(codes.guardians[0]!);
  assert.ok(theirs.status === "approved");
  const r = decodeRequest(mine.state().request!.link);
  const box = mailboxOf(r);
  await mailbox.leave(box, "junk");
  await mailbox.leave(box, theirs.note);
  assert.deepEqual(await mine.collect("more junk"), []);
  const real = await guardian(mine.state().request!.link).approve(codes.guardians[0]!);
  assert.ok(real.status === "approved");
  const digest = requestDigest(NET, r, 3);
  assert.ok(readApproval(real.note, r, digest, chain.config!.guardians));
  const at = 4_000;
  const changed = real.note.slice(0, at) + (real.note[at] === "A" ? "B" : "A") + real.note.slice(at + 1);
  assert.equal(readApproval(changed, r, digest, chain.config!.guardians), null);
  assert.equal(readApproval(real.note, r, requestDigest(NET, { ...r, nonce: r.nonce + 1n }, 3), chain.config!.guardians), null);
  assert.deepEqual(await mine.collect(), [0], "one guardian twice is one guardian");
});

test("without the mailbox an approval can be carried by hand, and survives a reload", async () => {
  const { codes, phone, guardian, mailbox } = await people();
  mailbox.down = true;
  const storage = memoryStorage();
  const fresh = phone(storage);
  await fresh.makeKey("passkey");
  await fresh.ask([1, 2]);
  const out = await guardian(fresh.state().request!.link).approve(codes.guardians[1]!);
  assert.ok(out.status === "approved" && !out.delivered);
  assert.deepEqual(await fresh.collect(out.note), [1]);
  const again = phone(storage);
  assert.deepEqual(again.state().approved, [1]);
  assert.equal(again.state().request!.check, fresh.state().request!.check);
});

test("a request ends with the freeze it was made in, or after a day", async () => {
  const { chain, codes, phone, guardian } = await people();
  const fresh = phone();
  await fresh.makeKey("browser-key");
  await fresh.ask([0, 1]);
  const { link } = fresh.state().request!;
  chain.epoch = new Uint8Array(32).fill(9);
  fails(await guardian(link).look(), /no longer valid/);
  fails(await guardian(link).approve(codes.guardians[0]!), /no longer valid/);
  fails(await fresh.collect(), /no longer valid/);
  chain.epoch = new Uint8Array(32).fill(1);
  chain.latestLedger = async () => 1000 + 17_280;
  fails(await guardian(link).look(), /no longer valid/);
});

test("the recovery card alone also works, and signs for the key made on this phone", async () => {
  const { chain, codes, phone } = await people();
  const fresh = phone();
  await fresh.makeKey("browser-key");
  assert.equal((await fresh.useRecoveryCode(codes.recovery)).status, "accepted");
  assert.equal(chain.calls[0]!.ruleId, 6);
  assert.deepEqual(chain.calls[0]!.signers.map((s) => s.publicKey), [chain.config!.recoveryKey!.publicKey]);
});

test("a request survives its link, a damaged one is refused, and another key has another number", async () => {
  const { phone, guardian } = await people();
  const [a, b] = [phone(), phone()];
  await a.makeKey("browser-key");
  await b.makeKey("browser-key");
  await a.ask([0, 1]);
  await b.ask([0, 1]);
  const { link, check } = a.state().request!;
  assert.equal(encodeRequest(decodeRequest(link)), link);
  assert.match(check, /^\d{4} \d{4} \d{4}$/);
  assert.equal(checkNumber(decodeRequest(link)), check);
  assert.notEqual(b.state().request!.check, check);
  for (const bad of ["", "x", link.slice(0, 150), `B${link.slice(1)}`, "%%%"]) fails(await guardian(bad).look(), /damaged/);
});
