import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { build } from "../scripts/site";
import { BRING_A_FRIEND, FRIENDS_SETUP } from "../site/social";
import { FEATURES, lineOf } from "../worker/consent";
import { guide } from "../worker/guide";
import { APP } from "../worker/reference";
import { liveApp, madeStudio, worker } from "./agent";

/* The page about invites, links, groups and cards. Every sample on it runs here as it stands, with the real Worker behind it. All names are made up. */

const GAME = "https://game.example";
const page = build()["docs/social.md"]!;
/** The samples with this caption, in the order of the page. */
const code = (caption: string) => page.split(`${caption}:\n\n`).slice(1).map((text) => text.replace(/^```\w+\n/, "").split("\n```")[0]!);
const ours = (url: string) => url.replace(APP, env.AUTH_ORIGIN);
type Calls = Record<string, (...args: any[]) => Promise<any>>;

/** An app with what the page tells a terminal or a body to send. */
async function app(name: string, body: object) {
  await madeStudio(`docs-${name}`);
  const made = await liveApp({ user: `owner of docs-${name}`, workspace: `docs-${name}`, role: "owner" }, { name, origins: [GAME] });
  const post = async (path: string, sent: object) => (await worker(`${env.AUTH_ORIGIN}/v1${path}`, { method: "POST", headers: { Authorization: `Bearer ${made.secret}`, "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify(sent) })).json<any>();
  expect(await post("/setup", body)).toMatchObject({ saved: true });
  const fetch = (url: string, init: RequestInit) => worker(ours(url), init);
  /** The lines of a server, for one of its users. */
  const server = (lines: string, names: string, id?: string) => new Function("fetch", "process", "user", `${lines}\nreturn { ${names} };`)(fetch, { env: { SCOREROOST_KEY: made.secret } }, { id }) as Calls;
  const plays = (player: string, score = 1) => post("/events", { player, occurred_at: new Date().toISOString(), scores: [{ board: "best", score }] });
  return { ...made, post, server, plays };
}

const SETUP = JSON.parse(code("In the body of POST /v1/setup")[0]!);
const CARDS = JSON.parse(code("In the body of POST /v1/setup")[1]!);
const BOARDS = { boards: [{ key: "best", title: "Best", mode: "best", public: true }] };
const servers = code("Your server, in JavaScript");
const games = code("Your game");

it("has its samples, and the page of each feature leads to a heading that is there", () => {
  expect([servers.length, games.length]).toEqual([4, 4]);
  const html = build()["docs/social.html"]!;
  const here = FEATURES.map((name) => lineOf(name).docs).filter((docs) => docs.startsWith("/docs/social"));
  expect(here).toHaveLength(7);
  for (const docs of here) expect(html).toContain(`id="${docs.split("#")[1]}"`);
});

it("runs the whole example, from the Share button to the achievement", async () => {
  const sent = /^curl (\S+)[\s\S]*-d '([\s\S]*)'$/.exec(code("Your terminal")[0]!)!;
  expect([sent[1], JSON.parse(sent[2]!)]).toEqual([`${APP}/v1/setup`, FRIENDS_SETUP]);
  expect(code("Your server, friends.js")).toEqual([BRING_A_FRIEND]);
  const game = await app("whole", FRIENDS_SETUP);
  const { share, join, levelDone, myLinks, endLink } = game.server(BRING_A_FRIEND, "share, join, levelDone, myLinks, endLink");
  const [ann, bob, cid] = [{ id: "ann" }, { id: "bob" }, { id: "cid" }];
  await game.plays("ann");
  const { code: made, url } = await share!(ann, "lobby-7");
  expect((await worker(url)).status).toBe(200);
  expect(await join!(bob, "AAAAAAAA")).toEqual({ message: "This code doesn't work. Ask your friend for a new one." });
  expect(await join!(bob, made)).toMatchObject({ data: { room: "lobby-7" }, from: { player: "ann" }, referral: true });
  const goal = async () => (await (await worker(`${env.AUTH_ORIGIN}/v1/players/ann/progress`, { headers: { Authorization: `Bearer ${game.secret}` } })).json<any>()).goals[0].level;
  expect(await goal()).toBe(0);
  await levelDone!(bob, 1);
  expect([await goal(), (await myLinks!(ann)).referred]).toEqual([1, 1]);
  await endLink!(ann, made);
  expect((await join!(cid, made)).message).toMatch(/doesn't work/);
});

it("runs the samples of a server", async () => {
  const game = await app("server", { ...BOARDS, ...SETUP, player_cards: { goals: [], numbers: ["board.best"] } });
  for (const [i, id] of ["ann", "bob"].entries()) await game.plays(id, 10 + i);
  const { code: friend } = await game.post("/players/ann/friend-code", {});
  await game.post("/players/bob/friends", { code: friend });
  const invites = (id: string) => game.server(servers[0]!, "invite, invites, accept, declineOrTakeBack, allowInvites", id);
  const [ann, bob] = [invites("ann"), invites("bob")];
  expect(await ann.invite!("bob", "R1")).toMatchObject({ invited: true });
  expect((await bob.invites!()).to_me).toMatchObject([{ from: { player: "ann" }, data: { room: "R1" } }]);
  expect(await bob.accept!("ann")).toMatchObject({ data: { room: "R1" } });
  expect([await ann.declineOrTakeBack!("bob"), await bob.allowInvites!(false)]).toMatchObject([{ removed: true }, { takes_invites: false }]);

  const links = (id: string) => game.server(servers[1]!, "makeLink, links, useCode, endLink", id);
  const { code: made } = await links("ann").makeLink!("R2");
  expect(await links("bob").useCode!(made)).toMatchObject({ data: { room: "R2" } });
  expect((await links("ann").links!()).links).toHaveLength(1);
  expect(await links("ann").endLink!(made)).toEqual({ removed: true });

  const groups = (id: string) => game.server(servers[2]!, "choose, leaveAll, mine, cityBoard", id);
  for (const id of ["ann", "bob"]) expect(await groups(id).choose!("lisbon")).toMatchObject({ groups: { city: "lisbon" } });
  expect((await groups("ann").cityBoard!("best")).list.map(({ player }: any) => player)).toEqual(["bob", "ann"]);
  expect([await groups("ann").leaveAll!(), await groups("ann").mine!()]).toMatchObject([{ on: false }, { on: false, groups: {} }]);

  const cards = game.server(servers[3]!, "cards, playedTogether");
  expect((await cards.cards!(["ann", "bob"])).cards).toMatchObject([{ player: "ann", numbers: { "board.best": 10 } }, { player: "bob" }]);
  expect(await cards.playedTogether!(["ann", "bob"])).toEqual({ noted: 2 });
});

it("runs the samples of a game without a server", async () => {
  const xp = { currencies: [{ key: "xp", title: "XP", levels: { first: 10 } }], goals: [{ key: "first-win", title: "First win", steps: [{ on: "win", count: 1 }] }], streaks: [{ key: "daily", title: "Daily", on: "win" }] };
  const boards = JSON.parse(/```json\n(.*)\n```/.exec(guide("no_server", APP))![1]!).boards as { key: string }[];
  const own = { ...boards[0], key: "high-score", title: "High score", public: true };
  const game = await app("game", { boards: [...boards, own], ...xp, ...SETUP, ...CARDS });
  const base = [...guide("no_server", APP).matchAll(/```js\n([\s\S]*?)```/g)][1]![1]!;
  const player = async () => {
    let disk: unknown;
    const send = (url: string, init: RequestInit = {}) => worker(ours(url).replace("PUBLIC_KEY", game.key), { ...init, headers: { Origin: GAME, ...(init.headers as object) } });
    // Each part of the page has its own names, so they stand apart as they would in files of their own.
    const parts = [["invite, invites, accept, declineOrTakeBack, allowInvites", games[0]], ["makeLink, links, useCode, endLink, share", games[1]], ["choose, leaveAll, mine, cityBoard", games[2]], ["card, recent, showMeInRecent", games[3]]];
    const shared: string[] = [];
    const all = await new Function("load", "save", "fetch", "navigator", `return (async () => {\n${base}\nreturn { join, ${parts.map(([names, lines], i) => `p${i}: (() => {\n${lines}\nreturn { ${names} };\n})()`).join(", ")} };\n})();`)(
      async () => disk, async (value: unknown) => void (disk = structuredClone(value)), send, { clipboard: { writeText: async (text: string) => void shared.push(text) } },
    );
    await all.join();
    return { shared, me: () => disk as { player: string; secret: string }, invites: all.p0 as Calls, links: all.p1 as Calls, groups: all.p2 as Calls, cards: all.p3 as Calls };
  };
  const [one, two] = [await player(), await player()];
  const link = await one.links.makeLink!("R3");
  await one.links.share!(link);
  expect(one.shared).toEqual([link.url]);
  expect(await two.links.useCode!(link.code)).toMatchObject({ data: { room: "R3" }, referral: true });
  expect(await two.links.useCode!("AAAAAAAA")).toMatchObject({ error: "wrong_invite_code" });
  expect((await one.links.links!()).links).toMatchObject([{ taken: 1 }]);
  expect(await one.links.endLink!(link.code)).toEqual({ removed: true });

  const { code: friend } = await game.post(`/players/${one.me().player}/friend-code`, {});
  await game.post(`/players/${two.me().player}/friends`, { code: friend });
  const { people } = await (await worker(`${env.AUTH_ORIGIN}/v1/public/${game.key}/friends?list=friends`, { headers: { Origin: GAME, Authorization: `Bearer ${one.me().secret}` } })).json<any>();
  expect(await one.invites.invite!(people[0], "R4")).toMatchObject({ invited: true });
  const [got] = (await two.invites.invites!()).to_me;
  expect(await two.invites.accept!(got.from)).toMatchObject({ data: { room: "R4" } });
  expect(await one.invites.declineOrTakeBack!(people[0])).toEqual({ removed: true });
  expect(await two.invites.allowInvites!(false)).toMatchObject({ takes_invites: false });

  expect(await one.groups.choose!("porto")).toMatchObject({ groups: { city: "porto" } });
  expect(await one.groups.cityBoard!()).toMatchObject({ error: "sign_in_first" }); // A guest of the game, as the guide says.
  expect(page).toContain("A guest that your game made has to sign in before they can read a group");
  expect([await one.groups.mine!(), await one.groups.leaveAll!()]).toMatchObject([{ groups: { city: "porto" } }, { on: false }]);

  await game.post("/played-together", { players: [one.me().player, two.me().player] });
  expect((await one.cards.recent!()).people).toMatchObject([{ handle: people[0].handle, friend: true }]);
  expect(await one.cards.card!(people[0])).toMatchObject({ handle: people[0].handle });
  expect(await one.cards.showMeInRecent!(false)).toMatchObject({ in_recent: false });
});
