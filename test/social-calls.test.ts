import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { appObject } from "../worker/app-object";
import type { Store } from "../worker/app-object/store";
import type { Actor } from "../worker/apps";
import { ALL_CALLS } from "../worker/reference";
import { CALLS } from "../worker/which-key";
import { Agent, Person, api, countingLimit, liveApp, madeStudio, secretFor, studioOf, worker } from "./agent";

/*
 * The calls of invites, links, groups, cards and recent players: who may make them, and that nobody reaches another app or another player with them.
 * What each call refuses, with each reason, a full share and a part that is off, is in test/reference.test.ts. What the engine does is in test/play-invites.test.ts and the files beside it.
 */

const SETUP = {
  friends: "codes",
  invites: {},
  invite_links: {},
  groups: [{ key: "city", title: "City", from: "player", values: ["porto", "x"], least: 2 }],
  player_cards: { level: "xp" },
  recent_players: true,
  currencies: [{ key: "xp", title: "XP", levels: { first: 10 } }],
  saves: { from: "game" }, // So that a game can make guests.
  boards: [{ key: "best", title: "Best", mode: "best", public: true }],
};
const MINE = Object.keys(CALLS).filter((call) => /\/invites|\/invite-links|\/referral$|\/groups|\/player-cards$|\/played-together$/.test(call));

type Made = Awaited<ReturnType<typeof liveApp>>;
type Guest = { player: string; secret: string };
const ask = async (method: string, path: string, bearer: string, body?: object) => {
  const res = await worker(`${env.AUTH_ORIGIN}${path}`, { method, headers: { ...(bearer && { Authorization: `Bearer ${bearer}` }), "Idempotency-Key": crypto.randomUUID() }, body: body && JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as any };
};
const server = (app: Made, method: string, path: string, body?: object, secret = app.secret) => ask(method, `/v1${path}`, secret, body);
const game = (app: Made, method: string, path: string, secret: string, body?: object) => ask(method, `/v1/public/${app.key}${path}`, secret, body);
const guest = async (app: Made) => (await game(app, "POST", "/players", "", {})).body as Guest;
const handleOf = async (app: Made, id: string) => (await server(app, "POST", "/player-cards", { players: [id] })).body.cards[0].handle as string;

const inside = <T>({ app }: Made, run: (store: Store) => T) => runInDurableObject(appObject(env, app), (object) => run(object.store));

let one: Made, two: Made;
let sends: string, reads: string; // An app has room for few keys.
let ann: Guest, ben: Guest, far: Guest;
let actor: Actor;
const owner = new Person("mia@example.com");
const pages = api("/api/apps");

/** An app with this part on, two friends of a server and two guests who are friends. */
async function madeApp(who: Actor) {
  const app = await liveApp(who);
  expect((await server(app, "POST", "/setup", SETUP)).body).toMatchObject({ saved: true });
  for (const [player, score] of [["u_1", 5], ["u_2", 9]] as const) expect((await server(app, "POST", "/events", { player, occurred_at: new Date().toISOString(), scores: [{ board: "best", score }] })).status).toBe(200);
  expect((await server(app, "PUT", "/players/u_1/friends/u_2", { as: "friend", agreed: true })).status).toBe(200);
  return app;
}

beforeAll(async () => {
  await owner.signIn();
  actor = await studioOf(env.DB, (await env.DB.prepare("SELECT id FROM user WHERE email = 'mia@example.com'").first<string>("id"))!);
  await madeStudio("elsewhere");
  one = await madeApp(actor);
  two = await madeApp({ user: "owner of elsewhere", workspace: "elsewhere", role: "owner" });
  [sends, reads] = [await secretFor(actor, one.app, "send"), await secretFor(actor, one.app, "read")];
  [ann, ben, far] = [await guest(one), await guest(one), await guest(two)];
  expect((await server(one, "PUT", `/players/${ann.player}/friends/${ben.player}`, { as: "friend", agreed: true })).status).toBe(200);
});

describe("the calls of invites, links, groups and cards", () => {
  it("are all in the reference, and what a player has a right to passes a closed app", () => {
    expect(MINE).toHaveLength(26);
    for (const call of MINE) expect(ALL_CALLS.some(({ method, path }) => `${method} ${path}` === call), call).toBe(true);
    // Reading and taking away. What gives waits.
    expect(MINE.filter((call) => CALLS[call]!.right).map((call) => call.replace("/public/:key/player", "").replace("/public/:key", "").replace("/players/:id", ""))).toEqual(
      expect.arrayContaining(["GET /v1/invites", "DELETE /v1/invites/:other", "GET /v1/invite-links", "DELETE /v1/invite-links/:code", "GET /v1/groups", "PUT /v1/groups"]),
    );
    expect(MINE.filter((call) => CALLS[call]!.right && /^POST|^PUT .*invites/.test(call))).toEqual([]);
  });

  it("open for no key that is wrong, for games only, or of too few rights", async () => {
    for (const call of MINE) {
      const [method, path] = call.split(" ") as [string, string];
      const at = path.replace(":key", one.key).replace(/:\w+/g, "nothing");
      const said = async (bearer: string) => (await ask(method, at, bearer, method === "GET" || method === "DELETE" ? undefined : path.endsWith("/groups") ? { on: false } : {})).body.error;
      const { by, kinds } = CALLS[call]!;
      if (by.includes("secret")) {
        for (const wrong of ["", "sr_sk_nothing", one.key, ann.secret]) expect(`${call} ${await said(wrong)}`).toBe(`${call} bad_key`);
        if (!kinds?.includes("send")) expect(`${call} ${await said(sends)}`).toBe(`${call} key_only_sends`);
        if (!kinds?.includes("read")) expect(`${call} ${await said(reads)}`).toBe(`${call} key_only_reads`);
      } else if (by.includes("guest")) for (const wrong of ["", "sr_ps_nothing", one.secret, far.secret]) expect(`${call} ${await said(wrong)}`).toBe(`${call} bad_player_secret`);
      // The player of another app, with a token that is good there.
      else {
        const { token } = (await server(two, "POST", "/player-tokens", { player: "u_1" })).body;
        const body = method === "POST" ? { handles: ["AAAAAAAAAAAA"] } : undefined;
        for (const wrong of ["sr_pt_nothing", token, ann.secret]) expect([call, (await ask(method, at.replace("boards/nothing/groups/nothing", "boards/best/groups/city"), wrong, body)).body.error]).toEqual([call, "bad_player_token"]);
      }
    }
  });

  it("mark a name that a player reports through the server, by the player and never by the address", async () => {
    const names = { names: { from: "server" } };
    for (const app of [one, two]) {
      expect((await server(app, "POST", "/setup", names)).body).toMatchObject({ saved: true });
      expect((await server(app, "POST", "/events", { player: "u_1", name: "Quillon", occurred_at: new Date().toISOString(), actions: [{ name: "seen" }] })).status).toBe(200);
    }
    const body = { handle: await handleOf(one, "u_1"), name: "Quillon" };
    const report = async (by: string, bearer = one.secret, sent: object = body) => (await worker(`${env.AUTH_ORIGIN}/v1/players/${by}/names/report`, { method: "POST", headers: { Authorization: `Bearer ${bearer}` }, body: JSON.stringify(sent) })).status;
    const marks = (app: Made) => inside(app, (store) => store.all("SELECT external_id FROM player WHERE name_reported = 1").length);
    expect([await report("u_2", two.secret), await report("u_2", reads), await report("u_2", one.key), await report("u_2", one.secret, { ...body, reason: "rude" })]).toEqual([204, 403, 401, 400]);
    expect([await marks(one), await marks(two)]).toEqual([0, 0]); // The key names the app, so the name of another one is not found.
    // What strangers used up doesn't stop the developer's server, and its report uses nothing of theirs.
    const social = () => inside(one, (store) => store.all<{ n: number }>("SELECT open_social AS n FROM usage_day")[0]!.n);
    await inside(one, (store) => store.change(store.now(), () => store.all("UPDATE usage_day SET open_social = 1e12")));
    const before = await social();
    const limit = countingLimit("LIMIT_OPEN", 2);
    // Nobody checks who reports, and the answer says nothing.
    expect([await report("nobody", sends), await marks(one), await report("nobody"), await report("nobody"), await report("u_2")]).toEqual([204, 1, 204, 429, 204]);
    limit.mockRestore();
    expect(await social()).toBe(before);
    await inside(one, (store) => store.change(store.now(), () => store.all("UPDATE usage_day SET open_social = 0")));
    expect(await inside(one, (store) => store.all("SELECT 1 FROM player WHERE external_id = 'nobody'"))).toEqual([]);
  });

  it("reach no player, invite or link of another app", async () => {
    // The same ids are in both apps, and the key says which one is meant.
    expect((await server(one, "PUT", "/players/u_1/invites/u_2", { data: { room: "ONE" } })).body).toMatchObject({ invited: true });
    expect((await server(two, "GET", "/players/u_2/invites")).body).toEqual({ to_me: [], from_me: [] });
    expect((await server(two, "DELETE", "/players/u_2/invites/u_1")).body).toEqual({ removed: false });
    expect((await server(one, "GET", "/players/u_2/invites")).body.to_me).toMatchObject([{ from: { player: "u_1" }, data: { room: "ONE" } }]);

    const { code } = (await server(one, "POST", "/players/u_1/invite-links", {})).body;
    expect((await server(two, "POST", "/players/u_2/invite-links/use", { code })).body.error).toBe("wrong_invite_code");
    expect((await game(two, "POST", "/invite-links/use", far.secret, { code })).body.error).toBe("wrong_invite_code");
    // Nor does somebody else in the same app take it back.
    expect((await server(one, "DELETE", `/players/u_2/invite-links/${code}`)).body).toEqual({ removed: false });
    expect((await game(one, "DELETE", `/invite-links/${code}`, ann.secret)).body).toEqual({ removed: false });
    expect((await server(one, "GET", "/players/u_1/invite-links")).body.links).toMatchObject([{ code }]);

    const handle = await handleOf(two, "u_1");
    const { token } = (await server(one, "POST", "/player-tokens", { player: "u_1" })).body;
    expect((await game(one, "POST", "/player-cards", token, { handles: [handle] })).body).toEqual({ cards: [] });
    expect((await game(one, "PUT", `/invites/${handle}`, ann.secret, {})).body.error).toBe("cannot_invite");
    expect((await server(one, "GET", "/players/u_2/groups")).body).toEqual({ on: true, groups: {} });
  });

  it("take no player from the body, and give a game no id of the developer", async () => {
    for (const [path, body] of [["/invite-links", { player: "u_1" }], ["/invite-links/use", { code: "AAAAAAAA", player: "u_1" }]] as const) expect((await game(one, "POST", path, ann.secret, body)).body.error).toBe("bad_request");
    expect((await game(one, "PUT", "/player/groups", ann.secret, { player: "u_1", groups: { city: "x" } })).body.error).toBe("bad_request");
    const said = [
      (await game(one, "PUT", `/invites/${await handleOf(one, ben.player)}`, ann.secret, { data: { room: "B7" } })).body,
      (await game(one, "GET", "/invites", ben.secret)).body,
      (await game(one, "GET", "/invites", ann.secret)).body,
      (await game(one, "POST", `/invites/${await handleOf(one, ann.player)}/accept`, ben.secret, {})).body,
    ];
    expect(said[1].to_me).toMatchObject([{ data: { room: "B7" } }]);
    expect(said[3]).toMatchObject({ data: { room: "B7" } });
    const { token } = (await server(one, "POST", "/player-tokens", { player: "u_1" })).body;
    for (const id of ["u_1", "u_2"]) await server(one, "PUT", `/players/${id}/groups`, { groups: { city: "porto" } });
    said.push((await game(one, "GET", "/boards/best/groups/city", token)).body, (await game(one, "POST", "/player-cards", token, { handles: [await handleOf(one, "u_2")] })).body);
    expect(said[4]).toMatchObject({ value: "porto", of: 2, place: 2 });
    expect(said[5].cards).toHaveLength(1);
    for (const id of ["u_1", "u_2", ann.player, ben.player, '"player"']) expect(JSON.stringify(said)).not.toContain(id);
  });

  it("keep friends, invites and codes from a key that only reads, in the player's data too", async () => {
    expect((await server(one, "POST", "/setup", { messages: {} })).body).toMatchObject({ saved: true });
    expect((await server(one, "POST", "/messages", { players: ["u_1"], message: { title: "Hi", text: "Only for you." } })).status).toBe(200);
    const { body: news } = await server(one, "POST", "/news", { message: { title: "Gift", text: "For all.", gift: [{ currency: "xp", amount: 1 }] }, ends: new Date(Date.now() + 86_400_000).toISOString() });
    expect((await server(one, "POST", `/players/u_1/news/${news.id}/take`, {})).status).toBe(200);
    expect((await server(one, "POST", "/players/u_1/messages/read", {})).status).toBe(200);
    expect((await server(one, "POST", "/played-together", { players: ["u_1", "u_2"] })).body).toEqual({ noted: 2 });
    const whole = (await server(one, "GET", "/players/u_1")).body;
    const names = ["friends", "play_invites", "recent_players", "invite_links", "inbox", "message_choices", "news_gifts"];
    for (const name of names) expect(whole).toHaveProperty(name);
    const less = (await server(one, "GET", "/players/u_1", undefined, reads)).body;
    for (const name of names) expect(less).not.toHaveProperty(name);
    expect(less.groups).toEqual({ city: "porto" });
    expect(JSON.stringify(less)).not.toContain(whole.invite_links[0].code);
  });

  it("let a player take away and say no in an app that is stopped, and give nothing", async () => {
    const status = (to: string) => env.DB.prepare("UPDATE app SET status = ? WHERE id = ?").bind(to, one.app.id).run();
    await status("suspended");
    try {
      const [link] = (await server(one, "GET", "/players/u_1/invite-links")).body.links;
      expect((await server(one, "DELETE", `/players/u_1/invite-links/${link.code}`)).body).toEqual({ removed: true });
      expect((await game(one, "PUT", "/player/groups", ann.secret, { on: false })).body).toEqual({ on: false, groups: {} });
      expect((await game(one, "PUT", "/player/groups", ann.secret, { on: true })).body.error).toBe("suspended");
      expect((await game(one, "POST", "/invite-links", ann.secret, {})).body.error).toBe("suspended");
    } finally {
      await status("live");
    }
  });
});

describe("our pages and an agent", () => {
  it("see counts, and a person can end the links and groups of a player", async () => {
    const { code } = (await server(one, "POST", "/players/u_2/invite-links", { data: { room: "SECRETROOM" } })).body;
    const counts = (await pages(owner, "GET", `/${one.app.id}/social`)).body;
    expect(counts).toMatchObject({ open_links: 1, groups: { city: 2 } });
    expect(counts.invites_today).toBeGreaterThan(0);

    const agent = new Agent();
    await agent.ask(owner);
    const { text, body } = await agent.use("get_status", { app: one.app.id });
    expect(body.social).toEqual(counts);
    for (const hidden of [code, "SECRETROOM", "porto", "u_1", "u_2", ann.player]) expect(text).not.toContain(hidden);

    const player = { player: "u_2" };
    expect((await pages(owner, "POST", `/${one.app.id}/players/social`, player)).body).toEqual({ groups: { city: "porto" }, open_links: 1, referred: 0, no_invites: false, no_groups: false, no_recent: false });
    expect((await pages(owner, "POST", `/${one.app.id}/players/links`, player)).body).toEqual({ ended: 1 });
    expect((await pages(owner, "POST", `/${one.app.id}/players/groups`, player)).body).toEqual({ left: 1 });
    // It is no word of the player, who can choose again.
    expect((await pages(owner, "POST", `/${one.app.id}/players/social`, player)).body).toMatchObject({ groups: {}, open_links: 0, no_groups: false });
    expect((await server(one, "POST", "/players/u_1/invite-links/use", { code })).body.error).toBe("wrong_invite_code");
    expect((await pages(owner, "POST", `/${one.app.id}/players/social`, { player: "nobody" })).body.error).toBe("no_player");
    const { results } = await env.DB.prepare("SELECT what FROM trail WHERE app = ? AND what LIKE 'player.%' ORDER BY id").bind(one.app.id).all<{ what: string }>();
    expect(results.map(({ what }) => what)).toEqual(["player.links (asked for)", "player.groups (asked for)"]);
  });

  it("say nothing for an app without this part", async () => {
    const plain = await liveApp(actor, { name: "Plain" });
    expect((await pages(owner, "GET", `/${plain.app.id}/social`)).body).toEqual({});
    expect((await game(plain, "GET", "/catalog", "")).body.apps[0]).not.toHaveProperty("groups");
  });
});
