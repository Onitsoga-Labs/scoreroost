import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { createHmac } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { z } from "zod";
import { type AppObject, appObject } from "../worker/app-object";
import { boardFor, inWords, listBoards, saveBoards } from "../worker/app-object/board";
import { clean } from "../worker/app-object/clean";
import { DAY, HOUR, MINUTE } from "../worker/app-object/day";
import { erase } from "../worker/app-object/erase";
import { hidePlayer, restrictPlayer } from "../worker/app-object/hidden";
import { guestRun, guestScores, removeGuests, startGuest } from "../worker/app-object/made";
import { mergePlayers } from "../worker/app-object/merge";
import { saveEndpoint } from "../worker/app-object/outbox";
import { copyOf } from "../worker/app-object/person";
import { startRun } from "../worker/app-object/run";
import { countEvent } from "../worker/app-object/score";
import { saveSetup } from "../worker/app-object/setup";
import { signIn } from "../worker/app-object/signed-in";
import { type Store, numberOf } from "../worker/app-object/store";
import { joinTeam, saveTeam, teamsTop } from "../worker/app-object/team";
import { firstTimer, runDue } from "../worker/app-object/timer";
import { countUnusual } from "../worker/app-object/unusual";
import { top } from "../worker/app-object/view";
import { answerProof, countProofs, listProofs, proofsOn, readProof } from "../worker/app-object/waiting";
import { backUp, restoreApp } from "../worker/backup";
import { PROOFS } from "../worker/numbers";
import { board as boardSchema, gameScores, setup as setupSchema } from "../worker/schemas";
import { guide } from "../worker/guide";
import { Agent, Person, SITE, api as callsAt, liveApp, secretFor, studioOf, worker } from "./agent";
import { appNow, room } from "./room";

/* Scores of a game that wait for the yes of the developer's server: worker/app-object/waiting.ts. The clock stands still until a test moves it. All players and proofs are made up. */

const NOW = Date.parse("2038-12-23T12:20:00Z"); // In the future, because no real alarm can be set in the past.
const LOTS = room(1e9);
const ALL = { periods: [""] };
beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
afterEach(() => (vi.useRealTimers(), vi.restoreAllMocks()));
const pass = (time: number) => vi.setSystemTime(Date.now() + time);

const inside = <T>(name: string, run: (store: Store, object: AppObject) => T) => runInDurableObject(appObject(env, { id: `proofs ${name}`, jurisdiction: "eu" }), (object) => run(object.store, object));
type Sent = z.input<typeof boardSchema>;
const OPEN = { title: "Game", mode: "best", most: 5000, run_code: true, least_seconds: 5, unchecked: true } as const;
const save = (store: Store, ...boards: Partial<Sent>[]) => saveBoards(store, boards.map((one) => boardSchema.parse({ key: "g", ...OPEN, proof: true, ...one })), false, Date.now()) as any;
const game = (store: Store, ...boards: Partial<Sent>[]) => expect(save(store, ...(boards.length ? boards : [{}]))).toMatchObject({ saved: true });
const guest = (store: Store) => (startGuest(store, LOTS, Date.now()) as { player: string }).player;
/** A guest whom the server says is a player of its own, so they are no guest of the game any more. */
const known = (store: Store) => {
  const id = guest(store);
  store.all("UPDATE player SET guest = 0 WHERE external_id = ?", id);
  return id;
};

let keys = 0;
type Score = { board?: string; score: number; proof?: string; run?: string };
const code = (store: Store, id: string, board = "g") => (guestRun(store, id, board, LOTS, Date.now()) as { run: string }).run;
const send = (store: Store, id: string, scores: (Score & { board: string })[], more: object = {}, key = `k${keys++}`) => guestScores(store, id, { key, scores, ...more }, LOTS, Date.now()) as any;
/** A whole round of 10 seconds. */
const play = (store: Store, id: string, score: number, { board = "g", proof = `round ${score}` }: Partial<Score> = {}) => {
  const run = code(store, id, board);
  pass(10_000);
  return send(store, id, [{ board, score, run, proof }]);
};
const result = (said: any) => said.refused ?? said.scores[0].reason ?? said.scores[0].result;
const waiting = (store: Store, board?: string) => (listProofs(store, Date.now(), board) as any).proofs as { id: string; player: string; board: string; period: string; score: number; occurred_at: string; ends_at: string }[];
const idOf = (store: Store, score: number) => store.all<{ id: string }>("SELECT id FROM waiting_score WHERE score = ?", score)[0]!.id;
const say = (store: Store, id: string, ok = true) => answerProof(store, id, ok, LOTS, Date.now()) as any;
const yes = (store: Store, score: number) => say(store, idOf(store, score));
const list = (store: Store, board = "g", period = "") => (top(store, boardFor(store, board)!, { ...ALL, periods: [period] }, 100) as any).list.map(({ score }: { score: number }) => score);
const count = (store: Store, table = "waiting_score") => store.all<{ n: number }>(`SELECT count(*) AS n FROM ${table}`)[0]!.n;
/** Puts rows in as if they had come, for a full list. */
const fill = (store: Store, id: string, many: number, board = "g") => {
  store.all(
    `WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?1)
     INSERT INTO waiting_score SELECT printf('%s-%06d', ?2, i), (SELECT number FROM player WHERE external_id = ?2), (SELECT id FROM board WHERE key = ?3), '', i, ?4 + i, ?4 + ?5, 1, 'x' FROM n`,
    many, id, board, Date.now(), PROOFS.days * DAY,
  );
  store.waiting = undefined;
};
/** Rows read and written by one call. */
const rowsOf = (store: Store, does: () => unknown) => {
  const written = () => store.today(store.now()).rows_written;
  const [read, wrote] = [store.rowsRead, written()];
  does();
  return { read: store.rowsRead - read, written: written() - wrote };
};
const due = (store: Store) => {
  for (let first = firstTimer(store); first !== null && first <= Date.now(); first = firstTimer(store)) store.change(Date.now(), () => runDue(store, Date.now()));
};
const hook = (store: Store, ...events: string[]) => store.change(Date.now(), () => saveEndpoint(store, { url: "https://game.example/hook", events: events as never, off: false }));
const messages = (store: Store, kind: string) => store.all<{ body: string }>("SELECT body FROM outbox WHERE kind = ? ORDER BY number", kind).map(({ body }) => JSON.parse(body).data);

describe("a score that waits", () => {
  it("counts after a yes, with the time and the period in which it was sent", () =>
    inside("yes", (store) => {
      game(store, { period: "day" });
      const id = guest(store);
      expect(play(store, id, 700)).toMatchObject({ duplicate: false, scores: [{ board: "g", period: "2038-12-23", result: "waiting" }] });
      expect(list(store, "g", "2038-12-23")).toEqual([]);
      const sent = Date.now();
      expect(waiting(store)).toEqual([{ id: expect.stringMatching(/^[A-Za-z0-9_-]{16}$/), player: id, board: "g", period: "2038-12-23", score: 700, bytes: 9, occurred_at: new Date(sent).toISOString(), ends_at: new Date(sent + 7 * DAY).toISOString() }]);
      pass(DAY);
      expect(yes(store, 700)).toEqual({ board: "g", period: "2038-12-23", result: "counted" });
      expect(list(store, "g", "2038-12-23")).toEqual([700]);
      expect(store.all("SELECT period, occurred FROM entry")).toEqual([{ period: "2038-12-23", occurred: sent }]);
      expect(count(store)).toBe(0);
    }));

  it("counts a yes once, also when two come together", () =>
    inside("once", async (store, object) => {
      game(store, { mode: "total" });
      play(store, guest(store), 7);
      const id = idOf(store, 7);
      const both = await Promise.all([object.answerProof(id, true, LOTS), object.answerProof(id, true, LOTS)]);
      expect(both).toEqual([expect.objectContaining({ result: "counted" }), { refused: "no_proof" }]);
      expect(say(store, id, false)).toEqual({ refused: "no_proof" });
      expect(list(store)).toEqual([7]);
    }));

  it("drops the score after a no", () =>
    inside("no", (store) => {
      game(store);
      play(store, guest(store), 7);
      const id = idOf(store, 7);
      expect(say(store, id, false)).toEqual({ board: "g", period: "", result: "refused" });
      expect([list(store), count(store), say(store, id)]).toEqual([[], 0, { refused: "no_proof" }]);
    }));

  it("never counts after 7 days, also before the clean-up came", () =>
    inside("ends", (store) => {
      game(store);
      const id = guest(store);
      play(store, id, 7);
      const proof = idOf(store, 7);
      pass(PROOFS.days * DAY - 1);
      expect(readProof(store, proof, Date.now())).toMatchObject({ score: 7 });
      pass(1);
      expect([waiting(store), countProofs(store, Date.now()), readProof(store, proof, Date.now()), say(store, proof)]).toEqual([[], {}, { refused: "no_proof" }, { refused: "no_proof" }]);
      expect(copyOf(store, id)).not.toHaveProperty("waiting_scores");
      expect(count(store)).toBe(1);
      clean(store, Date.now() + 1);
      expect([count(store), list(store)]).toEqual([0, []]);
    }));

  it("counts in a period that ended, and sends no second period.closed", () =>
    inside("closed", (store) => {
      hook(store, "period.closed");
      game(store, { period: "day" });
      const id = guest(store);
      for (const score of [5, 9]) play(store, id, score);
      yes(store, 5);
      vi.setSystemTime(Date.parse("2038-12-24T12:00:00Z"));
      due(store);
      expect(messages(store, "period.closed")).toMatchObject([{ period: "2038-12-23", top: [{ score: 5 }] }]);
      expect(yes(store, 9)).toMatchObject({ result: "counted" });
      pass(DAY);
      due(store);
      expect(messages(store, "period.closed")).toHaveLength(1);
      expect(list(store, "g", "2038-12-23")).toEqual([9]);
    }));

  for (const mode of ["best", "first"] as const)
    it(`gives the same board in whatever order the answers come: ${mode}`, async () => {
      const ends = await Promise.all(
        [[3, 8, 5], [8, 5, 3], [5, 3, 8]].map((order, i) =>
          inside(`order ${mode} ${i}`, (store) => {
            vi.setSystemTime(NOW);
            game(store, { mode });
            const id = guest(store);
            for (const score of [3, 8, 5]) play(store, id, score);
            for (const score of order) yes(store, score);
            return [list(store), store.all("SELECT occurred FROM entry"), count(store, "tally")];
          }),
        ),
      );
      expect(ends[0]![0]).toEqual([mode === "best" ? 8 : 3]);
      expect(ends[1]).toEqual(ends[0]);
      expect(ends[2]).toEqual(ends[0]);
    });

  it("adds to a total only at the yes, and refuses one that is too large", () =>
    inside("total", (store) => {
      game(store, { mode: "total", most: 1e15 });
      const id = guest(store);
      for (const score of [4, 1e15, 6]) expect(result(play(store, id, score))).toBe("waiting");
      expect(list(store)).toEqual([]);
      yes(store, 4);
      yes(store, 6);
      expect(list(store)).toEqual([10]);
      expect(yes(store, 1e15)).toEqual({ board: "g", period: "", result: "refused", reason: "total_too_large" });
      expect([list(store), count(store)]).toEqual([[10], 0]);
    }));

  it("keeps nothing when the entry of the player is better, also for a hidden player", () =>
    inside("better", (store) => {
      hook(store, "score.waiting");
      game(store);
      const [seen, hidden] = [guest(store), guest(store)];
      for (const [id, score] of [[seen, 80], [hidden, 90]] as const) {
        play(store, id, score);
        yes(store, score);
      }
      hidePlayer(store, hidden, "everyone", LOTS, Date.now());
      const told = messages(store, "score.waiting").length;
      for (const id of [seen, hidden]) expect(result(play(store, id, 70))).toBe("kept");
      expect([count(store), messages(store, "score.waiting").length]).toEqual([0, told]);
      expect(result(play(store, hidden, 95))).toBe("waiting");
    }));

  it("counts actions of the same call at once", () =>
    inside("actions", (store) => {
      game(store);
      saveSetup(store, setupSchema.parse({ streaks: [{ key: "days", title: "Days", on: "round", unchecked: true }] }), Date.now());
      const id = guest(store);
      const run = code(store, id);
      pass(10_000);
      expect(send(store, id, [{ board: "g", score: 7, run, proof: "x" }], { actions: [{ name: "round", amount: 1 }], utc_offset: 0 })).toMatchObject({ scores: [{ result: "waiting" }], streaks: [{ run: 1 }] });
    }));

  it("needs both a signature and a proof when both are on", () =>
    inside("both", (store) => {
      game(store, { signed: true });
      const id = guest(store);
      const run = code(store, id);
      pass(10_000);
      const sign = (proof: string) => createHmac("sha256", store.signingKey(1)).update(`1\n${run}\ng\n7\n${proof}`).digest("hex");
      const tries = [{ proof: "seed" }, { signature: sign("") }, { signature: sign("other"), proof: "seed" }, { signature: sign("seed"), proof: "seed" }];
      expect(tries.map((more) => result(send(store, id, [{ board: "g", score: 7, run, ...more }])))).toEqual(["signature_missing", "proof_missing", "signature_wrong", "waiting"]);
    }));

  it("asks nothing of the developer's server, whose scores count at once", () =>
    inside("server", (store) => {
      game(store);
      const { run } = startRun(store, { player: "p", board: "g" }, LOTS, Date.now()) as { run: string };
      pass(10_000);
      expect(countEvent(store, { player: "p", key: "e", at: Date.now(), scores: [{ board: "g", score: 3, run }] }, LOTS, Date.now())).toMatchObject({ scores: [{ result: "counted" }] });
      expect(list(store)).toEqual([3]);
    }));
});

describe("the limits", () => {
  it("stop at 5 for a player and 3 for a guest, and count the scores of one call together", () =>
    inside("each", (store) => {
      game(store, { mode: "total" }, { key: "h", mode: "total" });
      const [mine, made] = [known(store), guest(store)];
      for (let i = 1; i <= PROOFS.each; i++) expect(result(play(store, mine, i))).toBe("waiting");
      expect(result(play(store, mine, 6))).toBe("player_proofs_full");
      for (const score of [10, 11]) expect(result(play(store, made, score))).toBe("waiting");
      const both = ["g", "h"].map((board) => ({ board, score: 12, run: code(store, made, board), proof: "x" }));
      pass(10_000);
      expect(send(store, made, both, {}, "two")).toEqual({ refused: "player_proofs_full" });
      // The run code and the key still work.
      say(store, idOf(store, 10), false);
      expect(send(store, made, both, {}, "two").scores.map(({ result }: any) => result)).toEqual(["waiting", "waiting"]);
      expect(send(store, made, both, {}, "two")).toMatchObject({ duplicate: true });
    }));

  it("keep room for signed-in players when guests filled theirs", () =>
    inside("guests", (store) => {
      game(store);
      const [flood, late, mine] = [guest(store), guest(store), known(store)];
      fill(store, flood, PROOFS.guests);
      expect(result(play(store, late, 5))).toBe("proofs_full");
      expect(result(play(store, mine, 6))).toBe("waiting");
      const crowd = known(store);
      fill(store, crowd, PROOFS.app - PROOFS.guests - 1);
      expect(result(play(store, mine, 7))).toBe("proofs_full");
    }));

  it("cost no count for a second refusal while the list is full, and open after an answer", () =>
    inside("full", (store) => {
      game(store);
      const [flood, late] = [guest(store), guest(store)];
      fill(store, flood, PROOFS.guests);
      const run = code(store, late);
      pass(10_000);
      const again = () => send(store, late, [{ board: "g", score: 5, run, proof: "x" }]);
      const costs = [rowsOf(store, again), rowsOf(store, again)];
      expect(costs[0]!.read).toBeGreaterThan(PROOFS.guests);
      expect(costs[1]!.read).toBeLessThan(30);
      expect(result(again())).toBe("proofs_full");
      expect(say(store, `${flood}-000001`, false)).toMatchObject({ result: "refused" });
      expect(result(again())).toBe("waiting");
      // The end of a score opens it too, after 5 minutes at most.
      const other = guest(store);
      expect(result(play(store, other, 5))).toBe("proofs_full");
      store.all("UPDATE waiting_score SET ends = ? WHERE id = ?", Date.now(), `${flood}-000002`);
      pass(5 * MINUTE);
      expect(result(play(store, other, 6))).toBe("waiting");
    }));

  it("cost a few counts in half an hour of refused calls", () =>
    inside("flood", (store) => {
      game(store);
      const [flood, late] = [guest(store), guest(store)];
      fill(store, flood, PROOFS.guests);
      const run = code(store, late);
      const { read } = rowsOf(store, () => {
        for (let i = 0; i < 180; i++) {
          pass(10_000);
          expect(result(send(store, late, [{ board: "g", score: 5, run, proof: "x" }]))).toBe("proofs_full");
        }
      });
      expect(read).toBeLessThan(7 * 2 * PROOFS.guests + 180 * 30);
    }));

  it("count a new score without counting all again, and still stop at the most", () =>
    inside("near", (store) => {
      game(store, { mode: "total" });
      const [crowd, one, two] = [known(store), guest(store), guest(store)];
      fill(store, crowd, PROOFS.app - 4);
      expect(result(play(store, one, 1))).toBe("waiting");
      const run = code(store, one);
      pass(10_000);
      expect(rowsOf(store, () => expect(result(send(store, one, [{ board: "g", score: 2, run, proof: "x" }]))).toBe("waiting")).read).toBeLessThan(40);
      expect(store.waiting).toMatchObject({ all: PROOFS.app - 2, made: 2 });
      expect(["3", "4", "5"].map((score) => result(play(store, two, Number(score))))).toEqual(["waiting", "waiting", "proofs_full"]);
      expect(count(store)).toBe(PROOFS.app);
    }));

  it("leave out what nobody can answer, at once, and count it again when somebody can", () =>
    inside("closed-places", (store) => {
      game(store, {}, { key: "h" });
      const [flood, late, other] = [guest(store), guest(store), guest(store)];
      for (const score of [1, 2, 3]) play(store, late, score);
      fill(store, flood, PROOFS.guests - 3);
      expect(result(play(store, late, 9, { board: "h" }))).toBe("player_proofs_full");
      expect(result(play(store, other, 9, { board: "h" }))).toBe("proofs_full");
      save(store, { archived: true });
      expect(result(play(store, late, 9, { board: "h" }))).toBe("waiting");
      expect(result(play(store, other, 9, { board: "h" }))).toBe("waiting");
      save(store, { archived: false });
      expect(result(play(store, other, 10, { board: "h" }))).toBe("proofs_full");
      restrictPlayer(store, flood, true, Date.now());
      expect(result(play(store, other, 10, { board: "h" }))).toBe("waiting");
      restrictPlayer(store, flood, false, Date.now());
      expect(result(play(store, other, 11, { board: "h" }))).toBe("proofs_full");
    }));

  it("refuse a missing and a too large proof without using the run code", () =>
    inside("size", (store) => {
      game(store);
      const id = guest(store);
      const run = code(store, id);
      pass(10_000);
      const sent = { board: "g", score: 7, run };
      expect(send(store, id, [sent])).toEqual({ refused: "proof_missing", board: "g" });
      // Letters of two bytes each.
      expect(send(store, id, [{ ...sent, proof: "é".repeat(PROOFS.bytes / 2) + "x" }])).toEqual({ refused: "proof_too_large" });
      expect(send(store, id, [{ ...sent, proof: "é".repeat(PROOFS.bytes / 2) }])).toMatchObject({ scores: [{ result: "waiting" }] });
      expect(waiting(store)).toMatchObject([{ bytes: PROOFS.bytes }]);
    }));

  it("keep a proof exactly, and refuse what a text cannot hold", () =>
    inside("exact", (store) => {
      game(store);
      const proof = " \r\n\t\"\\é日本 👩‍🚀 e\u0301 ";
      play(store, guest(store), 7, { proof });
      expect(readProof(store, idOf(store, 7), Date.now())).toMatchObject({ proof, bytes: Buffer.byteLength(proof) });
      expect(gameScores.parse({ scores: [{ board: "g", score: 1, proof: "", signature: "" }] }).scores).toEqual([{ board: "g", score: 1 }]);
      for (const bad of ["a\0b", "\ud800"]) expect(gameScores.safeParse({ scores: [{ board: "g", score: 1, proof: bad }] }).success).toBe(false);
      expect(gameScores.safeParse({ scores: [{ board: "g", score: 1, proof }] }).success).toBe(true);
    }));
});

describe("a player whose score waits", () => {
  it("takes it along when they are deleted, and so do guests who are removed", () =>
    inside("deleted", (store) => {
      hook(store, "score.waiting");
      game(store);
      const [one, two] = [guest(store), guest(store)];
      play(store, one, 5);
      play(store, two, 6);
      expect(erase(store, one, Date.now(), LOTS, Date.now())).toMatchObject({ deleted: true });
      expect(waiting(store)).toMatchObject([{ player: two }]);
      expect(messages(store, "score.waiting")).toMatchObject([{ player: two }]);
      expect(removeGuests(store, { from: NOW - 1, to: Date.now(), check: false }, Date.now())).toMatchObject({ removed: 1 });
      expect(count(store)).toBe(0);
    }));

  it("stays while they have nothing else", () =>
    inside("stays", (store) => {
      game(store);
      const [has, none] = [guest(store), guest(store)];
      play(store, has, 5);
      store.all("UPDATE waiting_score SET ends = ?", Date.now() + 60 * DAY); // Longer than a guest without anything stays.
      clean(store, Date.now() + 10 * DAY);
      expect([numberOf(store, has), numberOf(store, none)]).toEqual([expect.any(Number), undefined]);
    }));

  it("brings it to the account that takes them in, also with keep and over the 5", () =>
    inside("merged", (store) => {
      game(store, { mode: "total" });
      const mine = known(store);
      for (let i = 1; i <= PROOFS.each; i++) play(store, mine, i);
      const old = guest(store);
      play(store, old, 10);
      expect(mergePlayers(store, mine, { guest: old, add: false, keep: "player" } as never, "m1", LOTS, Date.now())).not.toHaveProperty("refused");
      expect(waiting(store).filter(({ player }) => player === mine)).toHaveLength(PROOFS.each + 1);
      expect(yes(store, 10)).toMatchObject({ result: "counted" });
      const other = guest(store);
      play(store, other, 20);
      expect(signIn(store, { id: "pl_a", provider: "google", nonce: "n", ends: Date.now() + HOUR, guest: other, server: false }, LOTS, Date.now())).not.toHaveProperty("refused");
      expect(waiting(store).find(({ score }) => score === 20)!.player).toBe("pl_a");
    }));

  it("goes to the hidden pool when they are hidden at the yes", () =>
    inside("hidden", (store) => {
      game(store);
      const id = guest(store);
      play(store, id, 5);
      hidePlayer(store, id, "everyone", LOTS, Date.now());
      expect(yes(store, 5)).toMatchObject({ result: "counted" });
      expect([list(store), store.all("SELECT board < 0 AS pool FROM entry")]).toEqual([[], [{ pool: 1 }]]);
    }));

  it("is left out while they are restricted or the board is archived, and nobody can answer", () =>
    inside("left-out", (store) => {
      game(store, {}, { key: "h" });
      const [kept, other] = [guest(store), guest(store)];
      play(store, kept, 5);
      play(store, other, 6, { board: "h" });
      const [one, two] = [idOf(store, 5), idOf(store, 6)];
      expect(countProofs(store, Date.now())).toEqual({ g: 1, h: 1 });
      restrictPlayer(store, kept, true, Date.now());
      save(store, { key: "h", archived: true });
      expect([waiting(store), countProofs(store, Date.now()), proofsOn(store, boardFor(store, "g")!, Date.now())]).toEqual([[], {}, { of: 0, list: [] }]);
      expect([readProof(store, one, Date.now()), say(store, one), say(store, one, false)]).toEqual(Array(3).fill({ refused: "player_restricted" }));
      expect([readProof(store, two, Date.now()), say(store, two)]).toEqual(Array(2).fill({ refused: "archived", board: "h" }));
      restrictPlayer(store, kept, false, Date.now());
      save(store, { key: "h", archived: false });
      expect([yes(store, 5), yes(store, 6)]).toMatchObject([{ result: "counted" }, { result: "counted" }]);
    }));

  it("has it in their copy with the proof", () =>
    inside("copy", (store, object) => {
      game(store);
      const id = guest(store);
      play(store, id, 5, { proof: "seed 5" });
      const sent = { board: "g", period: null, score: 5, occurred_at: new Date(Date.now()).toISOString(), ends_at: new Date(Date.now() + 7 * DAY).toISOString(), proof: "seed 5" };
      expect(copyOf(store, id)!.waiting_scores).toEqual([sent]);
      expect((object.guestCopy(id) as any).waiting_scores).toEqual([sent]);
    }));
});

describe("what a yes does", () => {
  it("marks an unusual score then, and tells only the server", () =>
    inside("unusual", (store) => {
      game(store, { unusual: 4 });
      for (let i = 0; i < 30; i++) store.change(Date.now(), () => countEvent(store, { player: `p${i}`, key: "e", at: Date.now(), scores: [{ board: "g", score: 1, run: "no" }] }, LOTS, Date.now()));
      save(store, { unusual: 4, archived: false });
      for (let i = 0; i < 30; i++) {
        const { run } = startRun(store, { player: `p${i}`, board: "g" }, LOTS, Date.now()) as { run: string };
        pass(10_000);
        countEvent(store, { player: `p${i}`, key: "f", at: Date.now(), scores: [{ board: "g", score: 100 + i, run }] }, LOTS, Date.now());
      }
      expect(play(store, guest(store), 5000)).toMatchObject({ scores: [{ result: "waiting" }] });
      expect(countUnusual(store)).toEqual({});
      expect(yes(store, 5000)).toMatchObject({ result: "counted", unusual: true });
      expect(countUnusual(store)).toEqual({ g: 1 });
    }));

  it("counts for the team of the player, and not for one that they joined later", () =>
    inside("teams", (store) => {
      saveSetup(store, setupSchema.parse({ teams: { size: 5 } }), Date.now());
      game(store, { mode: "total", teams: true });
      for (const team of ["red", "blue"]) saveTeam(store, team, undefined, LOTS, Date.now());
      const [early, late] = [known(store), known(store)];
      // Only a player who signed in can be in a team. They play here with the secret of a guest.
      const join = (team: string, id: string) => {
        store.all("UPDATE player SET device = 2 WHERE external_id = ?", id);
        expect(joinTeam(store, team, id, undefined, LOTS, Date.now())).not.toHaveProperty("refused");
        store.all("UPDATE player SET device = 1 WHERE external_id = ?", id);
      };
      join("red", early);
      play(store, early, 5);
      play(store, late, 6);
      pass(1000);
      join("blue", late);
      yes(store, 5);
      yes(store, 6);
      const teams = (teamsTop(store, boardFor(store, "g")!, [""], 10, undefined, false) as any).list.map(({ team, score }: any) => [team, score]);
      expect(teams).toEqual([["red", 5]]);
      expect(list(store)).toEqual([6, 5]);
      // From now on both count.
      play(store, late, 7);
      yes(store, 7);
      expect((teamsTop(store, boardFor(store, "g")!, [""], 10, undefined, false) as any).list.map(({ team, score }: any) => [team, score])).toEqual([["blue", 7], ["red", 5]]);
    }));

  it("sends a score to Steam only then", () =>
    inside("steam", (store) => {
      game(store, { steam: 7001 });
      const id = guest(store);
      store.all("INSERT INTO steam_player (player, steam, sign_in, yes, day, sends) VALUES (?, '76561197960287930', 'pl_a', 0, '2038-12-23', 0)", numberOf(store, id)!);
      store.all("UPDATE steam_player SET due = NULL");
      const waits = () => store.all<{ due: number | null }>("SELECT due FROM steam_player")[0]!.due !== null;
      play(store, id, 5);
      expect(waits()).toBe(false);
      yes(store, 5);
      expect(waits()).toBe(true);
    }));

  it("comes with a webhook that never has the proof", () =>
    inside("webhook", (store) => {
      hook(store, "score.waiting");
      game(store);
      const id = guest(store);
      play(store, id, 5, { proof: "a-proof-of-a-round" });
      expect(messages(store, "score.waiting")).toEqual(waiting(store));
      expect(messages(store, "score.waiting")[0]).toMatchObject({ player: id, score: 5, bytes: 18 });
      expect(JSON.stringify(store.all("SELECT * FROM outbox"))).not.toContain("a-proof");
    }));
});

describe("a board for the last hours", () => {
  it("counts a yes while the score is still in them, and says kept after that", () =>
    inside("rolling", (store) => {
      game(store, { period: "last_24_hours" });
      const id = guest(store);
      for (const score of [50, 60]) play(store, id, score);
      expect(yes(store, 50)).toMatchObject({ result: "counted" });
      expect(list(store)).toEqual([50]);
      pass(26 * HOUR);
      due(store);
      expect(yes(store, 60)).toEqual({ board: "g", period: "", result: "kept" });
      expect([list(store), count(store), count(store, "recent"), count(store, "entry")]).toEqual([[], 0, 0, 0]);
    }));

  it("lets a lower score wait when it can still be the best one later", () =>
    inside("rolling-lower", (store) => {
      game(store, { period: "last_24_hours" });
      const id = guest(store);
      play(store, id, 90);
      yes(store, 90);
      expect(result(play(store, id, 80))).toBe("kept"); // In the same hour as the better one.
      pass(3 * HOUR);
      expect(result(play(store, id, 80))).toBe("waiting");
      expect(yes(store, 80)).toMatchObject({ result: "kept" });
      expect(list(store)).toEqual([90]);
      pass(23 * HOUR);
      due(store);
      expect(list(store)).toEqual([80]);
    }));
});

describe("the list and the setting", () => {
  it("shows the oldest 100, then the next, and reads no proof", () =>
    inside("list", (store) => {
      game(store, {}, { key: "h" });
      const [one, two] = [known(store), known(store)];
      fill(store, one, 150);
      pass(1000);
      fill(store, two, 3, "h");
      const first = listProofs(store, Date.now()) as any;
      expect([first.proofs.length, first.more, first.proofs[0].score]).toEqual([100, true, 1]);
      expect(JSON.stringify(first)).not.toContain('"proof"');
      expect(listProofs(store, Date.now(), "h")).toMatchObject({ proofs: [{ board: "h" }, { board: "h" }, { board: "h" }], more: false });
      expect(listProofs(store, Date.now(), "nope")).toEqual({ refused: "unknown_board", board: "nope" });
      for (const { id } of first.proofs) say(store, id, false);
      const next = listProofs(store, Date.now(), "g") as any;
      expect([next.proofs.length, next.more, next.proofs[0].score]).toEqual([50, false, 101]);
      expect(proofsOn(store, boardFor(store, "g")!, Date.now())).toMatchObject({ of: 50, list: { length: 50 } });
      // The query names its columns, and the proof is not one of them.
      expect(listProofs.toString() + proofsOn.toString()).not.toMatch(/SELECT \*|proof FROM/);
    }));

  it("keeps the rules of a board while a score waits, and takes an answer after the setting went off", () =>
    inside("rules", (store) => {
      game(store);
      const id = guest(store);
      play(store, id, 5);
      expect((listBoards(store) as any[])[0].locked).toBe(true);
      expect(save(store, { mode: "total" })).toHaveProperty("refused");
      expect(save(store, { proof: false })).toMatchObject({ saved: true });
      expect(result(play(store, id, 4, { proof: undefined }))).toBe("counted");
      expect(yes(store, 5)).toMatchObject({ result: "counted" });
      expect(list(store)).toEqual([5]);
    }));

  it("needs unchecked, is off by default, stays when left out and stands in the words", () =>
    inside("setting", (store) => {
      expect(save(store, { unchecked: false })).toMatchObject({ refused: "bad_request", board: "g", issues: [{ field: "boards.proof" }] });
      game(store);
      saveBoards(store, [boardSchema.parse({ key: "g", ...OPEN })], false, Date.now());
      const [board] = listBoards(store) as any[];
      expect(board.proof).toBe(true);
      expect(inWords(board)).toContain("Each score from the game waits until your server says yes, for 7 days at most.");
      expect(inWords({ ...board, proof: false })).not.toContain("says yes");
      saveBoards(store, [boardSchema.parse({ key: "new", ...OPEN })], false, Date.now());
      expect((listBoards(store) as any[]).find(({ key }) => key === "new").proof).toBe(false);
    }));

  it("costs nothing while it is off, and few rows while it is on", async () => {
    const plain = await inside("rows-off", (store) => {
      game(store, { proof: false });
      const id = guest(store);
      const next = (score: number, more: object = {}) => {
        const run = code(store, id);
        pass(10_000);
        return rowsOf(store, () => expect(result(send(store, id, [{ board: "g", score, run, ...more }]))).toBe("counted"));
      };
      // The rows of the table are what a score wrote and read before there were proofs, whatever the game sends along.
      return [next(1), next(2), next(3, { proof: "x" })];
    });
    expect(plain[2]).toEqual(plain[1]);
    const costs = await inside("rows-on", (store) => {
      game(store);
      const id = guest(store);
      const wait = (score: number) => {
        const run = code(store, id);
        pass(10_000);
        return rowsOf(store, () => expect(result(send(store, id, [{ board: "g", score, run, proof: "x" }]))).toBe("waiting"));
      };
      const [first, second] = [wait(1), wait(2)];
      const answers = [rowsOf(store, () => yes(store, 1)), rowsOf(store, () => say(store, idOf(store, 2), false))];
      return { first, second, yes: answers[0]!, no: answers[1]! };
    });
    // A new row is itself and one line of an index. A score that waits writes no entry and no tally, and the yes writes them. An answer is a call, with a line in the log of events.
    expect([plain.map(({ written }) => written), costs.first.written, costs.second.written, costs.yes.written, costs.no.written]).toEqual([[7, 7, 7], 6, 5, 6, 3]);
    expect(Math.max(costs.first.read, costs.second.read, costs.yes.read, costs.no.read)).toBeLessThan(25);
  });
});

describe("over HTTP", () => {
  const [ann, bob, cat] = [new Person("ann@proofs.test"), new Person("bob@proofs.test"), new Person("cat@proofs.test")] as const; // A person makes only so many apps in a day.
  const agent = new Agent("Prover");
  const page = callsAt("/api/apps");
  const BOARD = { ...OPEN, key: "g", public: true, proof: true };
  const newApp = async (name: string, boards: object[] = [BOARD], who = ann) => {
    const user = (await env.DB.prepare("SELECT id FROM user WHERE email = ?").bind(who.email).first<string>("id"))!;
    const actor = await studioOf(env.DB, user);
    const made = await liveApp(actor, { name });
    expect((await page(who, "POST", `/${made.app.id}/boards`, { boards })).body.saved).toBe(true);
    return { ...made, actor, id: made.app.id };
  };
  type Made = Awaited<ReturnType<typeof newApp>>;
  const call = async (path: string, bearer: string, method = "GET", body?: object) => {
    const res = await worker(`${SITE}${path}`, { method, headers: { ...(bearer && { Authorization: `Bearer ${bearer}` }), "Idempotency-Key": `call-${keys++}` }, body: body && JSON.stringify(body) });
    const text = await res.text();
    return { status: res.status, text, body: (text.startsWith("{") ? JSON.parse(text) : null) as any };
  };
  const round = async ({ key }: Pick<Made, "key">, more: object = {}) => {
    const { player, secret } = (await call(`/v1/public/${key}/players`, "", "POST", {})).body;
    const { run } = (await call(`/v1/public/${key}/runs`, secret, "POST", { board: "g" })).body;
    pass(10_000);
    return { player: player as string, secret: secret as string, ...(await call(`/v1/public/${key}/events`, secret, "POST", { scores: [{ board: "g", score: 777, run, proof: "a-proof-of-a-round", ...more }] })) };
  };
  const listed = async ({ secret }: Made) => (await call("/v1/proofs", secret)).body.proofs as { id: string; player: string }[];

  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: NOW });
    await ann.signIn();
    await bob.signIn();
    await cat.signIn();
    await agent.ask(ann);
  });
  // A sign-in ends, so the clock of these tests never goes back before it.
  afterAll(() => void vi.useRealTimers());

  it("lets a score wait, and shows it on no board, embed or card", async () => {
    const made = await newApp("Shown");
    const said = await round(made);
    expect(said.body).toMatchObject({ duplicate: false, scores: [{ board: "g", result: "waiting" }] });
    expect((await call("/v1/boards/g/top", made.secret)).body.list).toEqual([]);
    expect((await call(`/v1/public/${made.key}/boards/g/top`, "")).body.list).toEqual([]);
    expect((await call(`/embed/${made.key}/g`, "")).text).not.toMatch(/777|a-proof/);
    expect((await call("/v1/cards", made.secret, "POST", { player: said.player, board: "g" })).body.error).toBe("no_card");
    const { id } = (await listed(made))[0]!;
    expect((await call(`/v1/proofs/${id}`, made.secret)).body).toMatchObject({ id, player: said.player, score: 777, proof: "a-proof-of-a-round" });
    expect((await call(`/v1/proofs/${id}`, made.secret, "POST", { ok: true })).body).toEqual({ board: "g", period: "", result: "counted" });
    expect((await call(`/v1/public/${made.key}/boards/g/top`, "")).body.list).toMatchObject([{ score: 777 }]);
    expect((await call(`/v1/proofs/${id}`, made.secret, "POST", { ok: true }))).toMatchObject({ status: 404, body: { error: "no_proof" } });
  });

  it("takes 64 KB of quotes in one request", async () => {
    const made = await newApp("Large");
    expect((await round(made, { proof: '"'.repeat(PROOFS.bytes) })).body).toMatchObject({ scores: [{ result: "waiting" }] });
    expect(await round(made, { proof: `${'"'.repeat(PROOFS.bytes)}x` })).toMatchObject({ status: 413, body: { error: "proof_too_large" } });
    expect(await round(made, { proof: undefined })).toMatchObject({ status: 400, body: { error: "proof_missing" } });
  });

  it("takes an empty signature and an empty proof for none, as Unity sends texts that are not set", async () => {
    const unset = { signature: "", proof: "" };
    const dan = new Person("dan@proofs.test");
    await dan.signIn();
    const plain = await newApp("Plain", [{ ...BOARD, proof: false }], dan);
    expect(await round(plain, unset)).toMatchObject({ status: 200, body: { scores: [{ result: "counted" }] } });
    expect(await round(await newApp("Asks", [BOARD], dan), unset)).toMatchObject({ status: 400, body: { error: "proof_missing", board: "g" } });
    expect(await round(await newApp("Signs", [{ ...BOARD, proof: false, signed: true }], dan), unset)).toMatchObject({ status: 400, body: { error: "signature_missing", board: "g" } });
  });

  it("opens the three calls for a full key only, and leaves the proofs out for a key that reads", async () => {
    const made = await newApp("Keys", [BOARD], cat);
    const { player } = await round(made);
    const { id } = (await listed(made))[0]!;
    const [reads, sends] = [await secretFor(made.actor, made.app, "read"), await secretFor(made.actor, made.app, "send")];
    for (const [key, why] of [[reads, "key_only_reads"], [sends, "key_only_sends"]] as const)
      for (const [method, path, body] of [["GET", "/v1/proofs"], ["GET", `/v1/proofs/${id}`], ["POST", `/v1/proofs/${id}`, { ok: true }]] as const) expect([why, method, (await call(path, key, method, body)).body.error]).toEqual([why, method, why]);
    expect((await call(`/v1/players/${player}`, reads)).text).not.toMatch(/waiting_scores|a-proof/);
    expect((await call(`/v1/players/${player}`, made.secret)).body.waiting_scores).toMatchObject([{ proof: "a-proof-of-a-round" }]);
    expect(await listed(made)).toHaveLength(1);
  });

  it("never finds a score of another app by its id", async () => {
    const [mine, other] = [await newApp("Mine", [BOARD], cat), await newApp("Other", [BOARD], cat)];
    await round(mine);
    const { id } = (await listed(mine))[0]!;
    expect(await listed(other)).toEqual([]);
    for (const [method, body] of [["GET"], ["POST", { ok: true }]] as const) expect(await call(`/v1/proofs/${id}`, other.secret, method, body)).toMatchObject({ status: 404, body: { error: "no_proof" } });
    expect(await page(cat, "POST", `/${other.id}/waiting`, { id, ok: true })).toMatchObject({ status: 404, body: { error: "no_proof" } });
    expect(await listed(mine)).toHaveLength(1);
  });

  it("lets a person answer on the page, and writes a line without the player", async () => {
    const made = await newApp("Page");
    const { player } = await round(made);
    const { body } = await page(ann, "GET", `/${made.id}/boards/g/waiting`);
    expect(body).toEqual({ board: "g", of: 1, list: [{ id: expect.any(String), player, handle: expect.any(String), label: expect.any(String), period: null, score: 777, bytes: 18, at: expect.any(String), ends: expect.any(String) }] });
    const answer = { id: body.list[0].id, ok: true };
    expect((await page(bob, "GET", `/${made.id}/boards/g/waiting`)).status).toBe(404); // Not of this studio.
    await env.DB.prepare("INSERT INTO member SELECT ?, id, 'viewer', ? FROM user WHERE email = ?").bind(made.actor.workspace, Date.now(), bob.email).run();
    expect((await page(bob, "GET", `/${made.id}/boards/g/waiting`)).status).toBe(200);
    expect((await page(bob, "POST", `/${made.id}/waiting`, answer)).status).toBe(403);
    await env.DB.prepare("UPDATE app SET status = 'suspended' WHERE id = ?").bind(made.id).run();
    expect((await page(ann, "POST", `/${made.id}/waiting`, answer)).body.error).toBe("suspended");
    await env.DB.prepare("UPDATE app SET status = 'live' WHERE id = ?").bind(made.id).run();
    expect((await page(ann, "POST", `/${made.id}/waiting`, answer)).body).toEqual({ board: "g", period: "", result: "counted" });
    const { results } = await env.DB.prepare('SELECT what, "on" FROM trail WHERE app = ? AND what LIKE \'player.proof%\'').bind(made.id).all<Record<string, unknown>>();
    expect(results).toHaveLength(1);
    expect(JSON.stringify(results)).not.toContain(player);
  });

  it("has the proof in no log, event line, export, nightly copy or answer to an agent", async () => {
    const lines: string[] = [];
    for (const kind of ["log", "info", "warn", "error"] as const) vi.spyOn(console, kind).mockImplementation((...said) => void lines.push(said.map(String).join(" ")));
    const made = await newApp("Quiet");
    await round(made);
    await round(made, { proof: `a-proof-of-a-round${"x".repeat(PROOFS.bytes)}` });
    await backUp(env, Date.now());
    const status = (await agent.use("get_status", { app: made.id })).body;
    expect(status.waiting_scores).toEqual({ g: 1 });
    const said = [
      JSON.stringify([status, (await agent.use("get_setup", { app: made.id })).body, (await agent.use("list_events", { app: made.id })).body, (await agent.use("read_board", { app: made.id, board: "g" })).body]),
      await (await ann.open(`/api/apps/${made.id}/export`)).text(),
      JSON.stringify((await page(ann, "GET", `/${made.id}/boards/g/waiting`)).body),
      await runInDurableObject(appObject(env, made.app), ({ store }) => JSON.stringify([store.all("SELECT * FROM event_log"), store.all("SELECT * FROM outbox")])),
      ...(await Promise.all((await env.BACKUPS.list({ prefix: `apps/${made.id}/` })).objects.map(async ({ key }) => (await env.BACKUPS.get(key))!.text()))),
    ];
    expect(said).toHaveLength(5);
    for (const text of [...said, lines.join("\n")]) expect(text).not.toContain("a-proof");
    expect(said[4]).not.toContain("waiting_score");
  });

  const mark = (made: Made, for_children: boolean) => call("/v1/profile", made.secret, "PUT", { type: "game", name: "Nest", for_children });
  const back = async (made: Made) => {
    await restoreApp(env, await appNow(made.id), new Date(Date.now()).toISOString().slice(0, 10));
    await env.DB.prepare("UPDATE app SET status = 'live' WHERE id = ?").bind(made.id).run();
  };
  const boardOf = (made: Made, which = "g") => runInDurableObject(appObject(env, made.app), ({ store }) => boardFor(store, which)!.settings);

  it("is not for an app made for children, blocks such a profile, and stays off after a restore", async () => {
    const made = await newApp("Nest", [BOARD], bob);
    expect((await mark(made, true)).body).toMatchObject({ error: "not_for_children" });
    await round(made);
    await backUp(env, Date.now());
    expect((await page(bob, "POST", `/${made.id}/boards`, { boards: [{ ...BOARD, proof: false, archived: true }] })).body.saved).toBe(true);
    // The profile says what still waits from before.
    expect((await mark(made, true)).body.left).toEqual({ messages: 0, saves: 0, proofs: 1 });
    expect((await call("/v1/boards", made.secret, "POST", { boards: [{ ...BOARD, archived: false }] })).body.error).toBe("not_for_children");
    await back(made);
    expect(await boardOf(made)).toMatchObject({ proof: false, archived: true });
  });

  it("stays on after a restore of an older copy, only where the game wrote then too", async () => {
    const made = await newApp("Kept", [{ ...BOARD, proof: false }, { key: "h", title: "H", mode: "best" }], bob);
    await backUp(env, Date.now());
    expect((await page(bob, "POST", `/${made.id}/boards`, { boards: [BOARD, { ...BOARD, key: "h" }] })).body.saved).toBe(true);
    await round(made);
    await back(made);
    expect([(await boardOf(made)).proof, (await boardOf(made, "h")).proof]).toEqual([true, false]);
    expect(await listed(made)).toEqual([]);
    expect((await round(made)).body).toMatchObject({ scores: [{ result: "waiting" }] });
  });

  it("is answered by the sample of the guide", async () => {
    const made = await newApp("Sample", [{ ...BOARD, mode: "total" }], bob);
    for (const proof of ["real", "fake", "real"]) await round(made, { proof });
    const code = [...guide("no_server", SITE).matchAll(/```js\n([\s\S]*?)```/g)].map(([, one]) => one!).find((one) => one.includes("function checkRounds("))!;
    const checkRounds = new Function("fetch", "process", `${code}\nreturn checkRounds;`)(worker, { env: { SCOREROOST_KEY: made.secret } });
    expect(await checkRounds(async ({ proof }: { proof: string }) => proof === "real")).toBeUndefined();
    expect(await listed(made)).toEqual([]);
    expect((await call("/v1/boards/g/top", made.secret)).body.list).toHaveLength(2);
  });
});
