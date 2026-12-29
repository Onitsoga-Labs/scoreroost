import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { randomBytes } from "node:crypto";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { z } from "zod";
import { appObject } from "../worker/app-object";
import { boardFor, saveBoards } from "../worker/app-object/board";
import { clean } from "../worker/app-object/clean";
import { erase } from "../worker/app-object/erase";
import { exportPart, restorePart } from "../worker/app-object/export";
import { hidePlayer } from "../worker/app-object/hidden";
import { guestChoice, guestHides, guestName, setGuestName, startGuest } from "../worker/app-object/made";
import { mergePlayers } from "../worker/app-object/merge";
import { copyOf, placesOf } from "../worker/app-object/person";
import { decideName, keepName, keepNames, putNamesBack } from "../worker/app-object/player";
import { countEvent, countLook } from "../worker/app-object/score";
import { saveSetup } from "../worker/app-object/setup";
import { signIn } from "../worker/app-object/signed-in";
import { DAY, type Store } from "../worker/app-object/store";
import { decideTeamName, readTeam, saveTeam } from "../worker/app-object/team";
import { placed, publicTop } from "../worker/app-object/view";
import { type Actor, createApp } from "../worker/apps";
import { addPublicKey } from "../worker/public-keys";
import { restoreRules } from "../worker/restore-rules";
import { board, setup as setupSchema } from "../worker/schemas";
import { madeStudio, secretFor } from "./agent";
import { limitRows, room } from "./room";

/* What players decide in a game: their own name, and whether they are on public boards. All names and ids are made up. */

const NOW = Date.parse("2027-01-01T12:00:00Z");
const LOTS = room(1e9);
beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
afterEach(() => (vi.useRealTimers(), vi.restoreAllMocks()));

const inside = <T>(name: string, run: (store: Store) => T) => runInDurableObject(appObject(env, { id: `choices ${name}`, jurisdiction: "eu" }), (app) => run(app.store));
const names = (store: Store, sent: z.input<typeof setupSchema>["names"]) => expect(saveSetup(store, setupSchema.parse({ names: sent }), Date.now())).toMatchObject({ saved: true });
const wait = (ms: number) => vi.setSystemTime(Date.now() + ms);
/** A guest needs a board that takes scores from the game. */
const ARCADE = board.parse({ key: "arcade", title: "Arcade", mode: "best", public: true, most: 1000, run_code: true, least_seconds: 5, unchecked: true });
const newGuest = (store: Store) => (saveBoards(store, [ARCADE], false, Date.now()), startGuest(store, LOTS, Date.now()) as { player: string }).player;
const choose = (store: Store, id: string, name: string | null, check = false, budget = LOTS) => (wait(1), setGuestName(store, id, { name, check }, budget, Date.now()) as any);
const server = (store: Store, id: string, name: string | null, byPlayer = false) => (wait(1), countLook(store, id, undefined, Date.now(), LOTS, Date.now(), name, byPlayer) as any);
const event = (store: Store, id: string, name?: string | null, score = 5) => (wait(1), countEvent(store, { player: id, key: randomBytes(8).toString("hex"), at: Date.now(), ...(name !== undefined && { name }), scores: boardFor(store, "b") ? [{ board: "b", score }] : [] } as never, LOTS, Date.now()) as any);
const decide = (store: Store, id: string, decision: "keep" | "refuse" | "stop" | "allow", text?: string) => (wait(1), decideName(store, id, decision, Date.now(), text) as any);
const boards = (store: Store) => saveBoards(store, [board.parse({ key: "b", title: "B", mode: "best", public: true })], false, Date.now());
const written = (store: Store) => store.told(Date.now()).rows_written;
const changedAt = (store: Store, id: string) => store.all<{ name_changed: number | null; name_free: number }>("SELECT name_changed, name_free FROM player WHERE external_id = ?", id)[0]!;
const enter = (store: Store, id: string, guest?: string) => signIn(store, { id, provider: "google", nonce: randomBytes(8).toString("hex"), ends: Date.now() + 3_600_000, server: false, ...(guest && { guest }) }, LOTS, Date.now());

describe("when a player may change the name", () => {
  it("counts as the table says, with 7 days", () =>
    inside("table", (store) => {
      names(store, { from: "everyone", change_days: 7 });
      const id = newGuest(store);
      expect(choose(store, id, "Drgaon")).toMatchObject({ result: "set", name: "Drgaon", can_change: true, next_change_at: null });
      // The first change corrects a typing mistake at once, and the days start with it.
      const changed = Date.now() + 1;
      expect(choose(store, id, "Dragon")).toMatchObject({ result: "set", name: "Dragon", can_change: false, next_change_at: new Date(changed + 7 * DAY).toISOString() });
      expect(changedAt(store, id).name_changed).toBe(changed);
      // Another spelling has no wait, and moves nothing.
      expect(choose(store, id, "DRAGON")).toMatchObject({ result: "set", name: "DRAGON" });
      expect(changedAt(store, id).name_changed).toBe(changed);
      const no = choose(store, id, "Larkin");
      expect(no).toEqual({ refused: "name_too_soon", next_change_at: new Date(changed + 7 * DAY).toISOString(), retry_after: Math.ceil((changed + 7 * DAY - Date.now()) / 1000) });
      // Taking it away always works, and a new name after it is a change: else that would be a way around.
      expect(choose(store, id, null)).toMatchObject({ result: "removed", name: null, can_change: false });
      expect(choose(store, id, "Dragon").refused).toBe("name_too_soon");
      // The server sets what it wants, and that counts for nothing.
      expect(server(store, id, "Wrenna")).toMatchObject({ name: { result: "set" } });
      expect(changedAt(store, id).name_changed).toBe(changed);
      vi.setSystemTime(changed + 7 * DAY - 1);
      expect(guestName(store, id)).toMatchObject({ can_change: false });
      vi.setSystemTime(changed + 7 * DAY);
      expect(guestName(store, id)).toMatchObject({ can_change: true, next_change_at: null });
      expect(choose(store, id, "Larkin")).toMatchObject({ result: "set" });
    }));

  it("holds for a server that says that the player chose it, and is no limit with 0 and an end with null", () =>
    inside("days", (store) => {
      names(store, { from: "server", refuse: ["Studio"] });
      for (const name of ["Wrenna", "Finchly"]) expect(server(store, "p", name, true)).toMatchObject({ name: { result: "set" } });
      expect(server(store, "p", "Larkin", true)).toMatchObject({ refused: "name_too_soon" });
      expect(server(store, "q", "StudioBob", true)).toEqual({ refused: "bad_name", why: "word" });
      expect(server(store, "q", "StudioBob")).toMatchObject({ name: { result: "set" } });
      // A setting holds at once, for everybody.
      names(store, { change_days: 0 });
      expect(server(store, "p", "Larkin", true)).toMatchObject({ name: { result: "set" } });
      names(store, { change_days: null });
      expect(server(store, "p", "Wrenna", true)).toEqual({ refused: "name_too_soon", next_change_at: null });
      expect(placesOf(store, "p")).toMatchObject({ can_change_name: false, next_name_change_at: null });
      for (const name of ["Ann", "Anne"]) expect(server(store, "r", name, true)).toMatchObject({ name: { result: "set" } }); // The first change is free here too.
      expect(server(store, "r", "Ann", true).refused).toBe("name_too_soon");
    }));

  it("takes 20 names a day by the real clock, and nothing that was refused or is the same", () =>
    inside("twenty", (store) => {
      names(store, { from: "everyone", change_days: 0 });
      const id = newGuest(store);
      for (let i = 0; i < 20; i++) {
        expect(choose(store, id, i % 2 ? "Ann" : "ANN")).toMatchObject({ result: "set" });
        expect(choose(store, id, i % 2 ? "Ann" : "ANN")).toMatchObject({ result: "same" });
        expect(choose(store, id, "x x").refused).toBe("bad_name");
      }
      const midnight = "2027-01-02T00:00:00.000Z";
      expect(choose(store, id, "ann")).toMatchObject({ refused: "name_too_soon", next_change_at: midnight });
      expect(copyOf(store, id)).toMatchObject({ names_today: 20, can_change_name: false, next_name_change_at: midnight });
      vi.setSystemTime(Date.parse(midnight));
      expect(choose(store, id, "ann")).toMatchObject({ result: "set" });
    }));

  it("cannot be got around with names that are refused", () =>
    inside("loop", (store) => {
      names(store, { from: "everyone" });
      const id = newGuest(store);
      for (const name of ["Ann", "Bob"]) choose(store, id, name);
      for (let i = 0; i < 5; i++) {
        expect(choose(store, id, "AdminBob")).toEqual({ refused: "bad_name", why: "word" });
        expect(choose(store, id, "Larkin").refused).toBe("name_too_soon");
      }
    }));

  it("takes a name away whatever stands in the way, and writes nothing after the first time", () =>
    inside("away", (store) => {
      names(store, true);
      const id = newGuest(store);
      expect(server(store, id, "Wrenna")).toMatchObject({ name: { result: "set" } }); // Names of the server.
      store.all("UPDATE player SET restricted = 1 WHERE external_id = ?", id);
      const none = room(0);
      expect(choose(store, id, "Larkin", false, none).refused).toBe("player_restricted");
      expect(choose(store, id, null, true, none)).toMatchObject({ result: "free", name: "Wrenna" }); // Only a look.
      expect(choose(store, id, null, false, none)).toMatchObject({ result: "removed", name: null });
      const before = written(store);
      for (let i = 0; i < 100; i++) expect(choose(store, id, null, false, none)).toMatchObject({ result: "same" });
      expect(written(store)).toBe(before);
    }));
});

describe("who may choose", () => {
  it("asks a guest to sign in under `signed_in`, and nobody but the server under `server`", () =>
    inside("who", (store) => {
      const id = newGuest(store);
      expect(choose(store, id, "Wrenna").refused).toBe("names_off");
      names(store, true);
      expect(choose(store, id, "Wrenna").refused).toBe("player_names_closed");
      expect(guestName(store, id)).toMatchObject({ name: null, can_change: false, next_change_at: null });
      names(store, { from: "signed_in" });
      expect(choose(store, id, "Wrenna").refused).toBe("sign_in_first");
      const { handle } = enter(store, "pl_a") as { handle: string };
      expect(setGuestName(store, { id: "pl_a", handle, until: Date.now() + DAY, ended: 0 }, { name: "Wrenna", check: false }, LOTS, Date.now())).toMatchObject({ result: "set" });
      names(store, { from: "everyone" });
      expect(choose(store, id, "Larkin")).toMatchObject({ result: "set" });
      expect(erase(store, id, Date.now(), LOTS, Date.now())).toMatchObject({ deleted: true });
      expect(choose(store, id, "Larkin").refused).toBe("bad_player_secret");
    }));

  it("lets no event set a name while players choose, and `PUT` always", () =>
    inside("one writer", (store) => {
      names(store, { from: "everyone" });
      expect(event(store, "new", "Quillon").name).toEqual({ result: "kept" });
      expect(copyOf(store, "new")).not.toHaveProperty("name");
      const id = newGuest(store);
      choose(store, id, "Wrenna");
      expect(event(store, id, "Quillon").name).toEqual({ result: "kept" });
      expect(event(store, id, null).name).toEqual({ result: "kept" });
      expect(guestName(store, id)).toMatchObject({ name: "Wrenna" });
      choose(store, id, null);
      expect(event(store, id, "Wrenna").name).toEqual({ result: "kept" });
      expect(guestName(store, id)).toMatchObject({ name: null });
      expect(server(store, "new", "Quillon")).toMatchObject({ name: { result: "set" } });
    }));

  it("writes nothing for a check, and says that a name is taken only with `never`", () =>
    inside("check", (store) => {
      names(store, { from: "everyone" });
      const [a, b] = [newGuest(store), newGuest(store)];
      choose(store, a, "Wrenna");
      const state = () => JSON.stringify([store.all("SELECT * FROM player ORDER BY number"), store.all("SELECT * FROM name_check"), written(store)]);
      const before = state();
      for (const number of ["shared", "always"] as const) {
        if (number === "always") names(store, { number });
        const [taken, open] = [choose(store, b, "Wrenna", true), choose(store, b, "Larkin", true)];
        expect(taken).toMatchObject({ result: "free", name: null });
        expect(taken).toEqual(open);
        if (number === "shared") expect(state()).toBe(before);
      }
      names(store, { number: "never" });
      expect(choose(store, b, "Wrenna", true)).toMatchObject({ refused: "player_name_taken", suggestions: [expect.any(String), expect.any(String), expect.any(String)] });
      expect(choose(store, b, "bad name", true).refused).toBe("bad_name");
    }));
});

describe("what the developer decides", () => {
  it("refuses one name for 30 days, from every sender, and the next one is free", () =>
    inside("refuse", (store) => {
      boards(store);
      names(store, { from: "everyone" });
      const id = newGuest(store);
      event(store, id); // With a score, so that the guest is still there after 30 days.
      for (const name of ["Ann", "Quillon"]) choose(store, id, name);
      const { name_changed } = changedAt(store, id);
      expect(decide(store, id, "refuse", "Quillon")).toEqual({ name: null, stopped: false });
      expect(guestName(store, id)).toMatchObject({ name: null, refused_name: "Quillon", can_change: true });
      for (const again of ["Quillon", "QUILLON", "Quil_lon"]) expect(choose(store, id, again)).toEqual({ refused: "bad_name", why: "word" });
      expect(server(store, id, "Quillon")).toEqual({ refused: "bad_name", why: "word" });
      expect(choose(store, id, "Larkin")).toMatchObject({ result: "set", refused_name: null, can_change: false }); // The free choice is used up, and the wait from before goes on.
      expect(changedAt(store, id)).toEqual({ name_changed, name_free: 0 });
      // Neither a removal, nor another name, nor a second refusal forgets the first.
      decide(store, id, "refuse", "Larkin");
      choose(store, id, "Wrenna");
      choose(store, id, null);
      expect(copyOf(store, id)).toMatchObject({ refused_names: [{ name: "Larkin" }, { name: "Quillon" }] });
      expect(server(store, id, "Quillon").refused).toBe("bad_name");
      expect(choose(store, newGuest(store), "Quillon")).toMatchObject({ result: "set" }); // For this player only.
      wait(30 * DAY);
      while (clean(store, Date.now()));
      expect(store.all("SELECT 1 FROM name_check")).toEqual([]);
      expect(choose(store, id, "Quillon")).toMatchObject({ result: "set" });
    }));

  it("takes a name after a refusal, also as the 21st of the day", () =>
    inside("after twenty", (store) => {
      names(store, { from: "everyone", change_days: 0 });
      const id = newGuest(store);
      for (let i = 0; i < 20; i++) choose(store, id, i % 2 ? "Ann" : "Bob");
      expect(choose(store, id, "Larkin").refused).toBe("name_too_soon");
      decide(store, id, "refuse", "Ann");
      expect(choose(store, id, "Larkin")).toMatchObject({ result: "set" });
    }));

  it("decides on the text that was read, and on no other", () =>
    inside("text", (store) => {
      names(store, { from: "everyone", change_days: 0 });
      const id = newGuest(store);
      choose(store, id, "Quillon"), choose(store, id, "Larkin");
      store.all("UPDATE player SET name_reported = 1 WHERE external_id = ?", id);
      expect(decide(store, id, "keep", "Quillon")).toEqual({ refused: "name_changed" });
      expect(copyOf(store, id)).toMatchObject({ name_reported: "waiting" });
      expect(decide(store, id, "refuse", "Quillon")).toEqual({ name: "Larkin", stopped: false });
      expect(choose(store, id, "Quillon").refused).toBe("bad_name"); // Not even while it was reserved for them.
      expect(guestName(store, id)).toMatchObject({ name: "Larkin", can_change: true });
      expect(decide(store, id, "refuse", "a@b")).toEqual({ refused: "bad_request" });
      expect(decide(store, "nobody", "refuse", "Quillon")).toEqual({ refused: "no_player" });
      // Off means that no name is kept, and a refused one is a name.
      names(store, false);
      expect(store.all("SELECT 1 FROM name_check")).toEqual([]);
      expect(decide(store, id, "refuse", "Quillon")).toEqual({ refused: "names_off" });
    }));

  it("puts a refused name back in place, unless a newer one came or somebody has it", () =>
    inside("allow", (store) => {
      names(store, { from: "everyone" });
      const [a, b, c, d] = [newGuest(store), newGuest(store), newGuest(store), newGuest(store)];
      choose(store, a, "Quillon");
      decide(store, a, "refuse", "Quillon");
      expect(decide(store, a, "allow", "Quillon")).toEqual({ name: "Quillon", stopped: false });
      expect(changedAt(store, a)).toEqual({ name_changed: 0, name_free: 0 });
      expect(decide(store, a, "allow", "Quillon")).toEqual({ refused: "name_changed" }); // Nothing is refused any more.
      choose(store, b, "Larkin");
      decide(store, b, "refuse", "Larkin");
      choose(store, b, "Wrenna");
      expect(decide(store, b, "allow", "Larkin")).toEqual({ name: "Wrenna", stopped: false });
      // Who took a newer name away again did not ask for the old one.
      choose(store, d, "Finchly");
      decide(store, d, "refuse", "Finchly");
      choose(store, d, "Kestrel"), choose(store, d, null);
      expect(decide(store, d, "allow", "Finchly")).toEqual({ name: null, stopped: false });
      names(store, { number: "never" });
      choose(store, c, "Robinia");
      decide(store, c, "refuse", "Robinia");
      choose(store, d, "Robinia"), server(store, "other", "Robinia");
      expect(decide(store, c, "allow", "Robinia")).toEqual({ name: null, stopped: false });
      // After a stop the player may choose at once.
      decide(store, b, "stop");
      expect(choose(store, b, "Sparrow").refused).toBe("name_stopped");
      decide(store, b, "allow");
      expect(choose(store, b, "Sparrow")).toMatchObject({ result: "set" });
    }));

  it("does the same for a team", () =>
    inside("teams", (store) => {
      expect(saveSetup(store, setupSchema.parse({ names: true, teams: {} }), Date.now())).toMatchObject({ saved: true });
      const team = (name: string) => saveTeam(store, "t", name, LOTS, Date.now()) as any;
      team("Red Foxes");
      expect(decideTeamName(store, "t", "keep", Date.now(), "Blue Foxes")).toEqual({ refused: "name_changed" });
      expect(decideTeamName(store, "t", "refuse", Date.now(), "Red Foxes")).toEqual({ name: null, stopped: false });
      expect(readTeam(store, "t")).toMatchObject({ refused_names: [{ name: "Red Foxes", until: new Date(Date.now() + 30 * DAY).toISOString() }] });
      expect(team("Red_Foxes")).toMatchObject({ refused: "bad_name", why: "word" });
      expect(decideTeamName(store, "t", "allow", Date.now(), "Red Foxes")).toEqual({ name: "Red Foxes", stopped: false });
      expect(decideTeamName(store, "none", "refuse", Date.now(), "Red Foxes")).toEqual({ refused: "no_team" });
    }));
});

describe("a name that is kept for one player", () => {
  const keep = (store: Store, id: string, name: string, on = true) => keepName(store, id, name, on, Date.now());
  const kept = (store: Store, id: string) => (copyOf(store, id) as { only_names?: string[] }).only_names;

  it("goes to nobody else, in no spelling, from the game, the server or a team, whatever the settings say", () =>
    inside("kept", (store) => {
      for (const number of ["shared", "always", "never"] as const) {
        expect(saveSetup(store, setupSchema.parse({ names: { from: "everyone", number }, teams: {} }), Date.now())).toMatchObject({ saved: true });
        const [one, two] = [newGuest(store), newGuest(store)];
        const name = { shared: "Quillon", always: "Larkin", never: "Wrenna" }[number];
        choose(store, one, name);
        expect(keep(store, one, name)).toEqual({ on: true });
        expect(kept(store, one)).toEqual([name]);
        for (const text of [name, name.toUpperCase(), `${name[0]}_${name.slice(1)}`]) {
          expect(choose(store, two, text), text).toMatchObject({ refused: "player_name_taken", suggestions: [expect.any(String), expect.any(String), expect.any(String)] });
          expect(server(store, `srv-${number}`, text), text).toMatchObject({ refused: "player_name_taken" });
          expect(saveTeam(store, `t-${number}`, text, LOTS, Date.now()), text).toMatchObject({ refused: "player_name_taken" });
        }
        // The player may write it in another way, and it opens again for everybody.
        expect(choose(store, one, name.toUpperCase())).toMatchObject({ result: "set" });
        expect(keep(store, one, name, false)).toEqual({ on: false });
        expect(kept(store, one)).toBeUndefined();
        if (number !== "never") expect(choose(store, two, name)).toMatchObject({ result: "set" });
      }
      // An event with the name still counts. Only its name is refused.
      names(store, { from: "server", number: "shared" });
      server(store, "own", "Finchley"), keep(store, "own", "Finchley");
      expect(event(store, "other", "Finchley")).toMatchObject({ duplicate: false, name: { result: "refused", reason: "player_name_taken" } });
    }));

  it("stays after a rename, and leaves the name to who has it already", () =>
    inside("renamed", (store) => {
      names(store, { from: "everyone", change_days: 0 });
      const [one, two] = [newGuest(store), newGuest(store)];
      choose(store, one, "Quillon"), choose(store, two, "Quillon");
      expect(keep(store, one, "Quillon")).toEqual({ on: true });
      expect(placesOf(store, one)).toMatchObject({ only_names: ["Quillon"], shares_name: { players: [{ player: two }], more: false } });
      expect(copyOf(store, one)).not.toHaveProperty("shares_name");
      expect(copyOf(store, two)).toMatchObject({ name: "Quillon" });
      expect(keep(store, two, "Quillon")).toEqual({ refused: "player_name_taken" });
      choose(store, one, "Larkin");
      expect(kept(store, one)).toEqual(["Quillon"]);
      choose(store, two, "Wrenna");
      expect(choose(store, two, "Quillon").refused).toBe("player_name_taken"); // Also not back to the last name.
      expect(choose(store, one, "Quillon")).toMatchObject({ result: "set" });
      expect(keep(store, one, "Larkin")).toEqual({ refused: "name_changed" });
      // A refused name is kept for nobody, and it ends with the player or with the names.
      decide(store, one, "refuse", "Quillon");
      expect(kept(store, one)).toBeUndefined();
      choose(store, one, "Finchley"), keep(store, one, "Finchley");
      expect(erase(store, one, Date.now(), LOTS, Date.now())).toMatchObject({ deleted: true });
      expect(choose(store, two, "Finchley")).toMatchObject({ result: "set" });
      keep(store, two, "Finchley");
      names(store, false);
      expect(store.all("SELECT 1 FROM name_check")).toEqual([]);
    }));

  it("goes along in a merge and through a restore, also when the player has no name now", () =>
    inside("moved", (store) => {
      names(store, { from: "everyone" });
      const [one, two] = [newGuest(store), newGuest(store)];
      event(store, "account");
      choose(store, one, "Quillon"), keep(store, one, "Quillon");
      expect(mergePlayers(store, "account", { guest: one, add: false }, randomBytes(8).toString("hex"), LOTS, Date.now())).not.toHaveProperty("refused");
      expect([kept(store, "account"), choose(store, two, "Quillon").refused]).toEqual([["Quillon"], "player_name_taken"]);
      decide(store, "account", "stop");
      const pieces = keepNames(store);
      store.change(Date.now(), () => {
        store.all("DELETE FROM name_check");
        for (const piece of pieces) putNamesBack(store, piece, Date.now());
      });
      expect([kept(store, "account"), choose(store, two, "Quillon").refused]).toEqual([["Quillon"], "player_name_taken"]);
      // The nightly clean-up leaves it, however late it is.
      vi.setSystemTime(Date.now() + 400 * DAY);
      store.change(Date.now(), () => clean(store, Date.now()));
      expect(store.all("SELECT name FROM name_check WHERE state = 'only'")).toEqual(store.all("SELECT 1 FROM player WHERE external_id = 'account'").length ? [{ name: "Quillon" }] : []);
    }));
});

describe("a name when two players become one", () => {
  const merge = (store: Store, id: string, guest: string) => expect(mergePlayers(store, id, { guest, add: false }, randomBytes(8).toString("hex"), LOTS, Date.now())).not.toHaveProperty("refused");
  it("moves in a merge with its wait and what was refused", () =>
    inside("merge", (store) => {
      names(store, { from: "everyone" });
      const [one, two, three] = [newGuest(store), newGuest(store), newGuest(store)];
      event(store, "account"), event(store, "named"), server(store, "named", "Kestrel");
      choose(store, one, "Ann"), decide(store, one, "refuse", "Ann"), choose(store, one, "Quillon");
      const guest = changedAt(store, one);
      merge(store, "account", one);
      expect(copyOf(store, "account")).toMatchObject({ name: "Quillon", refused_names: [{ name: "Ann" }] });
      expect(changedAt(store, "account")).toEqual(guest);
      choose(store, two, "Larkin");
      merge(store, "named", two);
      expect(copyOf(store, "named")).toMatchObject({ name: "Kestrel" });
      choose(store, three, "Wrenna"), decide(store, three, "stop");
      merge(store, "named", three);
      expect(copyOf(store, "named")).toMatchObject({ no_name: true });
      expect(copyOf(store, "named")).not.toHaveProperty("name");
      expect(store.all("SELECT 1 FROM name_check WHERE number NOT IN (SELECT number FROM player)")).toEqual([]);
    }));

  it("never brings a name back that was refused for the account, by a merge or a sign-in", () =>
    inside("refused twice", (store) => {
      names(store, { from: "everyone" });
      const [one, two] = [newGuest(store), newGuest(store)];
      server(store, "account", "Finchley"), decide(store, "account", "refuse", "Finchley");
      choose(store, one, "finchley");
      merge(store, "account", one);
      enter(store, "pl_1"), server(store, "pl_1", "Finchley"), decide(store, "pl_1", "refuse", "Finchley");
      choose(store, two, "Finchley");
      enter(store, "pl_1", two);
      for (const id of ["account", "pl_1"]) {
        expect(copyOf(store, id)).toMatchObject({ refused_names: [{ name: "Finchley" }] });
        expect(copyOf(store, id)).not.toHaveProperty("name");
      }
      expect(store.all("SELECT 1 FROM player WHERE name IS NOT NULL")).toEqual([]);
      wait(30 * DAY);
      const three = newGuest(store);
      choose(store, three, "Finchley");
      merge(store, "account", three);
      expect(copyOf(store, "account")).toMatchObject({ name: "Finchley" });
    }));

  it("goes along at a sign-in, also when the guest stays behind, and a stop and a no to public boards too", () =>
    inside("sign-in", (store) => {
      boards(store);
      names(store, { from: "everyone" });
      const [only, behind, both, stopped, shy, banned] = [newGuest(store), newGuest(store), newGuest(store), newGuest(store), newGuest(store), newGuest(store)];
      choose(store, only, "Ann");
      enter(store, "pl_1", only);
      expect(copyOf(store, "pl_1")).toMatchObject({ name: "Ann" });
      expect(copyOf(store, only)).toBe(null);

      // The account has a score, so the guest stays. The name does not stay with it.
      enter(store, "pl_2"), event(store, "pl_2");
      choose(store, behind, "Quillon"), event(store, behind);
      enter(store, "pl_2", behind);
      expect([copyOf(store, "pl_2"), copyOf(store, behind)]).toMatchObject([{ name: "Quillon" }, { player: behind }]);
      expect(copyOf(store, behind)).not.toHaveProperty("name");
      choose(store, both, "Larkin"), event(store, both);
      enter(store, "pl_2", both);
      expect(copyOf(store, "pl_2")).toMatchObject({ name: "Quillon" });
      expect(copyOf(store, both)).not.toHaveProperty("name");

      choose(store, stopped, "Wrenna"), decide(store, stopped, "stop");
      guestChoice(store, shy, "hidden", true, LOTS, Date.now());
      for (const guest of [stopped, shy]) enter(store, "pl_2", guest);
      expect(copyOf(store, "pl_2")).toMatchObject({ no_name: true, hidden_by_player: true });
      expect(copyOf(store, "pl_2")).not.toHaveProperty("name");

      // Whom the developer hid is not taken in, and hears nothing of it.
      choose(store, banned, "Kestrel"), event(store, banned), hidePlayer(store, banned, "public", LOTS, Date.now());
      enter(store, "pl_3", banned);
      expect(copyOf(store, "pl_3")).not.toHaveProperty("name");
      expect(copyOf(store, banned)).toMatchObject({ name: "Kestrel", hidden: "public" });
    }));
});

describe("copies and deletion", () => {
  it("leave nothing of a name, and no nightly copy has any of it", () =>
    inside("gone", (store) => {
      names(store, { from: "everyone" });
      const id = newGuest(store);
      choose(store, id, "Quillon"), choose(store, id, "Larkin"), decide(store, id, "refuse", "Larkin"), choose(store, id, "Wrenna");
      const copy = copyOf(store, id);
      expect(copy).toMatchObject({ name: "Wrenna", label: "Wrenna", refused_names: [{ name: "Larkin" }], names_today: 1, can_change_name: false });
      const nightly = exportPart(store, null, undefined, true).lines.join();
      expect(nightly).toContain(id);
      expect(nightly).not.toMatch(/quillon|qulllon|larkin|wrenna|"tag"|refused_names|name_chosen/i);
      erase(store, id, Date.now(), LOTS, Date.now());
      const tables = store.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_cf%' ESCAPE '\\' AND name NOT LIKE 'sqlite%'").map(({ name }) => name);
      const everything = JSON.stringify(tables.map((name) => store.all(`SELECT * FROM "${name}"`)));
      expect(everything).not.toMatch(/quillon|qulllon|larkin|wrenna/i);
      expect(everything).not.toContain(id);
    }));

  it("put back who hid, by either mark, and the stricter of the copy and of now stands", async () => {
    const lines = await inside("hid", (store) => {
      boards(store);
      for (const id of ["self", "dev", "both"]) event(store, id);
      for (const id of ["self", "both"]) hidePlayer(store, id, "public", LOTS, Date.now(), null, true);
      for (const id of ["dev", "both"]) hidePlayer(store, id, "everyone", LOTS, Date.now());
      return exportPart(store, null).lines;
    });
    await inside("hid again", (store) => {
      restorePart(store, lines, Date.now()), restorePart(store, lines, Date.now());
      expect(["self", "dev", "both"].map((id) => [copyOf(store, id)!.hidden, copyOf(store, id)!.hidden_by_player])).toEqual([[undefined, true], ["everyone", undefined], ["everyone", true]]);
    });
    // Who hid after the copy stays hidden, and so does one who came only after it.
    const rules = restoreRules();
    const player = { player: "p", handle: "h", first_event_at: new Date(NOW).toISOString(), last_day: null };
    rules.see(JSON.stringify({ ...player, hidden_by_player: true, entries: [] }));
    expect(rules.load(JSON.stringify({ ...player, entries: [] })).map((line) => JSON.parse(line))).toMatchObject([{ player: "p", hidden_by_player: true }]);
  });
});

describe("a player who hides from public boards", () => {
  it("is out of the public lists as one whom the developer hid, and neither can undo the other", () =>
    inside("hide", (store) => {
      boards(store);
      const id = newGuest(store);
      event(store, id, undefined, 9), event(store, "q", undefined, 7);
      const b = boardFor(store, "b")!;
      const open = () => (publicTop(store, b, { periods: [""] }, 10) as any).list.map(({ place }: any) => place);
      const set = (on: boolean) => guestChoice(store, id, "hidden", on, LOTS, Date.now());
      const hide = (from: "nobody" | "public" | "everyone", byPlayer = false) => hidePlayer(store, id, from, LOTS, Date.now(), null, byPlayer);
      expect(open()).toEqual([1, 2]);
      expect(set(true)).toEqual({ on: true });
      expect(open()).toEqual([2]); // Everybody else keeps their place.
      expect(placesOf(store, id)!.entries).toMatchObject([{ place: 1 }]);
      expect((placed(store, b, { periods: [""] }, 10) as any).list.map(({ id }: any) => id)).toEqual([id, "q"]); // A prize is not lost by it.
      // The developer cannot show them, and hears why.
      expect(hide("nobody")).toEqual({ hidden: "public", hidden_by_player: true });
      expect(open()).toEqual([2]);
      expect(hide("public")).toEqual({ hidden: "public", hidden_by_player: true });
      expect((placed(store, b, { periods: [""] }, 10) as any).list.map(({ id }: any) => id)).toEqual(["q"]);
      // The player comes back for themself, and does not hear that they are still out.
      expect(set(false)).toEqual({ on: false });
      expect(guestHides(store, id)).toEqual({ on: false });
      expect(open()).toEqual([2]);
      expect(copyOf(store, id)).toMatchObject({ hidden: "public" });
      // The same through the developer's server.
      expect(hide("public", true)).toEqual({ hidden: "public", hidden_by_player: true });
      expect(hide("nobody")).toEqual({ hidden: "public", hidden_by_player: true });
      expect(hide("everyone")).toEqual({ hidden: "everyone", hidden_by_player: true });
      expect(hide("nobody", true)).toEqual({ hidden: "everyone" });
      expect(hide("nobody")).toEqual({ hidden: "nobody" });
      expect(open()).toEqual([1, 2]);
    }));

  it("always gets in, and needs room only to come back", () =>
    inside("no room", (store) => {
      const id = newGuest(store);
      const none = room(0);
      expect(guestChoice(store, id, "hidden", true, none, Date.now())).toEqual({ on: true });
      const before = written(store);
      expect(guestChoice(store, id, "hidden", true, none, Date.now())).toEqual({ on: true });
      expect(written(store)).toBe(before);
      expect(guestChoice(store, id, "hidden", false, none, Date.now())).toMatchObject({ refused: "over_budget" });
      expect(guestHides(store, id)).toEqual({ on: true });
      expect(guestChoice(store, "open-nobody", "hidden", true, LOTS, Date.now())).toEqual({ refused: "bad_player_secret" });
    }));

  it("moves in a merge, from either side", () =>
    inside("hidden merge", (store) => {
      for (const [guest, id, who] of [["g1", "a1", "g1"], ["g2", "a2", "a2"]] as const) {
        event(store, guest), event(store, id);
        store.all("UPDATE player SET guest = 1 WHERE external_id = ?", guest);
        hidePlayer(store, who, "public", LOTS, Date.now(), null, true);
        expect(mergePlayers(store, id, { guest, add: false }, "k", LOTS, Date.now())).not.toHaveProperty("refused");
        expect(copyOf(store, id)).toMatchObject({ hidden_by_player: true });
        expect(copyOf(store, id)).not.toHaveProperty("hidden");
      }
    }));
});

describe("over the API", () => {
  beforeAll(() => madeStudio("choices"));
  const actor: Actor = { user: "owner of choices", workspace: "choices", role: "owner" };
  const GAMES = { key: "arcade", title: "Arcade", mode: "best", public: true, most: 1000, run_code: true, least_seconds: 5, unchecked: true };
  let apps = 0;
  async function newApp() {
    vi.useRealTimers();
    const app = (await createApp(env.DB, actor, `Game ${++apps}`))!;
    const secret = await secretFor(actor, app);
    const { key } = (await addPublicKey(env.DB, actor, app, { name: "game", origins: [] })) as { key: string };
    const ask = async (method: string, path: string, bearer: string, body?: unknown) => {
      const res = await exports.default.fetch(`https://scoreroost.test/v1${path}`, { method, headers: { ...(bearer && { Authorization: `Bearer ${bearer}` }) }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: res.status, cache: res.headers.get("Cache-Control"), retry: res.headers.get("Retry-After"), body: (await res.json()) as any };
    };
    const send = (method: string, path: string, body?: unknown) => ask(method, path, secret, body);
    const game = (method: string, path: string, bearer: string, body?: unknown) => ask(method, `/public/${key}${path}`, bearer, body);
    expect((await send("POST", "/setup", { names: { from: "everyone" }, boards: [GAMES, { key: "b", title: "B", mode: "best", public: true }] })).status).toBe(200);
    const guest = (await game("POST", "/players", "", {})).body as { player: string; secret: string };
    return { app, key, send, game, guest };
  }

  it("sets, reads and removes a name, says how long to wait, and takes no secret of another app", async () => {
    const [one, two] = [await newApp(), await newApp()];
    const { game, guest } = one;
    const name = (sent: string | null, bearer = guest.secret) => game("PUT", "/player/name", bearer, { name: sent });
    expect(await name("Wrenna")).toMatchObject({ status: 200, cache: "no-store", body: { result: "set", name: "Wrenna", label: "Wrenna", tag: expect.any(Number) } });
    expect(await game("GET", "/player/name", guest.secret)).toMatchObject({ status: 200, cache: "no-store", body: { name: "Wrenna", can_change: true } });
    expect((await name("Larkin")).body.result).toBe("set");
    const soon = await name("Kestrel");
    expect(soon).toMatchObject({ status: 429, body: { error: "name_too_soon", next_change_at: expect.any(String) } });
    expect(Number(soon.retry)).toBeGreaterThan(6 * 86_400);
    for (const path of ["/player/name", "/player/hidden"]) {
      expect((await game("GET", path, two.guest.secret)).body.error).toBe("bad_player_secret");
      expect((await two.game("PUT", path, guest.secret, path.endsWith("name") ? { name: null } : { on: true })).body.error).toBe("bad_player_secret");
    }
    expect((await name(null)).body).toMatchObject({ result: "removed", name: null });
  });

  it("lets a removal and a hiding through where the app is closed or full, and no yes", async () => {
    const { app, send, game, guest } = await newApp();
    expect((await game("PUT", "/player/name", guest.secret, { name: "Wrenna" })).status).toBe(200);
    expect((await send("PUT", "/players/p", { name: "Quillon", occurred_at: new Date(Date.now() - 1000).toISOString() })).status).toBe(200);
    const status = (to: string) => env.DB.prepare("UPDATE app SET status = ? WHERE id = ?").bind(to, app.id).run();
    await status("suspended");
    expect((await game("PUT", "/player/name", guest.secret, { name: "Larkin" })).body.error).toBe("suspended");
    expect((await game("PUT", "/player/name", guest.secret, { name: "Larkin", check: true })).body.error).toBe("suspended");
    expect((await send("PUT", "/players/p", { name: "Larkin" })).body.error).toBe("suspended");
    expect((await send("PUT", "/players/p", { name: null, look: { avatar: 1 }, occurred_at: new Date().toISOString() })).body.error).toBe("suspended");
    expect((await game("PUT", "/player/hidden", guest.secret, { on: true })).body).toEqual({ on: true });
    expect((await game("PUT", "/player/hidden", guest.secret, { on: false })).body.error).toBe("suspended");
    expect((await game("GET", "/player/hidden", guest.secret)).body).toEqual({ on: true });
    expect((await send("PUT", "/players/p/hidden", { from: "public", by_player: true })).body).toEqual({ hidden: "public", hidden_by_player: true });
    expect((await send("PUT", "/players/p/hidden", { from: "nobody", by_player: true })).body.error).toBe("suspended");
    expect((await send("PUT", "/players/p/hidden", { from: "everyone", by_player: true })).status).toBe(400);
    expect((await game("PUT", "/player/name", guest.secret, { name: null })).body).toMatchObject({ result: "removed" });
    expect((await send("PUT", "/players/p", { name: null, occurred_at: new Date().toISOString() })).body).toEqual({ ok: true, name: { result: "removed" } });
    await status("live");

    await limitRows(app.id, 0);
    expect((await game("PUT", "/player/name", guest.secret, { name: "Larkin" })).body.error).toBe("over_budget");
    expect((await game("PUT", "/player/name", guest.secret, { name: null })).body).toMatchObject({ result: "same" });
    await limitRows(app.id, 1e9);
  });

  it("tells nobody but the player what waits or was refused", async () => {
    const { app, send, game, guest } = await newApp();
    await game("PUT", "/player/name", guest.secret, { name: "Quillon" });
    await appObject(env, app).decideName(guest.player, "refuse", LOTS, "Quillon");
    await runInDurableObject(appObject(env, app), ({ store }) => void store.all("INSERT INTO name_check (team, number, state, name_key, name, due, ends) SELECT 0, number, 'waiting', 'larkin', 'Larkin', 1, 9e15 FROM player WHERE external_id = ?", guest.player));
    expect((await game("GET", "/player/name", guest.secret)).body).toMatchObject({ waiting_name: "Larkin", refused_name: "Quillon", name: null });
    const { run } = (await game("POST", "/runs", guest.secret, { board: "arcade" })).body;
    expect(run).toEqual(expect.any(String));
    const { token } = (await game("POST", "/player-tokens", guest.secret, {})).body;
    await send("POST", "/import", { board: "b", entries: [{ player: guest.player, occurred_at: new Date().toISOString(), score: 5 }] });
    for (const [path, bearer] of [["/boards/b/view", token], ["/boards/b/top", ""], ["/progress", token]] as const) {
      const { status, body } = await game("GET", path, bearer);
      expect([path, status]).toEqual([path, 200]);
      expect(JSON.stringify(body)).not.toMatch(/waiting|refused|Quillon|Larkin/);
    }
    for (const bearer of [token, ""]) expect((await game("GET", "/player/name", bearer)).body.error).toBe("bad_player_secret");
    // Taking it away takes the waiting one too. The refusal is older than what the player wants now, so the game shows it no more.
    expect((await game("PUT", "/player/name", guest.secret, { name: null })).body).toMatchObject({ result: "removed", waiting_name: null, refused_name: null });
    expect((await game("PUT", "/player/name", guest.secret, { name: "Quillon" })).body).toMatchObject({ error: "bad_name", why: "word" });
  });
});
