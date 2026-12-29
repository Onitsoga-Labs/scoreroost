import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clean } from "../worker/app-object/clean";
import { DAY, openBy } from "../worker/app-object/day";
import { erase } from "../worker/app-object/erase";
import { relate } from "../worker/app-object/friends";
import { hidePlayer, restrictPlayer } from "../worker/app-object/hidden";
import { confirmByServer, linkPage, linksLife, listLinks, makeLink, removeLink, useLink } from "../worker/app-object/links";
import { PART_SHARES } from "../worker/app-object/made";
import { mergePlayers } from "../worker/app-object/merge";
import { copyOf } from "../worker/app-object/person";
import type { Store } from "../worker/app-object/store";
import { setup } from "../worker/schemas";
import { room } from "./room";
import { LOTS, NOW, handleOf, inGame, inside, play, players, refused, rows, saved, written } from "./social";

/* Invite links and who came by one: worker/app-object/links.ts. */

beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
afterEach(() => void vi.useRealTimers());
const later = (ms: number) => void vi.setSystemTime(Date.now() + ms);

const link = (store: Store, id: string, data: object | null = null) => makeLink(store, { id }, data, "the-app", LOTS, store.now()) as any;
const codeOf = (store: Store, id: string, data: object | null = null) => link(store, id, data).code as string;
const use = (store: Store, id: string, code: string) => useLink(store, { id }, code, LOTS, store.now()) as any;
const list = (store: Store, id: string) => listLinks(store, { id }, "the-app", store.now()) as any;
const confirm = (store: Store, id: string) => confirmByServer(store, id, LOTS, store.now()) as any;
const does = (store: Store, id: string, name: string, more: object = {}) => play(store, id, { actions: [{ name, amount: 1 }], ...more });
const SETUP = {
  invite_links: { open: "mygame://join/{code}", referral: { on: "finished", counts_as: "referred", most: 2 } },
  currencies: [{ key: "coins", title: "Coins", earn: [{ on: "referred", each: 50 }] }],
  goals: [{ key: "friends", title: "Friends", steps: [{ on: "referred", count: 1 }] }],
};
const coins = (store: Store, id: string) => (copyOf(store, id) as any).balances?.coins ?? store.all<{ amount: number }>("SELECT amount FROM balance JOIN player ON number = player WHERE external_id = ?", id)[0]?.amount ?? 0;

describe("invite links", () => {
  it("still count new players and can be made, however often one player sends a code", () =>
    inside("links repeated", (store) => {
      saved(store, SETUP);
      players(store, "ann", "old", "eve");
      later(3 * DAY); // They are not new any more.
      players(store, "new");
      const code = codeOf(store, "ann", { room: 1 });
      const [eve, fresh, old] = [inGame(store, "eve"), inGame(store, "new"), inGame(store, "old")];
      const small = room(1000);
      const most = openBy((small.strangers * PART_SHARES.invites.player) / 100, store.now());
      const send = (who: typeof eve) => useLink(store, who, code, small, store.now()) as any;
      const taken = () => list(store, "ann").links[0].taken;
      const used = () => [taken(), store.today(store.now()).open_invites, store.today(store.now()).rows_written];
      expect(send(eve)).toMatchObject({ data: { room: 1 }, referral: false });
      expect(taken()).toBe(1);
      store.change(store.now(), () => store.all("UPDATE usage_day SET open_invites = ?", Math.ceil(most / 2)));
      const before = used();
      for (let i = 0; i < 2; i++) expect(send(eve)).toMatchObject({ data: { room: 1 }, referral: false });
      expect(used()).toEqual(before);
      expect(makeLink(store, old, null, "the-app", small, store.now())).toHaveProperty("code");
      expect(send(fresh)).toMatchObject({ data: { room: 1 }, referral: true });
      expect(taken()).toBe(2);
    }));

  it("are off until the developer turns them on, and then a score writes the same rows", async () => {
    const cost = (name: string, sent: object) =>
      inside(name, (store) => {
        saved(store, { boards: [{ key: "b", title: "B", mode: "best" }], ...sent });
        players(store, "ann");
        const before = written(store);
        play(store, "ann", { scores: [{ board: "b", score: 4 }] });
        return written(store) - before;
      });
    const groups = ["city", "school", "club"].map((key) => ({ key, title: key }));
    const plain = await cost("links plain", {});
    expect(await cost("links on", { ...SETUP, groups, friends: "open", recent_players: true, invites: {} })).toBe(plain);
    await inside("links off", (store) => {
      players(store, "ann");
      expect([link(store, "ann"), use(store, "ann", "ABCDEFGH")]).toEqual(Array(2).fill({ refused: "part_off", part: "invite_links" }));
      expect([linkPage(store, "ABCDEFGH", NOW), list(store, "ann"), rows(store, "invite_link")]).toEqual([null, { links: [], referred: 0 }, 0]);
    });
  });

  it("have three open at a time and ten in a day, and one that is taken back opens nothing", () =>
    inside("links count", (store) => {
      saved(store, SETUP);
      players(store, "ann", "bob");
      const made = [link(store, "ann", { room: 1 }), link(store, "ann"), link(store, "ann")];
      expect(made[0]).toEqual({ code: expect.stringMatching(/^[A-Z2-9]{8}$/), url: expect.stringMatching(new RegExp(`^https?://[^/]+/i/the-app/${made[0].code}$`)), expires_at: new Date(NOW + 14 * DAY).toISOString() });
      expect(link(store, "ann")).toEqual(refused("too_many_invite_links"));
      expect(removeLink(store, { id: "bob" }, made[0].code, NOW)).toEqual({ removed: false }); // Not theirs.
      expect(use(store, "bob", made[0].code)).toMatchObject({ data: { room: 1 } });
      for (let i = 0; i < 7; i++) {
        const { code } = list(store, "ann").links[0];
        expect(removeLink(store, { id: "ann" }, code, store.now())).toEqual({ removed: true });
        expect([linkPage(store, code, store.now()), use(store, "bob", code)]).toEqual([null, refused("wrong_invite_code")]);
        expect(link(store, "ann")).toHaveProperty("code");
      }
      removeLink(store, { id: "ann" }, list(store, "ann").links[0].code, store.now());
      expect(link(store, "ann")).toEqual(refused("too_many_invite_links"));
      later(DAY + 1);
      expect(link(store, "ann")).toHaveProperty("code");
      later(15 * DAY);
      expect(list(store, "ann").links).toEqual([]);
      while (clean(store, store.now()));
      expect(rows(store, "invite_link")).toBe(0);
    }));

  it("say one thing for every code that opens nothing, and give one's own code its data", () =>
    inside("links wrong", (store) => {
      saved(store, { ...SETUP, friends: "codes" });
      players(store, "ann", "bob", "cat", "dan");
      const [a, c, d] = [codeOf(store, "ann", { room: 7 }), codeOf(store, "cat"), codeOf(store, "dan")];
      expect(use(store, "ann", a)).toEqual({ data: { room: 7 }, from: null, referral: false });
      relate(store, { id: "ann" }, { id: "bob" }, { as: "block" }, LOTS, NOW);
      hidePlayer(store, "cat", "everyone", LOTS, NOW);
      restrictPlayer(store, "dan", true, NOW);
      expect([a, c, d, "ABCDEFGH"].map((code) => use(store, "bob", code))).toEqual(Array(4).fill({ refused: "wrong_invite_code" }));
      expect([c, d].map((code) => linkPage(store, code, NOW))).toEqual([null, null]);
      expect([link(store, "dan"), use(store, "dan", a)]).toEqual(Array(2).fill(refused("player_restricted")));
      expect(linkPage(store, a, NOW)).toEqual({ open: `mygame://join/${a}`, web: null });
      // Somebody who hides from public lists shares a link that works, without a name.
      hidePlayer(store, "ann", "public", LOTS, NOW);
      players(store, "eve");
      expect(use(store, "eve", a)).toMatchObject({ data: { room: 7 }, from: null });
    }));

  it("take only addresses that open the game or a website", () => {
    const sent = (invite_links: object) => setup.safeParse({ invite_links }).success;
    for (const open of ["https://play.example.com/?i={code}", "mygame://join/{code}"]) expect(sent({ open }), open).toBe(true);
    for (const open of ["http://a.example/{code}", "javascript://x/{code}", "data://x/{code}", "file://x/{code}", "intent://x/{code}", "about://x/{code}", "tel://{code}", "sms://{code}", "mailto://{code}", "ms-settings://{code}", "search-ms://{code}", "vbscript://{code}", "https://{code}.example.com/", "mygame://join", "mygame://{code}/{code}", 'mygame://"{code}']) expect(sent({ open }), open).toBe(false);
    expect(sent({ web: "mygame://join/{code}" })).toBe(false);
  });
});

describe("who came by a link", () => {
  it("counts once for the inviter when the server says that they are real, and gives no active day", () =>
    inside("referral counts", (store) => {
      saved(store, SETUP);
      players(store, "ann");
      later(2 * DAY);
      const seen = store.all<{ last_day: string }>("SELECT last_day FROM player")[0]!.last_day;
      const code = codeOf(store, "ann");
      players(store, "bob");
      expect(use(store, "bob", code)).toMatchObject({ from: { player: "ann" }, referral: true });
      expect([use(store, "bob", code).referral, list(store, "ann").links[0].taken]).toEqual([true, 1]); // Sent twice.
      const event = { key: "finish", actions: [{ name: "finished", amount: 1 }] };
      play(store, "bob", event);
      play(store, "bob", event);
      does(store, "bob", "finished");
      expect([list(store, "ann").referred, coins(store, "ann")]).toEqual([1, 50]);
      expect(store.all("SELECT 1 FROM progress JOIN player ON number = player WHERE external_id = 'ann'")).toHaveLength(1);
      expect(store.all("SELECT last_day FROM player WHERE external_id = 'ann'")).toEqual([{ last_day: seen }]);
      expect(confirm(store, "bob")).toEqual({ confirmed: true });
      expect(list(store, "ann").referred).toBe(1);
      expect(copyOf(store, "bob")).toMatchObject({ came_by_link: { confirmed_at: expect.any(String) } });
      expect(JSON.stringify(copyOf(store, "bob"))).not.toContain(handleOf(store, "ann"));
      expect(copyOf(store, "ann")).toMatchObject({ referred: 1, invite_links: [{ code }] });
    }));

  it("is new for 24 hours, counts for the first inviter, and up to the most", () =>
    inside("referral new", (store) => {
      saved(store, SETUP);
      players(store, "ann", "zed", "old");
      later(DAY + 1);
      const [a, z] = [codeOf(store, "ann"), codeOf(store, "zed")];
      players(store, "n1", "n2", "n3", "n4");
      expect(use(store, "old", a)).toMatchObject({ referral: false });
      expect([use(store, "n1", a).referral, use(store, "n1", z).referral]).toEqual([true, false]);
      expect([use(store, "n2", a).referral, use(store, "n3", a).referral]).toEqual([true, true]);
      for (const id of ["n1", "n2"]) expect(confirm(store, id)).toEqual({ confirmed: true });
      expect(confirm(store, "n3")).toEqual({ confirmed: false }); // Two is the most.
      expect(use(store, "n4", a)).toMatchObject({ data: null, referral: false });
      expect([confirm(store, "old"), confirm(store, "nobody")]).toEqual([refused("no_referral"), refused("no_player")]);
      expect([list(store, "ann").referred, list(store, "zed").referred, coins(store, "ann")]).toEqual([2, 0, 100]);
      saved(store, { invite_links: { referral: { on: null, counts_as: "referred", most: 3 } } });
      does(store, "n3", "finished"); // Now only the call confirms.
      expect(list(store, "ann").referred).toBe(2);
      expect(confirm(store, "n3")).toEqual({ confirmed: true });
    }));

  it("is not confirmed by what a game sends, and makes no loop", () =>
    inside("referral game", (store) => {
      saved(store, { ...SETUP, goals: [{ key: "open", title: "Open", steps: [{ on: "finished", count: 1 }], unchecked: true }], invite_links: { referral: { on: "finished", counts_as: "finished", most: 9 } } });
      players(store, "ann");
      const a = codeOf(store, "ann");
      players(store, "bob");
      use(store, "bob", a);
      const b = codeOf(store, "bob");
      players(store, "cat");
      use(store, "cat", b);
      const guest = inGame(store, "bob");
      expect(useLink(store, guest, a, LOTS, NOW)).toMatchObject({ referral: true, from: { handle: handleOf(store, "ann") } });
      does(store, "cat", "finished"); // Counts `finished` for bob, and that confirms nobody.
      expect([list(store, "bob").referred, list(store, "ann").referred]).toEqual([1, 0]);
    }));

  it("moves with a guest into a new account only, and goes with the inviter", () =>
    inside("referral moves", (store) => {
      saved(store, SETUP);
      players(store, "ann", "old");
      const code = codeOf(store, "ann");
      later(DAY + 1);
      players(store, "g1", "g2", "g3");
      for (const id of ["g1", "g2", "g3"]) expect(use(store, id, code).referral).toBe(true);
      const merge = (id: string, guest: string) => expect(mergePlayers(store, id, { guest, any: true, add: false } as never, `m ${guest}`, LOTS, store.now())).not.toHaveProperty("refused");
      merge("fresh", "g1");
      merge("old", "g2");
      expect([confirm(store, "fresh"), confirm(store, "old")]).toEqual([{ confirmed: true }, refused("no_referral")]);
      const own = codeOf(store, "ann");
      merge("old", "ann");
      expect(list(store, "old")).toMatchObject({ referred: 1, links: [{ code: own }, { code }] });
      erase(store, "old", store.now(), LOTS, store.now());
      expect([rows(store, "invite_link"), rows(store, "referral"), confirm(store, "g3")]).toEqual([0, 0, refused("no_referral")]);
    }));

  it("waits 30 days", () =>
    inside("referral waits", (store) => {
      saved(store, SETUP);
      players(store, "ann", "bob");
      use(store, "bob", codeOf(store, "ann"));
      later(30 * DAY + 1);
      expect(confirm(store, "bob")).toEqual(refused("no_referral"));
      while (clean(store, store.now()));
      expect(rows(store, "referral")).toBe(0);
    }));

  it("comes back from a copy so that a reward that was undone can come again", () =>
    inside("referral restore", (store) => {
      saved(store, SETUP);
      players(store, "ann", "bob");
      use(store, "bob", codeOf(store, "ann", { room: 1 }));
      const lines: object[] = [];
      for (let after: string | null = null; ; ) {
        const { lines: some, next } = linksLife.appLines!(store, after, false) as { lines: object[]; next: string | null };
        lines.push(...some);
        if (!(after = next)) break;
      }
      expect(lines).toEqual([{ social_of: "ann", links: [expect.objectContaining({ data: { room: 1 }, taken: 1 })] }, { came_by: "ann", player: "bob", confirmed_at: null, expires_at: expect.any(String) }]);
      for (const line of lines) expect(linksLife.shapes!.some((shape) => shape.safeParse(line).success)).toBe(true);
      confirm(store, "bob");
      store.change(NOW, () => {
        for (const table of ["invite_link", "referral"]) store.all(`DELETE FROM ${table}`);
        store.all("UPDATE player SET referred = 0");
        for (const line of [...lines, { referred: 1, player: "ann" }, { social_of: "gone", links: [] }]) expect(linksLife.restore!(store, line, NOW)).toBe(true);
      });
      expect(list(store, "ann")).toMatchObject({ referred: 1, links: [{ taken: 1 }] });
      expect(confirm(store, "bob")).toEqual({ confirmed: true });
      expect(list(store, "ann").referred).toBe(2);
    }));

  it("is named in what the save says", () =>
    inside("referral reads", (store) => {
      const reads = JSON.stringify(saved(store, { invite_links: { referral: { on: null, counts_as: "nothing" } } }));
      expect(reads).toContain("Nothing counts `nothing` yet");
      expect(reads).toContain("no button that opens the game");
    }));
});
