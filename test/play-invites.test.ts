import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clean } from "../worker/app-object/clean";
import { DAY } from "../worker/app-object/day";
import { erase } from "../worker/app-object/erase";
import { endFriends, relate, setSwitches, unrelate } from "../worker/app-object/friends";
import { hidePlayer, restrictPlayer } from "../worker/app-object/hidden";
import { readInbox, tell } from "../worker/app-object/inbox";
import { mergePlayers } from "../worker/app-object/merge";
import { saveEndpoint } from "../worker/app-object/outbox";
import { copyOf } from "../worker/app-object/person";
import { acceptInvite, invite, listInvites, removeInvite } from "../worker/app-object/play-invites";
import { joinNoes, savePart } from "../worker/app-object/parts";
import type { Store } from "../worker/app-object/store";
import { playData } from "../worker/schemas";
import { LOTS, MINUTE, NOW, befriend, handleOf, inGame, inside, numberOf, play, players, refused, rows, save, saved, written } from "./social";
import { room } from "./room";

/* Invites of a friend to play: worker/app-object/play-invites.ts. */

beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
afterEach(() => void vi.useRealTimers());
const later = (ms: number) => void vi.setSystemTime(Date.now() + ms);

const ask = (store: Store, from: string, to: string, data: object | null = null, budget = LOTS) => invite(store, { id: from }, { id: to }, data, budget, store.now()) as any;
const yes = (store: Store, who: string, from: string) => acceptInvite(store, { id: who }, { id: from }, LOTS, store.now()) as any;
const away = (store: Store, who: string, other: string) => removeInvite(store, { id: who }, { id: other }, store.now()) as any;
const list = (store: Store, who: string) => listInvites(store, { id: who }, store.now()) as any;
/** Three friends of ann, with invites on. */
const start = (store: Store, more: object = {}) => {
  saved(store, { friends: "open", invites: {}, ...more });
  players(store, "ann", "bob", "cat", "dan");
  befriend(store, "ann", "bob", "cat", "dan");
};
const text = (key: string, on: string, more = {}) => ({ key, on, title: "News", text: "Have a look.", ...more });
const INBOX = { currencies: [{ key: "xp", title: "XP", levels: { steps: [10] } }], messages: { templates: [text("invite", "invite"), text("level", "level.up")] } };
const lines = (store: Store, id: string) => (readInbox(store, { id }, null, store.now()) as any).messages.length;
const loud = (store: Store) => store.all<{ loud: number | null }>("SELECT loud FROM play_invite WHERE loud = ?", store.now()).length;

describe("invites to play", () => {
  it("are off until the developer turns them on, need friends, and go with them", () =>
    inside("invites off", (store) => {
      players(store, "ann", "bob");
      expect(save(store, { invites: {} })).toEqual(refused("friends_off"));
      expect(save(store, { recent_players: true })).toEqual(refused("friends_off"));
      saved(store, { friends: "codes" });
      befriend(store, "ann", "bob");
      const before = written(store);
      for (const said of [ask(store, "ann", "bob"), yes(store, "bob", "ann"), list(store, "ann")]) expect(said).toMatchObject({ refused: "part_off", part: "invites" });
      expect(rows(store, "play_invite")).toBe(0);
      expect(written(store) - before).toBeLessThan(5); // The refusals of the day, for the desk.
      saved(store, { invites: { minutes: 5 }, recent_players: true });
      expect(ask(store, "ann", "bob")).toEqual({ invited: true, expires_at: new Date(NOW + 5 * MINUTE).toISOString() });
      saved(store, { friends: null });
      expect(list(store, "ann")).toMatchObject({ refused: "part_off" });
      saved(store, { friends: null }); // Again, with nothing left to turn off.
    }));

  it("reach the friend with their data, and the game reads handles and no id", () =>
    inside("invites reach", (store) => {
      start(store);
      const [ann, bob] = [inGame(store, "ann"), inGame(store, "bob")];
      expect(invite(store, ann, { handle: handleOf(store, "bob") }, { room: "K7" }, LOTS, store.now())).toMatchObject({ invited: true });
      const got = listInvites(store, bob, store.now()) as any;
      expect(got).toMatchObject({ to_me: [{ from: { handle: handleOf(store, "ann") }, data: { room: "K7" }, accepted: false }], from_me: [] });
      expect(JSON.stringify(got)).not.toContain('"ann"');
      expect(list(store, "ann")).toMatchObject({ to_me: [], from_me: [{ to: { player: "bob" }, accepted: false }] });
      const said = acceptInvite(store, bob, { handle: handleOf(store, "ann") }, LOTS, store.now()) as any;
      expect(said).toMatchObject({ from: { handle: handleOf(store, "ann") }, data: { room: "K7" } });
      // The answer got lost.
      const before = written(store);
      expect(acceptInvite(store, bob, { handle: handleOf(store, "ann") }, LOTS, store.now())).toEqual(said);
      expect(written(store)).toBe(before);
      expect(list(store, "ann").from_me).toMatchObject([{ accepted: true }]);
      later(10 * MINUTE);
      expect(yes(store, "bob", "ann")).toEqual(refused("no_play_invite"));
      expect(list(store, "ann")).toEqual({ to_me: [], from_me: [] });
    }));

  it("say the same whatever the reason is that somebody cannot be invited", () =>
    inside("invites same", (store) => {
      start(store);
      players(store, "eve", "fay", "gus", "hal", "ivy", "joe");
      befriend(store, "ann", "fay", "gus", "hal", "ivy", "joe");
      relate(store, { id: "fay" }, { id: "ann" }, { as: "block" }, LOTS, NOW);
      relate(store, { id: "ann" }, { id: "gus" }, { as: "block" }, LOTS, NOW);
      expect(setSwitches(store, { id: "hal" }, { takes_invites: false }, LOTS, NOW)).toMatchObject({ takes_invites: false });
      hidePlayer(store, "ivy", "everyone", LOTS, NOW);
      restrictPlayer(store, "joe", true, NOW);
      const said = ["nobody", "eve", "fay", "gus", "hal", "ivy", "joe", "ann"].map((id) => ask(store, "ann", id));
      for (const one of said) expect(one).toEqual({ refused: "cannot_invite" });
      expect(rows(store, "play_invite")).toBe(0);
      expect(ask(store, "joe", "ann")).toEqual(refused("player_restricted"));
    }));

  it("count an hour for each friend, twenty in a day, and never the days before", () =>
    inside("invites count", (store) => {
      start(store);
      expect(ask(store, "ann", "bob")).toMatchObject({ invited: true });
      expect(ask(store, "ann", "bob", { room: 1 })).toMatchObject({ refused: "invited_lately", retry_after: 3600 });
      later(59 * MINUTE);
      expect(ask(store, "ann", "bob")).toMatchObject({ refused: "invited_lately", retry_after: 60 });
      later(2 * MINUTE);
      expect(ask(store, "ann", "bob")).toMatchObject({ invited: true });
      const many = Array.from({ length: 19 }, (_, i) => `m${i}`);
      players(store, ...many);
      befriend(store, "ann", ...many);
      for (const id of many.slice(0, 18)) expect(ask(store, "ann", id)).toMatchObject({ invited: true });
      expect(ask(store, "ann", many[18]!)).toMatchObject({ refused: "too_many_play_invites", retry_after: expect.any(Number) });
      // Twice a day for 11 days.
      for (let day = 1; day <= 11; day++)
        for (const hour of [7, 9]) {
          vi.setSystemTime(Date.parse("2027-01-01T00:00:00Z") + day * DAY + hour * 60 * MINUTE);
          expect(ask(store, "ann", "bob")).toMatchObject({ invited: true });
          expect(loud(store)).toBe(1);
          while (clean(store, store.now()));
        }
    }));

  it("ring once in 15 minutes and not past eight in a day, and tell the sender nothing of it", () =>
    inside("invites ring", (store) => {
      start(store);
      const many = Array.from({ length: 9 }, (_, i) => `m${i}`);
      players(store, ...many);
      befriend(store, "bob", ...many);
      const said = many.slice(0, 3).map((id) => Object.keys(ask(store, id, "bob")));
      expect([said, loud(store)]).toEqual([Array(3).fill(["invited", "expires_at"]), 1]);
      const rang = many.slice(3).map((id) => (later(16 * MINUTE), ask(store, id, "bob"), loud(store)));
      expect(rang).toEqual([1, 1, 1, 1, 1, 0]);
    }));

  it("look like an unanswered one after a decline, and are gone after a withdrawal, a block or the end of the friendship", () =>
    inside("invites declined", (store) => {
      start(store);
      for (const id of ["bob", "cat", "dan"]) ask(store, "ann", id, { room: 1 });
      const before = list(store, "ann");
      later(2 * MINUTE);
      expect([away(store, "bob", "ann"), away(store, "bob", "ann")]).toEqual([{ removed: true }, { removed: false }]);
      expect([list(store, "ann"), list(store, "bob").to_me, yes(store, "bob", "ann")]).toEqual([before, [], refused("no_play_invite")]);
      expect(ask(store, "ann", "bob", { room: 1 })).toEqual({ invited: true, expires_at: new Date(NOW + 10 * MINUTE).toISOString() });
      expect(ask(store, "ann", "bob", { room: 2 })).toEqual(ask(store, "ann", "cat", { room: 2 }));
      // Withdrawn after the yes: it leaves both lists.
      yes(store, "cat", "ann");
      expect(away(store, "ann", "cat")).toEqual({ removed: true });
      expect([list(store, "cat").to_me, list(store, "ann").from_me.map(({ to }: any) => to.player)]).toEqual([[], ["bob", "dan"]]);
      relate(store, { id: "bob" }, { id: "ann" }, { as: "block" }, LOTS, store.now());
      unrelate(store, { id: "ann" }, { id: "dan" }, LOTS, store.now());
      expect(store.all("SELECT state FROM play_invite")).toEqual([{ state: "withdrawn" }]);
    }));

  it("end when a merge brings a block, and when friends were off in between", () =>
    inside("invites unfriended", (store) => {
      start(store);
      players(store, "guest");
      ask(store, "bob", "ann");
      ask(store, "ann", "cat");
      relate(store, { id: "guest" }, { id: "bob" }, { as: "block" }, LOTS, store.now());
      expect(mergePlayers(store, "ann", { guest: "guest", any: true, add: false } as never, "m", LOTS, store.now())).not.toHaveProperty("refused");
      expect([list(store, "ann").to_me, list(store, "bob").from_me, yes(store, "ann", "bob"), rows(store, "play_invite")]).toEqual([[], [], refused("no_play_invite"), 1]);
      expect(list(store, "cat").to_me).toHaveLength(1);
      saved(store, { friends: null });
      while (endFriends(store, store.now()));
      saved(store, { friends: "codes", invites: {} });
      expect([list(store, "cat").to_me, list(store, "ann").from_me, yes(store, "cat", "ann")]).toEqual([[], [], refused("no_play_invite")]);
    }));

  it("take their line out of the inbox when the friendship ends, somebody blocks, or friends go off", () =>
    inside("invites inbox", (store) => {
      store.room = LOTS; // As the last call left it.
      start(store, INBOX);
      for (const id of ["bob", "cat", "dan"]) (ask(store, "ann", id), ask(store, id, "ann"));
      later(MINUTE);
      expect([lines(store, "ann"), lines(store, "bob"), lines(store, "cat"), lines(store, "dan")]).toEqual([3, 1, 1, 1]);
      unrelate(store, { id: "bob" }, { id: "ann" }, LOTS, store.now());
      expect([lines(store, "ann"), lines(store, "bob")]).toEqual([2, 0]);
      relate(store, { id: "cat" }, { id: "ann" }, { as: "block" }, LOTS, store.now());
      expect([lines(store, "ann"), lines(store, "cat"), rows(store, "inbox")]).toEqual([1, 0, 2]);
      // Friends go in pieces. Another message stays.
      tell(store, { player: numberOf(store, "ann"), kind: "level.up", of: "xp", key: "level", data: { level: 2 }, ends: Infinity, loud: false }, store.now());
      store.all("UPDATE meta SET friends = 0, friends_left = 2");
      const left = [];
      do left.push(rows(store, "play_invite")); while (endFriends(store, store.now(), 1));
      expect([left.slice(0, 3), rows(store, "bond"), store.all("SELECT kind FROM inbox")]).toEqual([[2, 1, 0], 0, [{ kind: "level.up" }]]);
    }));

  it("take it out in the save that turns friends off, and show none that is still there without a friendship", () =>
    inside("invites inbox off", (store) => {
      store.room = LOTS; // As the last call left it.
      start(store, INBOX);
      ask(store, "ann", "bob");
      saved(store, { friends: null });
      expect([rows(store, "play_invite"), rows(store, "inbox")]).toEqual([0, 0]);
      saved(store, { friends: "open", invites: {} });
      befriend(store, "ann", "bob");
      ask(store, "ann", "bob");
      expect(lines(store, "bob")).toBe(1);
      store.all("DELETE FROM bond WHERE kind = 'friend'");
      expect([lines(store, "bob"), rows(store, "inbox")]).toEqual([0, 1]);
    }));

  it("tell nobody of one from a player who is hidden, restricted or blocked", () =>
    inside("invites untold", (store) => {
      store.room = LOTS; // As the last call left it.
      start(store, INBOX);
      hidePlayer(store, "ann", "everyone", LOTS, NOW);
      expect(ask(store, "ann", "bob")).toMatchObject({ invited: true });
      expect([rows(store, "inbox"), list(store, "bob").to_me]).toEqual([0, []]);
      hidePlayer(store, "ann", "nobody", LOTS, NOW);
      restrictPlayer(store, "ann", true, NOW);
      expect(ask(store, "ann", "cat")).toEqual(refused("player_restricted"));
      expect(rows(store, "inbox")).toBe(0);
      restrictPlayer(store, "ann", false, NOW);
      // One that is out when the inviter gets restricted or hides is not shown any more.
      ask(store, "ann", "cat");
      expect([lines(store, "cat"), list(store, "cat").to_me.length]).toEqual([1, 1]);
      for (const [stop, go] of [
        [() => restrictPlayer(store, "ann", true, NOW), () => restrictPlayer(store, "ann", false, NOW)],
        [() => hidePlayer(store, "ann", "everyone", LOTS, NOW), () => hidePlayer(store, "ann", "nobody", LOTS, NOW)],
      ] as const) {
        stop();
        expect([lines(store, "cat"), list(store, "cat").to_me, yes(store, "cat", "ann")]).toEqual([0, [], refused("no_play_invite")]);
        go();
        expect(lines(store, "cat")).toBe(1);
      }
      relate(store, { id: "dan" }, { id: "ann" }, { as: "block" }, LOTS, store.now());
      expect(ask(store, "ann", "dan")).toEqual(refused("cannot_invite"));
      expect(rows(store, "inbox")).toBe(1);
    }));

  it("tell nobody of one from a player who is hidden from everyone", () =>
    inside("invites hidden", (store) => {
      start(store);
      befriend(store, "cat", "bob");
      saveEndpoint(store, { url: "https://game.example/hook", events: ["invite.sent"], off: false });
      const told = () => store.all<{ n: number }>("SELECT count(*) AS n FROM outbox WHERE kind = 'invite.sent'")[0]!.n;
      ask(store, "cat", "bob");
      const before = told();
      hidePlayer(store, "ann", "everyone", LOTS, NOW);
      expect(ask(store, "ann", "bob")).toMatchObject({ invited: true });
      expect([before, told(), list(store, "bob").to_me.length]).toEqual([1, 1, 1]);
    }));

  it("go both ways at once, and one for whom somebody says no to invites stays unseen", () =>
    inside("invites both", (store) => {
      start(store);
      expect([ask(store, "ann", "bob"), ask(store, "bob", "ann")]).toEqual(Array(2).fill(expect.objectContaining({ invited: true })));
      expect([list(store, "ann").to_me.length, list(store, "ann").from_me.length]).toEqual([1, 1]);
      setSwitches(store, { id: "bob" }, { takes_invites: false }, LOTS, store.now());
      expect([list(store, "bob").to_me, list(store, "ann").from_me.length]).toEqual([[], 1]); // What ann sees doesn't change.
      expect(yes(store, "bob", "ann")).toEqual(refused("no_play_invite"));
      expect(copyOf(store, "ann")).toMatchObject({ play_invites: { to_me: [{ handle: handleOf(store, "bob") }], from_me: [] } });
    }));

  it("leave the inbox with a no, also with one that comes from a merge", () =>
    inside("invites no", (store) => {
      store.room = LOTS; // As the last call left it.
      start(store, INBOX);
      befriend(store, "cat", "bob");
      for (const from of ["ann", "cat"]) (expect(ask(store, from, "bob")).toMatchObject({ invited: true }), later(1));
      expect(lines(store, "bob")).toBe(2);
      setSwitches(store, { id: "bob" }, { takes_invites: false }, LOTS, store.now());
      expect([lines(store, "bob"), rows(store, "inbox")]).toEqual([0, 0]);
      ask(store, "ann", "dan");
      later(1);
      expect(lines(store, "dan")).toBe(1);
      store.change(store.now(), () => joinNoes(store, numberOf(store, "bob"), numberOf(store, "dan")));
      expect(rows(store, "inbox")).toBe(0);
    }));

  it("take small data only", () => {
    expect(playData.safeParse({ room: "K7", level: 3 }).success).toBe(true);
    for (const wrong of [{ word: "come and play" }, Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`k${i}`, 1])), { a: "x".repeat(513) }, { mail: "ann@example.test" }, { a: { b: 1 } }]) expect(playData.safeParse(wrong).success, JSON.stringify(wrong).slice(0, 40)).toBe(false);
  });

  it("leave with a player, not with a merge, and after a day", () =>
    inside("invites leave", (store) => {
      start(store);
      ask(store, "ann", "bob");
      ask(store, "cat", "ann");
      erase(store, "bob", store.now(), LOTS, store.now());
      expect(rows(store, "play_invite")).toBe(1);
      mergePlayers(store, "dan", { guest: "cat", any: true, add: false } as never, "m", LOTS, store.now());
      expect(rows(store, "play_invite")).toBe(0);
      ask(store, "ann", "dan");
      later(DAY + MINUTE);
      while (clean(store, store.now()));
      expect(rows(store, "play_invite")).toBe(0);
    }));

  it("have a share of the day, and a flood of them stops no score, block or decline", () =>
    inside("invites flood", (store) => {
      start(store);
      ask(store, "ann", "bob");
      const small = room(100); // 3,000 rows for the day.
      store.all("UPDATE usage_day SET invites = 1e6");
      expect(ask(store, "ann", "cat", null, small)).toMatchObject({ refused: "share_used", part: "invites" });
      expect(relate(store, { id: "cat" }, { id: "ann" }, { as: "block" }, small, store.now())).toEqual({ is: "block" });
      expect(away(store, "bob", "ann")).toEqual({ removed: true });
      play(store, "ann");
    }));

  it("go by the clock of a test app, and the save says when nothing makes them ring", () =>
    inside("invites clock", (store) => {
      start(store);
      ask(store, "ann", "bob");
      store.offset = 11 * MINUTE;
      expect(list(store, "bob").to_me).toEqual([]);
      store.change(store.now(), () => savePart(store, "messages", {} as never));
      const said = saved(store, { invites: { minutes: 3 } });
      expect(JSON.stringify(said)).toContain("no message template has");
    }));
});
