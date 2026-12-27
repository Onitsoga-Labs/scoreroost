import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { z } from "zod";
import { type AppObject, appObject } from "../worker/app-object";
import { boardFor, inWords, listBoards, saveBoards } from "../worker/app-object/board";
import { exportPart } from "../worker/app-object/export";
import { importEntries } from "../worker/app-object/import";
import { guestRun, guestScores, startGuest } from "../worker/app-object/made";
import { startRun } from "../worker/app-object/run";
import { countEvent } from "../worker/app-object/score";
import type { Store } from "../worker/app-object/store";
import { top } from "../worker/app-object/view";
import { addSigningKey, endSigningKey, signedText, signingKeys } from "../worker/app-object/waiting";
import { backUp, restoreApp } from "../worker/backup";
import { SIGNED_EXAMPLES, guide } from "../worker/guide";
import { PROOFS, SIGNING_KEYS } from "../worker/numbers";
import { board as boardSchema, gameScores, importBatch } from "../worker/schemas";
import { signingKey } from "../worker/webhooks";
import type { Role } from "../worker/gate";
import { Agent, Person, SITE, api as callsAt, liveApp, studioOf, worker } from "./agent";
import { appNow, room } from "./room";

/* Scores that the game signs: worker/app-object/waiting.ts. */

const NOW = Date.now();
const LOTS = room(1e9);
const ALL = { periods: [""] };
const inside = <T>(name: string, run: (store: Store, object: AppObject) => T) => runInDurableObject(appObject(env, { id: name, jurisdiction: "eu" }), (object) => run(object.store, object));

type Sent = z.input<typeof boardSchema>;
const OPEN = { title: "Game", mode: "best", most: 5000, run_code: true, least_seconds: 5, unchecked: true } as const;
const save = (store: Store, ...boards: Sent[]) => saveBoards(store, boards.map((one) => boardSchema.parse(one)), false, NOW) as any;
/** Two boards that need a signature, one that takes any score of the game, and one of the server. */
const game = (store: Store, more: Partial<Sent> = {}) =>
  expect(save(store, { ...OPEN, key: "g", signed: true, ...more }, { ...OPEN, key: "h", signed: true, ...more }, { ...OPEN, key: "free" }, { key: "s", title: "Server", mode: "best" })).toMatchObject({ saved: true });
const guest = (store: Store) => (startGuest(store, LOTS, NOW) as { player: string }).player;
const run = (store: Store, id: string, board = "g") => (guestRun(store, id, board, LOTS, NOW) as { run: string }).run;

type Score = { board: string; score: number; run?: string; proof?: string; signature?: string };
/** Signs as a game does, and not with our own function. */
const signed = (key: string, { board, score, run = "", proof = "" }: Score) => createHmac("sha256", key).update(`1\n${run}\n${board}\n${score}\n${proof}`).digest("hex");
const withKey = (store: Store, score: Score, version = 1): Score => ({ ...score, signature: signed(store.signingKey(version), score) });
let keys = 0;
const send = (store: Store, id: string, scores: Score[], key = `k${keys++}`) => guestScores(store, id, { key, scores }, LOTS, NOW + 10_000) as any;
const counted = (board = "g") => ({ scores: [{ board, result: "counted" }] });
const listOf = (store: Store, board = "g") => (top(store, boardFor(store, board)!, ALL, 10) as any).list.map(({ score }: { score: number }) => score);
const add = (store: Store) => store.change(NOW, () => addSigningKey(store));
const end = (store: Store, version: number) => store.change(NOW, () => endSigningKey(store, version));
const versions = (store: Store) => signingKeys(store).map(({ version }) => version);
/** Rows read and written by one call. */
const rowsOf = (store: Store, does: () => unknown) => {
  const written = () => store.today(store.now()).rows_written;
  const [read, wrote] = [store.rowsRead, written()];
  does();
  return { read: store.rowsRead - read, written: written() - wrote };
};

describe("a signed score", () => {
  it("makes the signatures that the docs show", async () => {
    const samples = [...guide("no_server", SITE).matchAll(/```js\n([\s\S]*?)```/g)].map(([, code]) => code!).filter((code) => code.includes("function sign("));
    expect(samples).toHaveLength(1);
    const sign = new Function(`${samples[0]}\nreturn sign;`)() as (...said: [key: string, run: string, board: string, score: number, proof?: string]) => Promise<string>;
    const { key, run, board, lines } = SIGNED_EXAMPLES;
    expect(lines).toHaveLength(5);
    for (const { score, proof, signature } of lines) {
      expect(createHmac("sha256", key).update(signedText(board, { score, run, ...(proof && { proof }) })).digest("hex")).toBe(signature);
      expect(await sign(key, run, board, score, proof || undefined)).toBe(signature);
      expect(guide("no_server", SITE)).toContain(signature);
    }
    // A game that has -0 sends and signs 0.
    expect(signedText(board, { score: -0, run })).toBe(signedText(board, { score: 0, run }));
  });

  it("needs no signature while the setting is off, and ignores one", () =>
    inside("off", (store) => {
      game(store, { signed: false });
      const id = guest(store);
      expect(send(store, id, [{ board: "g", score: 1, run: run(store, id) }])).toMatchObject(counted());
      expect(send(store, id, [{ board: "g", score: 2, run: run(store, id), signature: "0".repeat(64), proof: "seed" }])).toMatchObject(counted());
      expect(versions(store)).toEqual([]);
    }));

  it("refuses a score without a signature and uses no run code", () =>
    inside("missing", (store) => {
      game(store);
      const id = guest(store);
      const score = { board: "g", score: 7, run: run(store, id) };
      expect(send(store, id, [score])).toEqual({ refused: "signature_missing", board: "g" });
      expect(listOf(store)).toEqual([]);
      expect(send(store, id, [withKey(store, score)])).toMatchObject(counted());
    }));

  it("refuses a changed score, board, run code and proof", () =>
    inside("changed", (store) => {
      game(store);
      const id = guest(store);
      const right = withKey(store, { board: "g", score: 7, run: run(store, id), proof: "seed 7" });
      const { proof: _, ...bare } = right;
      const changed: Score[] = [{ ...right, score: 8 }, { ...right, board: "h" }, { ...right, run: "another-code" }, { ...right, proof: "seed 8" }, bare, { ...right, signature: signed("sr_gk_another", right) }];
      for (const one of changed) expect(send(store, id, [one]), JSON.stringify(one)).toEqual({ refused: "signature_wrong", board: one.board });
      expect([listOf(store), listOf(store, "h")]).toEqual([[], []]);
      expect(send(store, id, [right])).toMatchObject(counted());
    }));

  it("counts after a refusal with the same key and run code", () =>
    inside("again", (store) => {
      game(store);
      const id = guest(store);
      const score = { board: "g", score: 7, run: run(store, id) };
      expect(send(store, id, [{ ...score, signature: "0".repeat(64) }], "round")).toEqual({ refused: "signature_wrong", board: "g" });
      expect(send(store, id, [withKey(store, score)], "round")).toMatchObject(counted());
      expect(send(store, id, [withKey(store, score)], "round")).toMatchObject({ duplicate: true });
      expect(listOf(store)).toEqual([7]);
    }));

  it("says run_missing for a score without a run code", () =>
    inside("no-run", (store) => {
      game(store);
      expect(send(store, guest(store), [{ board: "g", score: 7 }])).toMatchObject({ scores: [{ board: "g", result: "refused", reason: "run_missing" }] });
    }));

  it("says duplicate for a resend after the key version ended", () =>
    inside("resend", (store) => {
      game(store);
      const id = guest(store);
      const score = withKey(store, { board: "g", score: 7, run: run(store, id) });
      expect(send(store, id, [score], "round")).toMatchObject(counted());
      add(store);
      expect(end(store, 1)).toEqual({ ended: true });
      expect(send(store, id, [score], "round")).toMatchObject({ duplicate: true });
      expect(send(store, id, [score], "other")).toEqual({ refused: "signature_wrong", board: "g" });
    }));

  it("takes capital hex letters, and refuses 63 characters", () =>
    inside("hex", (store) => {
      game(store);
      const id = guest(store);
      const score = withKey(store, { board: "g", score: 7, run: run(store, id) });
      const loud = { ...score, signature: score.signature!.toUpperCase() };
      const read = (one: object) => gameScores.safeParse({ scores: [one] }).success;
      expect(read(loud)).toBe(true);
      expect(send(store, id, [loud])).toMatchObject(counted());
      for (const signature of [score.signature!.slice(1), `${score.signature}0`, `${score.signature!.slice(1)}g`, `${score.signature}\n`]) expect(read({ ...score, signature }), signature).toBe(false);
      // A proof comes back into the signed text exactly as it was sent, so what can't is refused.
      for (const proof of ["a\0b", "\ud83d"]) expect(read({ ...score, proof }), JSON.stringify(proof)).toBe(false);
      expect(read({ ...score, proof: "café ⚑\nline 2" })).toBe(true);
    }));

  it("takes every live version and no ended one", () =>
    inside("versions", (store) => {
      game(store);
      add(store);
      const id = guest(store);
      let score = 0;
      const sends = (version: number) => send(store, id, [withKey(store, { board: "g", score: ++score, run: run(store, id) }, version)]);
      for (const version of [1, 2]) expect(sends(version), String(version)).toMatchObject(counted());
      expect(sends(3)).toEqual({ refused: "signature_wrong", board: "g" }); // Not made yet.
      end(store, 1);
      expect(sends(1)).toEqual({ refused: "signature_wrong", board: "g" });
      expect(sends(2)).toMatchObject(counted());
    }));

  it("makes the first version with the save, and none twice", () =>
    inside("first", (store) => {
      expect(saveBoards(store, [boardSchema.parse({ ...OPEN, key: "g", signed: true })], true, NOW)).toMatchObject({ saved: false });
      expect(versions(store)).toEqual([]); // Only checked.
      game(store);
      game(store, { title: "Other" });
      expect(versions(store)).toEqual([1]);
      // Left out, it stays. It can change with entries on the board.
      const id = guest(store);
      expect(send(store, id, [withKey(store, { board: "g", score: 7, run: run(store, id) })])).toMatchObject(counted());
      save(store, { ...OPEN, key: "g" });
      const settings = () => (listBoards(store) as any[]).find(({ key }) => key === "g");
      expect(settings()).toMatchObject({ signed: true });
      expect(save(store, { ...OPEN, key: "g", signed: false })).toMatchObject({ saved: true });
      expect(settings()).toMatchObject({ signed: false });
      expect(save(store, { ...OPEN, key: "g", signed: true })).toMatchObject({ saved: true });
      expect(versions(store)).toEqual([1]);
    }));

  it("keeps the last version while an open board needs it", () =>
    inside("last", (store) => {
      game(store);
      expect(end(store, 1)).toEqual({ refused: "last_signing_key" });
      expect(end(store, 2)).toEqual({ refused: "no_signing_key" });
      game(store, { archived: true });
      expect(end(store, 1)).toEqual({ ended: true });
      expect(end(store, 1)).toEqual({ refused: "no_signing_key" });
      // An open board that needs one gets a new one, and never the old number.
      game(store, { archived: false });
      expect(versions(store)).toEqual([2]);
    }));

  it("stops at five versions, and never uses a number twice", () =>
    inside("five", (store) => {
      for (let i = 1; i <= SIGNING_KEYS; i++) expect(add(store)).toEqual({ version: i, made: expect.any(Number) });
      expect(add(store)).toEqual({ refused: "too_many_signing_keys" });
      end(store, 5);
      expect(add(store)).toMatchObject({ version: 6 });
      for (const version of [1, 2, 3, 4, 6]) expect(end(store, version)).toEqual({ ended: true });
      expect(add(store)).toMatchObject({ version: 7 });
    }));

  it("asks no signature from the developer's server or an import", () =>
    inside("server", (store) => {
      game(store);
      const { run } = startRun(store, { player: "p", board: "g" }, LOTS, NOW) as { run: string };
      expect(countEvent(store, { player: "p", key: "e", at: NOW + 10_000, scores: [{ board: "g", score: 3, run }] }, LOTS, NOW + 10_000)).toMatchObject(counted());
      const batch = importBatch.parse({ board: "g", entries: [{ player: "q", occurred_at: new Date(NOW).toISOString(), score: 9 }] });
      expect(importEntries(store, batch, LOTS, NOW)).not.toHaveProperty("refused");
      expect(listOf(store)).toEqual([9, 3]);
    }));

  it("refuses the setting without unchecked", () =>
    inside("unchecked", (store) => {
      expect(save(store, { key: "g", title: "G", mode: "best", signed: true })).toMatchObject({ refused: "bad_request", board: "g", issues: [{ field: "boards.signed" }] });
      game(store);
      const [board] = listBoards(store) as any[];
      expect(inWords(board)).toContain("Each score needs a signature from your game.");
      expect(inWords({ ...board, signed: false })).not.toContain("signature");
    }));

  it("counts nothing on the other boards of a refused call", () =>
    inside("whole", (store) => {
      game(store);
      const id = guest(store);
      const [free, good, bad] = ["free", "g", "h"].map((board) => ({ board, score: 7, run: run(store, id, board) })) as [Score, Score, Score];
      expect(send(store, id, [free, withKey(store, good), bad])).toEqual({ refused: "signature_missing", board: "h" });
      expect(["free", "g", "h"].map((board) => listOf(store, board))).toEqual([[], [], []]);
      expect(send(store, id, [free, withKey(store, good), withKey(store, bad)]).scores.map(({ result }: any) => result)).toEqual(["counted", "counted", "counted"]);
    }));

  it("counts the proofs of a call in bytes, and refuses too many without using the run code", () =>
    inside("proof-size", (store) => {
      game(store);
      const id = guest(store);
      const [one, two] = ["g", "h"].map((board) => ({ board, score: 7, run: run(store, id, board) })) as [Score, Score];
      const half = "é".repeat(PROOFS.bytes / 4); // Two bytes each.
      const both = (more: string) => [withKey(store, { ...one, proof: half }), withKey(store, { ...two, proof: half + more })];
      expect(send(store, id, both("x"))).toEqual({ refused: "proof_too_large" });
      expect(send(store, id, both("")).scores.map(({ result }: any) => result)).toEqual(["counted", "counted"]);
    }));

  it("costs one read for a call to a board that needs it, and writes nothing more", async () => {
    // The same rounds in two apps, one with the setting and one without.
    const rounds = (signs: boolean) =>
      inside(`rows-${signs}`, (store) => {
        game(store, { signed: signs });
        const id = guest(store);
        const next = (score: number, version = 1) => withKey(store, { board: "g", score, run: run(store, id) }, version);
        const cost = [1, 2, 3].map((n) => {
          const score = next(n); // A new run code takes the place of the last one.
          return rowsOf(store, () => expect(send(store, id, [score])).toMatchObject(counted()));
        });
        const wrong = next(4, 9);
        return { cost, refused: signs && rowsOf(store, () => expect(send(store, id, [wrong])).toHaveProperty("refused")), add: rowsOf(store, () => add(store)), end: rowsOf(store, () => end(store, signs ? 2 : 1)) };
      });
    const [plain, checked] = [await rounds(false), await rounds(true)];
    expect(checked.cost).toEqual(plain.cost.map(({ read, written }) => ({ read: read + 1, written })));
    // A version is one row of the app, and the other row is the count of the day.
    expect([checked.add.written, checked.end.written]).toEqual([2, 2]);
  });
});

describe("signing keys", () => {
  const [ann, bob, cat] = [new Person("ann@signed.test"), new Person("bob@signed.test"), new Person("cat@signed.test")] as const;
  const agent = new Agent("Signer");
  const page = callsAt("/api/apps");
  const BOARD = { ...OPEN, key: "g", public: true, signed: true };
  /** `who`: a person makes only so many apps in a day. */
  const newApp = async (name: string, boards: object[] = [BOARD], who = ann) => {
    const user = (await env.DB.prepare("SELECT id FROM user WHERE email = ?").bind(who.email).first<string>("id"))!;
    const made = await liveApp(await studioOf(env.DB, user), { name });
    if (boards.length) expect((await page(who, "POST", `/${made.app.id}/boards`, { boards })).body.saved).toBe(true);
    return { ...made, id: made.app.id };
  };
  type Made = Awaited<ReturnType<typeof newApp>>;
  const show = async (id: string, version = 1, who = ann) => (await page(who, "POST", `/${id}/signing-keys/show`, { version })).body.key as string;
  const list = async (id: string, who = ann) => (await page(who, "GET", `/${id}/signing-keys`)).body.keys.map(({ version }: { version: number }) => version);
  const call = async (path: string, body: object | undefined, bearer: string, method = "POST") => {
    const res = await worker(`${SITE}/v1${path}`, { method, headers: { ...(bearer && { Authorization: `Bearer ${bearer}` }), "Idempotency-Key": `call-${keys++}` }, body: body && JSON.stringify(body) });
    const text = await res.text();
    return { status: res.status, text, body: JSON.parse(text) as any };
  };
  /** A round of a new guest over HTTP, signed with the key that a person read. */
  const round = async ({ key }: Pick<Made, "key">, signing: string, more: object = {}) => {
    const { secret } = (await call(`/public/${key}/players`, {}, "")).body;
    const { run } = (await call(`/public/${key}/runs`, { board: "g" }, secret)).body;
    vi.setSystemTime(Date.now() + 10_000);
    const score = { board: "g", score: 7, run, ...more };
    return call(`/public/${key}/events`, { scores: [{ ...score, signature: signed(signing, score) }] }, secret);
  };
  const role = async (id: string, is: Role) => {
    const workspace = await env.DB.prepare("SELECT workspace FROM app WHERE id = ?").bind(id).first<string>("workspace");
    await env.DB.prepare("INSERT INTO member SELECT ?, id, ?, ? FROM user WHERE email = ? ON CONFLICT DO UPDATE SET role = excluded.role").bind(workspace, is, Date.now(), bob.email).run();
  };
  const trailOf = async (id: string) => (await env.DB.prepare("SELECT what FROM trail WHERE app = ? AND what LIKE 'signing_key%' ORDER BY id").bind(id).all<{ what: string }>()).results.map(({ what }) => what);

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    await ann.signIn();
    await bob.signIn();
    await cat.signIn();
    await agent.ask(ann);
  });
  afterAll(() => void vi.useRealTimers());

  it("counts a signed score with a long proof over HTTP, and says why it refuses one", async () => {
    const made = await newApp("Whole");
    const key = await show(made.id);
    expect((await round(made, key)).body).toMatchObject(counted());
    // 64 KB of quotes are 128 KB of JSON.
    expect((await round(made, key, { proof: '"'.repeat(PROOFS.bytes) })).body).toMatchObject(counted());
    expect(await round(made, "sr_gk_wrong")).toMatchObject({ status: 403, body: { error: "signature_wrong" } });
    expect(await round(made, key, { proof: "x".repeat(PROOFS.bytes + 1) })).toMatchObject({ status: 413, body: { error: "proof_too_large" } });
  });

  it("gives a test app other keys than its live app, and keeps them after a reset", async () => {
    const made = await newApp("Tested");
    const test = (await page(ann, "POST", `/${made.id}/test`, { test: true })).body.id as string;
    expect(test).toEqual(expect.any(String));
    expect((await page(ann, "POST", `/${test}/boards`, { boards: [BOARD] })).body.saved).toBe(true);
    const [live, trial] = [await show(made.id), await show(test)];
    expect(trial).toMatch(/^sr_gk_[A-Za-z0-9_-]{43}$/);
    expect(trial).not.toBe(live);
    expect((await page(ann, "POST", `/${test}/clock/reset`, { reset: true })).status).toBe(200);
    expect([await list(test), await show(test)]).toEqual([[1], trial]);
  });

  it("shows a key only to who may see it, and writes a line without it", async () => {
    const { id } = await newApp("Shown");
    const listed = await page(ann, "GET", `/${id}/signing-keys`);
    expect(listed.body).toEqual({ keys: [{ version: 1, made: expect.any(Number) }] });
    const key = await show(id);
    expect(key).toBe(signingKey(env, id, 1));
    const at = `/${id}/signing-keys`;
    expect((await page(bob, "GET", at)).status).toBe(404); // Not of this studio.
    await role(id, "viewer");
    expect((await page(bob, "GET", at)).body).toEqual(listed.body);
    for (const [path, body] of [["", {}], ["/show", { version: 1 }], ["/end", { version: 1 }]] as const) expect((await page(bob, "POST", `${at}${path}`, body)).status, path).toBe(403);
    await env.DB.prepare("DELETE FROM member WHERE user = (SELECT id FROM user WHERE email = ?) AND role <> 'owner'").bind(bob.email).run();

    expect((await page(ann, "POST", at, {})).body).toEqual({ version: 2, made: expect.any(Number) });
    for (const [path, status, error] of [["show", 404, "no_signing_key"], ["end", 404, "no_signing_key"]] as const) expect(await page(ann, "POST", `${at}/${path}`, { version: 9 })).toMatchObject({ status, body: { error } });
    expect((await page(ann, "POST", `${at}/end`, { version: 1 })).body).toEqual({ ended: true });
    expect((await page(ann, "POST", `${at}/show`, { version: 1 })).body.error).toBe("no_signing_key");
    expect((await page(ann, "POST", `${at}/end`, { version: 2 }))).toMatchObject({ status: 409, body: { error: "last_signing_key" } });
    expect(await trailOf(id)).toEqual(["signing_key.show 1", "signing_key.add 2", "signing_key.end 1"]);
    // A key that is out can also be ended while the app is stopped.
    expect((await page(ann, "POST", at, {})).body.version).toBe(3);
    await env.DB.prepare("UPDATE app SET status = 'suspended' WHERE id = ?").bind(id).run();
    expect((await page(ann, "POST", at, {})).status).not.toBe(200);
    expect((await page(ann, "POST", `${at}/end`, { version: 2 })).body).toEqual({ ended: true });
  });

  it("gives no key over /v1, MCP, the export or the nightly copy", async () => {
    const made = await newApp("Quiet");
    const key = await show(made.id);
    expect((await round(made, key, { proof: "a-proof-of-a-round" })).body).toMatchObject(counted());
    await backUp(env, Date.now());
    const status = (await agent.use("get_status", { app: made.id })).body;
    expect(status.signing_keys).toBe(1);
    const said = [
      ...(await Promise.all(["/setup", "/boards", "/boards/g/top"].map(async (path) => (await call(path, undefined, made.secret, "GET")).text))),
      JSON.stringify([status, (await agent.use("get_setup", { app: made.id })).body, (await agent.use("list_events", { app: made.id })).body]),
      await (await ann.open(`/api/apps/${made.id}/export`)).text(),
      ...(await Promise.all((await env.BACKUPS.list({ prefix: `apps/${made.id}/` })).objects.map(async ({ key }) => (await env.BACKUPS.get(key))!.text()))),
      await runInDurableObject(appObject(env, made.app), ({ store }) => JSON.stringify(store.all("SELECT * FROM meta"))),
    ];
    expect(said).toHaveLength(7);
    for (const text of said) {
      expect(text.length).toBeGreaterThan(20);
      expect(text).not.toMatch(/sr_gk_|a-proof-of-a-round/);
      expect(text).not.toContain(key);
    }
    expect(said[5]).toContain('{"signing":{"last":1,');
    // No call and no tool of an agent has it, and an app that never had one says nothing.
    for (const path of ["/signing-keys", "/signing-keys/show"]) expect((await call(path, { version: 1 }, made.secret)).status).toBe(404);
    const plain = await newApp("Plain", []);
    expect((await agent.use("get_status", { app: plain.id })).body).not.toHaveProperty("signing_keys");
    expect(await runInDurableObject(appObject(env, plain.app), ({ store }) => exportPart(store, null).lines.join())).not.toContain("signing");
  });

  const today = () => new Date(Date.now()).toISOString().slice(0, 10);
  const restored = async (made: Made) => {
    await restoreApp(env, await appNow(made.id), today());
    await env.DB.prepare("UPDATE app SET status = 'live' WHERE id = ?").bind(made.id).run();
  };

  it("keeps an ended version ended after a restore", async () => {
    const made = await newApp("Ended", [BOARD], cat);
    const old = await show(made.id, 1, cat);
    await backUp(env, Date.now());
    await page(cat, "POST", `/${made.id}/signing-keys`, {});
    await page(cat, "POST", `/${made.id}/signing-keys/end`, { version: 1 });
    await restored(made);
    expect(await list(made.id, cat)).toEqual([2]);
    expect((await round(made, old)).body.error).toBe("signature_wrong");
    expect((await round(made, await show(made.id, 2, cat))).body).toMatchObject(counted());

    // An app that lost everything takes what the copy had, and the next number is a new one.
    await env.BACKUPS.delete((await env.BACKUPS.list({ prefix: `apps/${made.id}/` })).objects.map(({ key }) => key));
    await page(cat, "POST", `/${made.id}/signing-keys`, {});
    await backUp(env, Date.now());
    await appObject(env, made.app).wipe();
    // Also when somebody set it up again before the restore.
    expect((await page(cat, "POST", `/${made.id}/boards`, { boards: [{ key: "s", title: "S", mode: "best" }] })).body.saved).toBe(true);
    await restored(made);
    expect(await list(made.id, cat)).toEqual([2, 3]);
    expect((await page(cat, "POST", `/${made.id}/signing-keys`, {})).body.version).toBe(4);
  });

  it("keeps signed on after a restore, and loads a copy whose board had no unchecked", async () => {
    const made = await newApp("Kept", [{ ...BOARD, signed: false }, { key: "h", title: "H", mode: "best" }], cat);
    await backUp(env, Date.now());
    expect((await page(cat, "POST", `/${made.id}/boards`, { boards: [BOARD, { ...BOARD, key: "h" }] })).body.saved).toBe(true);
    await restored(made);
    const boards = await runInDurableObject(appObject(env, made.app), ({ store }) => (listBoards(store) as any[]).map(({ key, unchecked, signed }) => ({ key, unchecked, signed })));
    expect(boards.sort((a, b) => a.key.localeCompare(b.key))).toEqual([{ key: "g", unchecked: true, signed: true }, { key: "h", unchecked: false, signed: false }]);
    expect(await list(made.id, cat)).toEqual([1]);
    expect((await round(made, "sr_gk_wrong")).body.error).toBe("signature_wrong");
    expect((await round(made, await show(made.id, 1, cat))).body).toMatchObject(counted());
  });
});
