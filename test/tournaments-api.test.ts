import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appObject } from "../worker/app-object";
import { type Actor, type App, createTestApp } from "../worker/apps";
import { FEATURES, lineOf } from "../worker/consent";
import { CANNOT, guide } from "../worker/guide";
import { addPublicKey, sealGuest } from "../worker/public-keys";
import { REASONS } from "../worker/reasons";
import { setup } from "../worker/schemas";
import { Agent, Person, SITE, api, countingLimit, liveApp, madeStudio, secretFor, studioOf, worker } from "./agent";
import EXAMPLE from "./tournaments-setup.json";

/* The calls of tournaments, through the whole Worker: a whole example app in one setup file, from the sign-up to the prizes. All names and ids are made up. */

const GAME = "https://game.example";
let left: { url: string; body: any }[] = [];
beforeEach(() => {
  left = [];
  // Nothing leaves the test.
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => (left.push({ url: String(url), body: JSON.parse(String(init?.body ?? "null")) }), new Response(null, { status: 204 })));
});
afterEach(() => vi.restoreAllMocks());

type Game = { app: App; key: string; secret: string; actor: Actor };
type Player = { player: string; secret: string };
let games = 0;
const keyOf = async (actor: Actor, app: App) => ((await addPublicKey(env.DB, actor, app, { name: "game", origins: [GAME] })) as { key: string }).key;
/** The test app of a game, because only its clock moves. */
async function newGame({ sent = EXAMPLE, actor }: { sent?: object | null; actor?: Actor } = {}): Promise<Game> {
  const workspace = `cups-api-${++games}`;
  if (!actor) await madeStudio(workspace);
  const owner = actor ?? { user: `owner of ${workspace}`, workspace, role: "owner" as const };
  const { app: live } = await liveApp(owner, { name: "Card house", origins: [GAME] });
  const app = (await createTestApp(env, owner, live)) as App;
  const game = { app, key: await keyOf(owner, app), secret: await secretFor(owner, app), actor: owner };
  if (sent) expect((await server(game, "POST", "/setup", sent)).body).toMatchObject({ saved: true });
  return game;
}
const call = async (path: string, method: string, body?: unknown, headers: Record<string, string> = {}) => {
  const res = await worker(`${SITE}/v1${path}`, { method, headers: { "Content-Type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, headers: res.headers, body: (await res.json()) as any };
};
const server = ({ secret }: Pick<Game, "secret">, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => call(path, method, body, { Authorization: `Bearer ${secret}`, ...headers });
const inGame = ({ key }: Pick<Game, "key">, { secret }: Pick<Player, "secret">, method: string, path: string, body?: unknown) => call(`/public/${key}${path}`, method, body, { Authorization: `Bearer ${secret}` });
const open = ({ key }: Pick<Game, "key">, path: string) => call(`/public/${key}${path}`, "GET");
const inStore = <T>({ app }: Pick<Game, "app">, run: (store: any) => T) => runInDurableObject(appObject(env, app), ({ store }) => run(store));

/** Somebody who signed in inside the game, with some gold. A test app takes made-up sign-ins. */
async function signIn(game: Game, name: string, gold = 100): Promise<Player> {
  const { nonce } = (await call(`/public/${game.key}/sign-in/start`, "POST", { provider: "google" })).body;
  const { player, secret } = (await call(`/public/${game.key}/sign-in`, "POST", { provider: "google", nonce, token: `test:${name}` })).body;
  expect(secret).toMatch(/^sr_ps_/);
  if (gold) expect((await server(game, "POST", `/players/${player}/points`, { currency: "gold", amount: gold, reason: "start" }, { "Idempotency-Key": `start-${name}` })).status).toBe(200);
  return { player, secret };
}
const tokenOf = async (game: Game, who: Player) => ({ secret: (await inGame(game, who, "POST", "/player-tokens", {})).body.token as string });
const goldOf = async (game: Game, { player }: Player) => (await server(game, "GET", `/players/${player}/progress`)).body.currencies.find(({ currency }: any) => currency === "gold")?.balance;
/** The edition that is open now. The alarm of the app opens it, some moments after the save. */
const edition = (game: Game, key: string) =>
  vi.waitFor(async () => {
    const found = (await server(game, "GET", "/tournaments")).body.tournaments.find((one: any) => one.tournament === key).editions.find(({ state }: any) => state === "open");
    expect(found).toBeDefined();
    return found;
  }, 5000);
/** Moves the clock of the test app as a developer does. */
async function goTo(game: Game, time: string, more = 0) {
  const now = await inStore(game, (store) => store.now() as number);
  expect((await server(game, "POST", "/clock", { forward_minutes: Math.max(1, Math.ceil((Date.parse(time) - now) / 60_000) + more) })).status).toBe(200);
}
async function crowd(game: Game, ...names: string[]) {
  const all: Player[] = [];
  for (const [i, name] of names.entries()) all.push(await signIn(game, name, 100 - i));
  return all as [Player, Player, Player, Player];
}

it("lets nobody fill the minute in which the others say that they are there", async () => {
  const game = await newGame();
  const [ann, bob] = await crowd(game, "ann", "bob");
  const { id } = await edition(game, "duels");
  const [ready, join] = [(who: Player) => inGame(game, who, "PUT", `/tournaments/${id}/ready`, { match: "1-1" }), (who: Player) => inGame(game, who, "POST", "/rooms/join", { match: `${id}:1-1` })];
  countingLimit("LIMIT_PUBLIC", 1); // Of all players together.
  for (const call of [ready, join]) for (const who of [ann, bob, ann, bob]) expect((await call(who)).body.error).toBe("unknown_match");
  // A code still has the count of the other rooms.
  const code = async (who: Player) => (await inGame(game, who, "POST", "/rooms/join", { code: "AAAAAAAA" })).body.error;
  expect([await code(ann), await code(bob)]).toEqual(["wrong_room_code", "slow_down"]);
});

describe("a whole example app", () => {
  it("is one setup file, and goes in and out as the same", async () => {
    expect(setup.safeParse(EXAMPLE).error).toBeUndefined();
    const game = await newGame({ sent: null });
    // Without the part: an empty list, and no error that a game has to know.
    expect((await open(game, "/tournaments")).body).toEqual({ tournaments: [] });
    const checked = (await server(game, "POST", "/setup", { ...EXAMPLE, check: true })).body;
    expect(checked.tournaments[0].reads).toMatch(/A bracket\. Lose a match and you're out\. It starts every week/);
    expect((await server(game, "GET", "/tournaments")).body).toEqual({ tournaments: [] });
    expect((await server(game, "POST", "/setup", EXAMPLE)).body.saved).toBe(true);
    const saved = (await server(game, "GET", "/setup")).body;
    expect((await server(game, "POST", "/setup", { tournaments: saved.tournaments })).body.saved).toBe(true);
    expect((await server(game, "GET", "/setup")).body).toEqual(saved);
  });

  it("says what is wrong with a condition, and does not fail", async () => {
    const game = await newGame({ sent: null });
    const [cup] = EXAMPLE.tournaments;
    for (const [when, says] of [[{ if: 1 }, /./], [{ all: [] }, /./], [["amount", ">", 1], /a sign-up has none/]] as const) {
      const said = await server(game, "POST", "/setup", { ...EXAMPLE, tournaments: [{ ...cup, when }] });
      expect([said.status, said.body.error]).toEqual([400, "bad_request"]);
      expect(said.body.issues[0].message).toMatch(says);
    }
  });

  it("plays a bracket from the sign-up to the prizes", async () => {
    const game = await newGame();
    expect((await server(game, "POST", "/webhooks", { url: "https://cards.example/hook", events: ["tournament.round", "tournament.ended"] })).status).toBe(200);
    const [ann, bob, eve, dan] = await crowd(game, "ann", "bob", "eve", "dan");
    const cup = await edition(game, "friday-cup");
    const at = `/tournaments/${cup.id}`;

    expect((await inGame(game, ann, "PUT", `${at}/me`, {})).body).toEqual({ in: true, already: false, players: 1, balance: 90 });
    // The same again costs nothing.
    expect((await inGame(game, ann, "PUT", `${at}/me`, {})).body).toEqual({ in: true, already: true, players: 1, balance: 90 });
    expect((await inGame(game, ann, "DELETE", `${at}/me`)).body).toEqual({ in: false, given_back: 10 });
    expect((await inGame(game, ann, "DELETE", `${at}/me`)).body).toEqual({ error: "not_in_tournament", message: REASONS.not_in_tournament });
    for (const who of [ann, bob, eve]) expect((await inGame(game, who, "PUT", `${at}/me`, {})).body.in).toBe(true);
    // The server signs up the last one.
    expect((await server(game, "PUT", `${at}/players/${dan.player}`, {})).body).toEqual({ in: true, already: false, players: 4, balance: 87 });

    const mine = await tokenOf(game, ann);
    const [listed] = (await inGame(game, mine, "GET", "/tournaments")).body.tournaments;
    expect(listed).toMatchObject({ tournament: "friday-cup", editions: [{ id: cup.id, players: 4, mine: true }] });
    // League night is not public, and only the server signs up there.
    expect((await inGame(game, mine, "GET", "/tournaments")).body.tournaments.map(({ tournament }: any) => tournament)).toEqual(["friday-cup", "sprint", "duels"]);
    expect((await server(game, "GET", "/tournaments")).body.tournaments.map(({ tournament }: any) => tournament)).toEqual(["friday-cup", "league-night", "sprint", "duels"]);

    await goTo(game, cup.starts_at);
    const told = (type: string) => vi.waitFor(() => { const found = left.find(({ body }) => body?.type === type); expect(found).toBeDefined(); return found!.body.data; }, 5000);
    expect(await told("tournament.round")).toMatchObject({ id: cup.id, round: 1, matches: [{ match: "1-1", a: { player: ann.player }, b: { player: dan.player } }, { match: "1-2" }] });
    const page = (await server(game, "GET", at)).body;
    expect(page).toMatchObject({ state: "running", round: 1, rounds: 2, players: 4 });
    expect(page.matches.map(({ match, a, b }: any) => [match, a.player, b.player])).toEqual([["1-1", ann.player, dan.player], ["1-2", bob.player, eve.player]]);
    // The game reads the same without an id of ours for the developer.
    const seen = (await inGame(game, mine, "GET", at)).body;
    expect(seen.me).toMatchObject({ in: true, out: null, match: { match: "1-1", here: false, opponent_here: false, opponent: { handle: page.matches[0].b.handle } } });
    expect(JSON.stringify(seen)).not.toContain(dan.player);
    // It is as it is now, though the rest comes from memory.
    expect((await inGame(game, dan, "PUT", `${at}/ready`, { match: "1-1" })).body).toEqual({ here: true, opponent_here: false });
    expect((await inGame(game, ann, "PUT", `${at}/ready`, { match: "1-1" })).body).toEqual({ here: true, opponent_here: true });
    expect((await inGame(game, mine, "GET", at)).body.me.match).toMatchObject({ here: true, opponent_here: true });
    expect((await inGame(game, ann, "PUT", `${at}/ready`, { match: "1-2" })).body.error).toBe("not_your_match");

    const result = (match: string, body: object) => server(game, "POST", `${at}/matches/${match}`, body);
    expect((await result("1-1", { game: 1, winner: ann.player })).body).toEqual({ duplicate: false, match: "1-1", wins: [1, 0], winner: "a", how: "played" });
    expect((await result("1-1", { game: 1, winner: ann.player })).body).toMatchObject({ duplicate: true, winner: "a" });
    expect((await result("1-1", { game: 1, winner: dan.player })).body).toMatchObject({ error: "match_over", winner: ann.player });
    expect((await inGame(game, mine, "GET", at)).body.me).toMatchObject({ last: { match: "1-1", winner: "you", how: "played" } });
    expect((await result("1-2", { here: [bob.player, eve.player] })).body).toMatchObject({ duplicate: false, winner: null });
    expect((await result("1-2", { forfeit: eve.player })).body).toMatchObject({ winner: "a", how: "forfeit" });
    // A person found that it was the other one, before the break was over.
    expect((await result("1-2", { fix: eve.player })).body).toMatchObject({ winner: "b", how: "fixed" });
    await goTo(game, (await server(game, "GET", at)).body.next_at);
    expect((await result("1-2", { fix: bob.player })).body.error).toBe("too_late_to_fix");
    expect((await server(game, "GET", at)).body).toMatchObject({ round: 2 });
    expect((await result("2-1", { game: 1, winner: ann.player })).body.winner).toBe("a");
    await goTo(game, (await server(game, "GET", at)).body.next_at, 1);
    const end = (await server(game, "GET", at)).body;
    expect(end).toMatchObject({ state: "done", next_at: null });
    expect(end.players_list.map(({ place, player }: any) => [place, player])).toEqual([[1, ann.player], [2, eve.player], [3, expect.any(String)], [3, expect.any(String)]]);
    expect([await goldOf(game, ann), await goldOf(game, eve)]).toEqual([90 + 500, 88 + 100]);
    expect((await inGame(game, ann, "DELETE", `${at}/me`)).body.error).toBe("tournament_over");
    expect((await server(game, "DELETE", at)).body.error).toBe("tournament_over");

    expect(await told("tournament.ended")).toMatchObject({ id: cup.id, state: "done", players: 4, top: [{ place: 1, player: ann.player }, { place: 2, player: eve.player }, { place: 3 }, { place: 3 }] });

    // The copy of a player has theirs, and of the others only the handle.
    const copy = (await inGame(game, ann, "GET", "/player")).body;
    expect(copy.tournaments).toMatchObject([{ id: cup.id, tournament: "friday-cup", state: "done", place: 1, fee: 10, paid: true, matches: [{ match: "1-1", winner: "you" }, { match: "2-1", winner: "you" }] }]);
    expect(copy.messages.map(({ type, data }: any) => [type, data.matches ?? data.top.length])).toEqual([["tournament.round", [{ match: "1-1", a: { player: ann.player }, b: {} }]], ["tournament.round", [{ match: "2-1", a: { player: ann.player }, b: {} }]], ["tournament.ended", 1]]);
    for (const { player } of [bob, eve, dan]) expect(JSON.stringify(copy)).not.toContain(player);
  });

  it("takes swiss rounds from the server only, and cancels one for everybody", async () => {
    const game = await newGame();
    const [ann, bob] = await crowd(game, "ann", "bob");
    const { id, starts_at } = await edition(game, "league-night");
    const at = `/tournaments/${id}`;
    // A game does not even learn that it is there.
    for (const [method, path, body] of [["PUT", `${at}/me`, {}], ["DELETE", `${at}/me`], ["PUT", `${at}/ready`, { match: "1-1" }]] as const) expect((await inGame(game, ann, method, path, body)).body).toMatchObject({ error: "unknown_tournament" });
    expect((await open(game, at)).body.error).toBe("unknown_tournament");
    for (const who of [ann, bob]) expect((await server(game, "PUT", `${at}/players/${who.player}`, {})).body.in).toBe(true);
    expect((await server(game, "PUT", `${at}/players/${ann.player}`, {})).body).toEqual({ in: true, already: true, players: 2 });
    await goTo(game, starts_at);
    expect((await server(game, "POST", `${at}/matches/1-1`, { game: 1, winner: null })).body).toMatchObject({ winner: "draw", wins: [0, 0] });
    const said = { state: "cancelled", given_back: 0 };
    expect((await server(game, "DELETE", at)).body).toEqual(said);
    expect((await server(game, "DELETE", at)).body).toEqual(said);
    expect((await server(game, "GET", at)).body).toMatchObject({ state: "cancelled", why: "stopped", next_at: null });
  });

  it("counts the scores of a tournament of scores", async () => {
    const game = await newGame();
    const [ann, bob] = await crowd(game, "ann", "bob");
    const { id, starts_at } = await edition(game, "sprint");
    expect((await inGame(game, ann, "PUT", `/tournaments/${id}/me`, {})).body).toEqual({ in: true, already: false, players: 1 });
    await goTo(game, starts_at, 1);
    // Late, because the setup says so.
    expect((await inGame(game, bob, "PUT", `/tournaments/${id}/me`, {})).body.in).toBe(true);
    const now = async () => new Date(await inStore(game, (store) => store.now() as number)).toISOString();
    for (const [who, score] of [[ann, 40], [bob, 70]] as const) expect((await server(game, "POST", "/events", { player: who.player, occurred_at: await now(), scores: [{ board: "race", score }] }, { "Idempotency-Key": `race-${score}` })).status).toBe(200);
    const page = (await open(game, `/tournaments/${id}`)).body;
    expect(page.players_list.map(({ place, score }: any) => [place, score])).toEqual([[1, 70], [2, 40]]);
    expect(page).not.toHaveProperty("matches");
    expect((await server(game, "POST", `/tournaments/${id}/matches/1-1`, { forfeit: ann.player })).body.error).toBe("unknown_match");
    await goTo(game, page.next_at, 1);
    expect(await goldOf(game, bob)).toBe(99 + 50);
  });

  it("plays a match in a room, and the server's answer goes into the bracket", async () => {
    const game = await newGame();
    const [ann, bob, eve] = await crowd(game, "ann", "bob", "eve");
    const { id, starts_at } = await edition(game, "duels");
    for (const who of [ann, bob]) expect((await inGame(game, who, "PUT", `/tournaments/${id}/me`, {})).body.in).toBe(true);
    await goTo(game, starts_at);
    const match = { match: `${id}:1-1` };
    const [one, two] = [(await inGame(game, ann, "POST", "/rooms/join", match)).body, (await inGame(game, bob, "POST", "/rooms/join", match)).body];
    expect(one).toMatchObject({ room: expect.stringMatching(/^[0-9a-f]{32}$/), kind: "final" });
    expect(two.room).toBe(one.room);
    // The page of the match in the app has a way to its room.
    const rooms = (id: string, match: string) => appObject(env, game.app).roomsOfCup(id, match);
    expect(await rooms(id, "1-1")).toEqual({ kind: "final", rooms: [{ room: one.room, state: expect.any(String), game: 1, made_at: expect.any(String) }] });
    expect(await rooms(id, "2-1")).toMatchObject({ refused: "unknown_match" });
    expect(await rooms((await edition(game, "friday-cup")).id, "1-1")).toMatchObject({ refused: "unknown_match" });
    expect((await inGame(game, eve, "POST", "/rooms/join", match)).body.error).toBe("not_your_match");
    // It is not public, so nobody else reads the bracket. The two read their own match.
    expect((await open(game, `/tournaments/${id}`)).body).not.toHaveProperty("matches");
    expect((await inGame(game, await tokenOf(game, ann), "GET", `/tournaments/${id}`)).body.me.match).toMatchObject({ match: "1-1", room: "final", here: true, opponent_here: true });
    expect((await server(game, "POST", `/tournaments/${id}/matches/1-1`, { game: 1, winner: ann.player })).body).toEqual({ error: "result_by_room", message: REASONS.result_by_room });
    await inStore(game, (store) => store.all("UPDATE room SET state = 'waits', outcome_json = '{\"why\":\"server\",\"counts\":\"later\",\"result\":null,\"seats\":[0,1]}'"));
    const seat = (await server(game, "GET", `/rooms/${one.room}`)).body.seats.find(({ player }: any) => player === bob.player).seat;
    expect((await server(game, "POST", `/rooms/${one.room}/result`, { result: [{ seat, place: 1 }, { seat: 1 - seat, place: 2 }] })).body.duplicate).toBe(false);
    const { matches } = (await server(game, "GET", `/tournaments/${id}`)).body;
    expect(matches[0][matches[0].winner].player).toBe(bob.player);
  });
});

describe("who may call", () => {
  it("opens nothing with the key, the player or the tournament of another app", async () => {
    const [game, other] = [await newGame(), await newGame()];
    const [[ann], [eve]] = [await crowd(game, "ann"), await crowd(other, "eve")];
    const { id } = await edition(game, "friday-cup");
    const at = `/tournaments/${id}`;
    const calls = [["GET", at], ["PUT", `${at}/players/${ann.player}`, {}], ["DELETE", `${at}/players/${ann.player}`], ["POST", `${at}/matches/1-1`, { forfeit: ann.player }], ["DELETE", at]] as const;
    for (const [method, path, body] of calls) {
      expect((await server({ secret: "sr_sk_nothing" }, method, path, body)).body.error, path).toBe("bad_key");
      expect((await server(other, method, path, body)).body.error, path).toMatch(/^(unknown_tournament|no_player)$/);
    }
    const theirs = [["PUT", `${at}/me`, {}], ["DELETE", `${at}/me`], ["PUT", `${at}/ready`, { match: "1-1" }]] as const;
    for (const [method, path, body] of theirs) {
      expect((await inGame(game, eve, method, path, body)).body.error, path).toBe("bad_player_secret");
      expect((await inGame(other, eve, method, path, body)).body.error, path).toBe("unknown_tournament");
      expect((await inGame({ key: "sr_pk_nothing" }, ann, method, path, body)).body.error, path).toBe("bad_public_key");
    }
    expect((await inGame(game, await tokenOf(other, eve), "GET", at)).body.error).toBe("bad_player_token");
    expect((await inGame(other, await tokenOf(other, eve), "GET", at)).body.error).toBe("unknown_tournament");
    expect((await server(game, "GET", at)).body.players).toBe(0);
  });

  it("lets a key that reads read, and a key that sends do nothing here", async () => {
    const game = await newGame();
    const [ann] = await crowd(game, "ann");
    const { id } = await edition(game, "friday-cup");
    const [reads, sends] = [{ secret: await secretFor(game.actor, game.app, "read") }, { secret: await secretFor(game.actor, game.app, "send") }];
    expect((await server(reads, "GET", `/tournaments/${id}`)).status).toBe(200);
    expect((await server(sends, "GET", "/tournaments")).body.error).toBe("key_only_sends");
    for (const [method, path, body] of [["PUT", `/players/${ann.player}`, {}], ["DELETE", `/players/${ann.player}`], ["POST", "/matches/1-1", { forfeit: ann.player }], ["DELETE", ""]] as const) {
      expect((await server(reads, method, `/tournaments/${id}${path}`, body)).body.error).toBe("key_only_reads");
      expect((await server(sends, method, `/tournaments/${id}${path}`, body)).body.error).toBe("key_only_sends");
    }
  });

  it("never takes a result, another player or a field that it does not know from a game", async () => {
    const game = await newGame();
    const [ann, bob] = await crowd(game, "ann", "bob");
    const { id, starts_at } = await edition(game, "friday-cup");
    expect((await inGame(game, ann, "PUT", `/tournaments/${id}/me`, { player: bob.player })).body.error).toBe("bad_request");
    for (const who of [ann, bob]) await inGame(game, who, "PUT", `/tournaments/${id}/me`, {});
    await goTo(game, starts_at);
    expect((await inGame(game, ann, "PUT", `/tournaments/${id}/ready`, { match: "1-1", winner: ann.player })).body.error).toBe("bad_request");
    expect((await inGame(game, ann, "POST", `/tournaments/${id}/matches/1-1`, { game: 1, winner: ann.player })).status).toBe(404);
    // The secret of a player is no key.
    expect((await server(ann, "POST", `/tournaments/${id}/matches/1-1`, { game: 1, winner: ann.player })).body.error).toBe("bad_key");
    expect((await server(game, "GET", `/tournaments/${id}`)).body.matches[0].winner).toBeNull();
  });

  it("refuses a guest that the game made, and keeps hidden players out of what others read", async () => {
    const game = await newGame();
    const [ann, bob] = await crowd(game, "ann", "bob");
    const { id, starts_at } = await edition(game, "friday-cup");
    expect((await inGame(game, { secret: sealGuest(game.app.id, ann.player) }, "PUT", `/tournaments/${id}/me`, {})).body).toEqual({ error: "sign_in_first", message: REASONS.sign_in_first });
    for (const who of [ann, bob]) await inGame(game, who, "PUT", `/tournaments/${id}/me`, {});
    expect((await inGame(game, bob, "PUT", "/player/hidden", { on: true })).status).toBe(200);
    await goTo(game, starts_at);
    const page = (await inGame(game, await tokenOf(game, ann), "GET", `/tournaments/${id}`)).body;
    expect(page.players_list).toHaveLength(1);
    expect(page.matches[0]).toMatchObject({ a: { handle: expect.any(String) }, b: { hidden: true } });
    expect(page.me.match.opponent.handle).toEqual(expect.any(String)); // The two have to find each other.
    expect((await server(game, "GET", `/tournaments/${id}`)).body.players_list.map(({ hidden }: any) => !!hidden)).toEqual([false, true]);
  });

  it("answers strangers from the cache, and a player only from the app", async () => {
    const game = await newGame();
    const [ann] = await crowd(game, "ann");
    const { id } = await edition(game, "friday-cup");
    for (const path of ["/tournaments", `/tournaments/${id}`]) {
      expect((await open(game, path)).headers.get("Cache-Control")).toBe("public, max-age=10");
      expect((await inGame(game, await tokenOf(game, ann), "GET", path)).headers.get("Cache-Control")).not.toMatch(/public/);
    }
    expect((await inGame(game, await tokenOf(game, ann), "GET", `/tournaments/${id}`)).body.me).toEqual({ in: false });
    await inGame(game, ann, "PUT", `/tournaments/${id}/me`, {});
    expect((await inGame(game, await tokenOf(game, ann), "GET", `/tournaments/${id}`)).body.me.in).toBe(true);
  });

  it("reads the players once for all who ask within ten seconds", async () => {
    const game = await newGame();
    const [ann, bob] = await crowd(game, "ann", "bob");
    const { id } = await edition(game, "friday-cup");
    for (const who of [ann, bob]) await inGame(game, who, "PUT", `/tournaments/${id}/me`, {});
    const [one, two] = [await tokenOf(game, ann), await tokenOf(game, bob)];
    let asked = 0;
    await inStore(game, (store) => {
      const { all } = store;
      store.all = function (sql: string, ...values: unknown[]) {
        if (sql.includes("FROM cup_player CROSS JOIN player ON number = player WHERE cup = ? AND ifnull")) asked++;
        return all.call(this, sql, ...values);
      };
    });
    for (const who of [one, two, one]) expect((await inGame(game, who, "GET", `/tournaments/${id}`)).body.me.in).toBe(true);
    expect(asked).toBe(1);
    // The server always gets it as it is.
    await server(game, "GET", `/tournaments/${id}`);
    expect(asked).toBe(2);
  });

  it("stops sign-ups at the share of games, and the server still signs players up", async () => {
    const game = await newGame();
    const [ann, bob] = await crowd(game, "ann", "bob");
    const { id } = await edition(game, "friday-cup");
    await inStore(game, (store) => store.all("INSERT INTO usage_day (day, open_cups) VALUES (?1, 1000000000) ON CONFLICT DO UPDATE SET open_cups = 1000000000", new Date(store.now()).toISOString().slice(0, 10)));
    const full = await inGame(game, ann, "PUT", `/tournaments/${id}/me`, {});
    expect([full.status, full.body]).toEqual([429, { error: "share_used", part: "cups", message: REASONS.share_used }]);
    expect(Number(full.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect((await server(game, "PUT", `/tournaments/${id}/players/${bob.player}`, {})).body.in).toBe(true);
    // Leaving is never stopped.
    expect((await inGame(game, bob, "DELETE", `/tournaments/${id}/me`)).body).toEqual({ in: false, given_back: 10 });
  });

  it("lets a player leave where the app is suspended, and nothing else", async () => {
    const game = await newGame();
    const [ann, bob] = await crowd(game, "ann", "bob");
    const { id } = await edition(game, "friday-cup");
    for (const who of [ann, bob]) await inGame(game, who, "PUT", `/tournaments/${id}/me`, {});
    await env.DB.prepare("UPDATE app SET status = 'suspended' WHERE id = ?").bind(game.app.id).run();
    expect((await inGame(game, ann, "PUT", `/tournaments/${id}/ready`, { match: "1-1" })).body.error).toBe("suspended");
    expect((await inGame(game, ann, "DELETE", `/tournaments/${id}/me`)).body).toEqual({ in: false, given_back: 10 });
    expect((await server(game, "DELETE", `/tournaments/${id}/players/${bob.player}`)).body).toEqual({ in: false, given_back: 10 });
  });

  it("lets a player read their tournaments only so often", async () => {
    const game = await newGame();
    const [ann] = await crowd(game, "ann");
    const token = await tokenOf(game, ann);
    countingLimit("LIMIT_OPEN", 1);
    expect((await inGame(game, token, "GET", "/tournaments")).status).toBe(200);
    expect((await inGame(game, token, "GET", "/tournaments")).body.error).toBe("slow_down");
  });
});

describe("the pages of an app", () => {
  it("show a tournament to all, and let only an owner or an admin step in", async () => {
    const [ann, vic] = [new Person("cups-ann@scoreroost.test"), new Person("cups-vic@scoreroost.test")];
    for (const person of [ann, vic]) await person.signIn();
    const idOf = (person: Person) => env.DB.prepare("SELECT id FROM user WHERE email = ?").bind(person.email).first<string>("id") as Promise<string>;
    const actor = await studioOf(env.DB, await idOf(ann));
    const game = await newGame({ actor });
    await env.DB.prepare("INSERT INTO member (workspace, user, role, created) VALUES (?, ?, 'member', 0)").bind(game.app.workspace, await idOf(vic)).run();
    const page = (who: Person, method: string, path: string, body?: unknown) => api(`/api/apps/${game.app.id}`)(who, method, path, body);
    const [one, two, three] = await crowd(game, "one", "two", "three");
    const { id, starts_at } = await edition(game, "friday-cup");
    for (const who of [one, two, three]) await inGame(game, who, "PUT", `/tournaments/${id}/me`, {});

    expect((await page(vic, "GET", "/tournaments")).body.tournaments[0]).toMatchObject({ tournament: "friday-cup", editions: [{ id, players: 3 }] });
    expect((await page(vic, "GET", `/tournaments/${id}`)).body.players_list).toHaveLength(3);
    for (const [path, body] of [["cancel", {}], ["fix", { match: "1-1", winner: one.player, reason: "result" }], ["remove", { player: one.player }]] as const) expect((await page(vic, "POST", `/tournaments/${id}/${path}`, body)).body.error, path).toBe("not_allowed");
    // A setup is no way around it.
    expect((await page(vic, "POST", "/setup", { tournaments: [{ ...EXAMPLE.tournaments[0], public: false }] })).body.error).toBe("not_allowed");

    expect((await page(ann, "POST", `/tournaments/${id}/remove`, { player: three.player })).body).toEqual({ in: false, given_back: 10 });
    await goTo(game, starts_at);
    // A person says why, from a closed list.
    for (const reason of [undefined, "he cheated"]) expect((await page(ann, "POST", `/tournaments/${id}/fix`, { match: "1-1", winner: two.player, reason })).body.error).toBe("bad_request");
    expect((await page(ann, "POST", `/tournaments/${id}/fix`, { match: "1-1", winner: two.player, reason: "result" })).body).toMatchObject({ duplicate: false, how: "fixed" });
    expect((await page(vic, "POST", "/players/tournaments", { player: two.player })).body.tournaments).toMatchObject([{ id, tournament: "friday-cup", state: "running", fee: 10, paid: false }]);
    expect((await page(vic, "POST", "/players/tournaments", { player: "nobody" })).body.error).toBe("no_player");
    expect((await page(ann, "POST", `/tournaments/${id}/cancel`, {})).body).toEqual({ state: "cancelled", given_back: 2 });
    expect((await page(ann, "GET", "/tournaments/short")).status).toBe(400);
    const { results } = await env.DB.prepare("SELECT what FROM trail WHERE app = ? AND what LIKE 'tournament.%' ORDER BY id").bind(game.app.id).all<{ what: string }>();
    expect(results.map(({ what }) => what)).toEqual(["remove", "fix result", "cancel"].map((what) => `tournament.${what} (asked for)`));
  });
});

describe("an agent", () => {
  it("sets one up after its person agreed, and sees how many there are and never who plays", async () => {
    const [ann, agent] = [new Person("cups-agent@scoreroost.test"), new Agent()];
    await agent.ask(ann);
    const { app: id } = (await agent.use("create_app", { name: "Cards" })).body;
    expect((await agent.use("get_status", { app: id })).body).not.toHaveProperty("tournaments");
    expect((await agent.use("save_setup", { app: id, ...EXAMPLE })).body).toMatchObject({ saved: true });
    const app = (await env.DB.prepare("SELECT id, workspace, jurisdiction, name FROM app WHERE id = ?").bind(id).first<App>())!;
    const actor: Actor = { user: "x", workspace: app.workspace, role: "owner" };
    const game = { app, actor, key: "", secret: await secretFor(actor, app) };
    const cup = await edition(game, "league-night");
    for (const player of ["secret_player_1", "secret_player_2"]) {
      expect((await server(game, "POST", "/events", { player, occurred_at: new Date().toISOString(), actions: [{ name: "go" }] }, { "Idempotency-Key": player })).status).toBe(200);
      expect((await server(game, "PUT", `/tournaments/${cup.id}/players/${player}`, {})).body.in).toBe(true);
    }
    const said = (await agent.use("get_status", { app: id })).body;
    expect(said.tournaments).toEqual({ open: { editions: 4, players: 2 }, running: { editions: 0, players: 0 }, done: 0, cancelled: {} });
    expect(JSON.stringify(said)).not.toContain("secret_player");
    expect((await server(game, "DELETE", `/tournaments/${cup.id}`)).status).toBe(200);
    expect((await agent.use("get_status", { app: id })).body.tournaments.cancelled).toEqual({ stopped: 1 });
    expect((await agent.use("get_setup", { app: id })).body.tournaments).toHaveLength(4);
  });
});

describe("the guide", () => {
  const text = guide("tournaments", SITE);
  const js = (topic: "tournaments" | "no_server") => [...guide(topic, SITE).matchAll(/```js\n([\s\S]*?)```/g)].map(([, code]) => code!);
  const [reads, plays, sends] = js("tournaments") as [string, string, string];

  it("has a setup that saves, the notice and what it can't do", async () => {
    const game = await newGame({ sent: null });
    expect((await server(game, "POST", "/setup", JSON.parse(/```json\n([\s\S]*?)```/.exec(text)![1]!))).body.saved).toBe(true);
    expect(FEATURES).toContain("tournaments");
    expect(text).toContain(lineOf("tournaments").notice!);
    for (const line of CANNOT.tournaments) expect(text).toContain(`- ${line}`);
    expect(text).not.toMatch(/[—!]\s/);
  });

  it("has code for the game that signs a player up, waits and joins a match, and code for the server that sends the results", async () => {
    const game = await newGame();
    const [ann, bob] = await crowd(game, "ann", "bob");
    const waits: { run: () => void; ms: number }[] = [];
    const seen: any[] = [];
    const entered: any[] = [];
    const send = (url: string, init: RequestInit = {}) => worker(url.replace("PUBLIC_KEY", game.key), { ...init, headers: { Origin: GAME, ...(init.headers as object) } });
    const play = await new Function("load", "save", "fetch", "setTimeout", "enterRoom", `return (async () => {\n${js("no_server").find((code) => code.includes("async function call("))}\n${reads}\n${plays}\nreturn { readCup, enterCup, leaveCup, sayHere, watchCup, playMatch };\n})()`)(
      async () => ann, async () => {}, send, (run: () => void, ms: number) => void waits.push({ run, ms }), (room: string) => void entered.push(room));
    const cup = await edition(game, "friday-cup");
    expect(await play.enterCup(cup.id)).toMatchObject({ in: true });
    expect(await play.leaveCup(cup.id)).toMatchObject({ in: false });
    expect(await play.enterCup(cup.id)).toMatchObject({ in: true });
    expect((await play.readCup()).tournaments[0].editions[0].mine).toBe(true);

    const given = { fetch: worker, process: { env: { SCOREROOST_KEY: game.secret } } };
    const started: any[] = [];
    const side = new Function("startGame", ...Object.keys(given), `${sends}\nreturn { startMatches, sendGame, enterFor };`)(async (one: object) => void started.push(one), ...Object.values(given));
    expect(await side.enterFor(cup.id, bob.player)).toMatchObject({ in: true, players: 2 });

    const stop = play.watchCup(cup.id, (one: any) => void seen.push(one));
    await vi.waitFor(() => expect(waits).toHaveLength(1));
    expect(seen[0]).toMatchObject({ state: "open", me: { in: true } });
    expect(waits[0]!.ms).toBeGreaterThanOrEqual(15_000);
    await goTo(game, cup.starts_at);
    waits[0]!.run();
    await vi.waitFor(() => expect(waits).toHaveLength(2));
    expect(waits[1]!.ms).toBeLessThanOrEqual(65_000);
    expect(await play.sayHere(cup.id, seen[1].me.match.match)).toEqual({ here: true, opponent_here: false });

    const { matches } = (await server(game, "GET", `/tournaments/${cup.id}`)).body;
    await side.startMatches({ type: "tournament.round", data: { id: cup.id, matches: matches.map(({ match, a, b }: any) => ({ match, a, b })) } });
    expect(started).toEqual([{ id: cup.id, match: "1-1", game: 1, players: [ann.player, bob.player] }]);
    expect(await side.sendGame({ ...started[0], winner: ann.player })).toBe("a");
    await goTo(game, (await server(game, "GET", `/tournaments/${cup.id}`)).body.next_at, 1);
    waits[1]!.run();
    await vi.waitFor(() => expect(seen).toHaveLength(3));
    expect(seen[2].state).toBe("done");
    expect(waits).toHaveLength(2); // It asks no more.
    stop();

    const duels = await edition(game, "duels");
    expect(await play.enterCup(duels.id)).toMatchObject({ in: true });
    expect(await side.enterFor(duels.id, bob.player)).toMatchObject({ in: true });
    expect(await play.playMatch(duels.id, () => {})).toBeNull();
    await goTo(game, duels.starts_at);
    expect(await play.playMatch(duels.id, () => {})).toMatchObject({ kind: "final" });
    expect(entered).toHaveLength(1);
  });
});
