import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { type AppObject, appObject } from "../worker/app-object";
import { readSetup } from "../worker/app-object/setup";
import { firstCup, runCup } from "../worker/app-object/tournament";
import { type Actor, type App, createApp, createTestApp } from "../worker/apps";
import { ANSWER_FIRST, childrenInWords, featureWords, featuresOn } from "../worker/children";
import { FEATURES, lineOf } from "../worker/consent";
import { madeForChildren, profileOf } from "../worker/profile";
import { addPublicKey, sealNonce } from "../worker/public-keys";
import { REASONS } from "../worker/reasons";
import { SITE, Agent, Person, madeStudio, secretFor, worker } from "./agent";
import { room } from "./room";

/* What an app cannot have while its profile says that it is made for children. */

async function keyFor(actor: Actor, app: App) {
  const secret = await secretFor(actor, app);
  return { actor, app, secret };
}
async function newApp(workspace: string) {
  await madeStudio(workspace);
  const actor: Actor = { user: `owner of ${workspace}`, workspace, role: "owner" };
  return keyFor(actor, (await createApp(env.DB, actor, "Game"))!);
}
type Made = Awaited<ReturnType<typeof newApp>>;

const call = async ({ secret }: Made, method: string, path: string, body?: object) => {
  const res = await worker(`${SITE}/v1${path}`, { method, headers: { Authorization: `Bearer ${secret}` }, body: body && JSON.stringify(body) });
  return { status: res.status, body: (await res.json()) as any };
};
const setUp = (made: Made, body: object) => call(made, "POST", "/setup", body);
const children = (made: Made, for_children: boolean) => call(made, "PUT", "/profile", { type: "game", name: "Nest", for_children });
const refused = (...features: string[]) => ({ status: 409, body: { error: "not_for_children", message: REASONS.not_for_children, features } });
/** Whether the profile says it, and what is on. */
const stands = async (made: Made) => [(await profileOf(env.DB, made.app.id))?.for_children ?? false, await runInDurableObject(appObject(env, made.app), ({ store }) => featuresOn(readSetup(store)))];

describe("an app made for children", () => {
  it("cannot turn a feature on, also in a check or a replay, and can do the rest", async () => {
    const made = await newApp("young");
    expect((await children(made, true)).status).toBe(200);
    for (const more of [{}, { check: true }, { check: true, replay: true }]) expect(await setUp(made, { saves: { from: "server" }, ...more })).toEqual(refused("saves"));
    expect(await setUp(made, { saves: { from: "server" }, feedback: true, streaks: [{ key: "days", title: "Days", on: "play" }] })).toEqual(refused("feedback", "saves"));
    expect((await setUp(made, { saves: null, counters: [{ key: "keys", title: "Keys" }] })).body.saved).toBe(true);
    const { body } = await call(made, "GET", "/setup");
    expect([body.streaks, body.counters.length, await stands(made)]).toEqual([[], 1, [true, []]]);
    // Without the mark it can.
    expect((await children(made, false)).status).toBe(200);
    expect((await setUp(made, { saves: { from: "server" } })).body.saved).toBe(true);
  });

  it("is refused while a feature is on, which it names, and nothing of the profile is saved", async () => {
    const made = await newApp("grown");
    expect((await children(made, false)).status).toBe(200);
    expect((await setUp(made, { saves: { from: "server" }, feedback: true })).body.saved).toBe(true);
    expect(await call(made, "PUT", "/profile", { type: "app", name: "Other", for_children: true })).toEqual(refused("feedback", "saves"));
    expect(await profileOf(env.DB, made.app.id)).toMatchObject({ name: "Nest", for_children: false });
    expect((await setUp(made, { feedback: false })).body.saved).toBe(true);
    expect(await children(made, true)).toEqual(refused("saves"));
    expect((await setUp(made, { saves: null })).body.saved).toBe(true);
    expect((await children(made, true)).status).toBe(200);
    expect(await stands(made)).toEqual([true, []]);
  });

  it("lets only one of two calls at once through, whichever comes first", async () => {
    for (let turn = 0; turn < 6; turn++) {
      const made = await newApp(`race-${turn}`);
      const calls = [() => setUp(made, { saves: { from: "server" } }), () => children(made, true)];
      const said = await Promise.all((turn % 2 ? calls.reverse() : calls).map((run) => run()));
      expect(said.map(({ status }) => status).sort()).toEqual([200, 409]);
      const [young, on] = await stands(made);
      expect(young).toBe(!(on as string[]).length);
    }
  });

  it("stays without the feature when the profile cannot be read, and the next save goes on", async () => {
    const made = await newApp("lost");
    expect((await children(made, true)).status).toBe(200);
    await runInDurableObject(appObject(env, made.app), async (object) => {
      const inside = object as unknown as { env: Env };
      const real = inside.env;
      inside.env = { ...real, DB: { prepare: () => { throw new Error("D1 is away"); } } as unknown as D1Database };
      try {
        await expect(object.saveSetup({ saves: { from: "server" }, check: false } as Parameters<typeof object.saveSetup>[0], room(1e9))).rejects.toThrow("D1 is away");
      } finally {
        inside.env = real;
      }
    });
    expect(await stands(made)).toEqual([true, []]);
    expect(await setUp(made, { saves: { from: "server" } })).toEqual(refused("saves"));
  });

  it("holds its test app to the same, and no other app", async () => {
    const [made, other] = [await newApp("parent"), await newApp("other")];
    const test = await keyFor(made.actor, (await createTestApp(env, made.actor, made.app)) as App);
    expect((await children(made, true)).status).toBe(200);
    expect(await setUp(test, { saves: { from: "server" } })).toEqual(refused("saves"));
    expect((await setUp(other, { saves: { from: "server" } })).body.saved).toBe(true);
  });

  it("tells an agent and a person the same", async () => {
    const [ann, agent] = [new Person("ann@scoreroost.test"), new Agent()];
    await agent.ask(ann);
    const { app } = (await agent.use("create_app", { name: "Nest" })).body;
    const profile = { type: "game", name: "Nest", for_children: true };
    const byHand = async (method: string, path: string, body: object) => {
      const res = await ann.open(`/api/apps/${app}${path}`, { method, body: JSON.stringify(body), headers: { "Content-Type": "application/json", Origin: SITE, "Sec-Fetch-Mode": "cors" } });
      return { status: res.status, body: await res.json() };
    };
    expect((await agent.use("save_setup", { app, saves: { from: "server" } })).body.saved).toBe(true);
    expect((await agent.use("save_profile", { app, ...profile })).body).toEqual(refused("saves").body);
    expect(await byHand("PUT", "/profile", profile)).toEqual(refused("saves"));
    expect((await agent.use("save_setup", { app, saves: null })).body.saved).toBe(true);
    expect((await byHand("PUT", "/profile", profile)).status).toBe(200);
    expect((await agent.use("save_setup", { app, saves: { from: "server" } })).body).toEqual(refused("saves").body);
    expect(await byHand("POST", "/setup", { saves: { from: "server" } })).toEqual(refused("saves"));
  });
});

describe("each feature on the list", () => {
  const GAME = { key: "open", title: "Open", order: "high", mode: "best", period: "all", unchecked: true, run_code: true, least_seconds: 5, most: 100 };
  const AWAY = { key: "send", title: "Send", on: "win" };
  /** How each is turned on and off. `other` is an app of the same studio. */
  const DUEL = { key: "duel", title: "Duel", seats: { least: 2, most: 2 }, moves: "free" };
  const CUP = { key: "cup", title: "Cup", kind: "knockout", starts: "2099-01-01T10:00:00Z", sign_up_minutes: 60, from: "signed_in" };
  const TURNS: Record<string, (other: string) => [on: object, off: object]> = {
    rooms: () => [{ rooms: [DUEL] }, { rooms: [{ ...DUEL, off: true }] }],
    module_rooms: () => [{ module_rooms: [{ key: "guess", title: "Guess" }] }, { module_rooms: [{ key: "guess", title: "Guess", off: true }] }],
    matchmaking: () => [{ rooms: [{ ...DUEL, matchmaking: { wait_seconds: 60 } }] }, { rooms: [{ ...DUEL, off: true }] }],
    stand_ins: () => [{ rooms: [{ ...DUEL, moves: "turns", turn_seconds: 86_400, away_seconds: null, referee: "rules", stand_ins: {} }] }, { rooms: [{ ...DUEL, off: true }] }],
    email_codes: () => [{ sign_in: { email: true }, privacy_url: "https://game.example/privacy" }, { sign_in: { email: false } }],
    sign_in_page: () => [{ sign_in: { contact: "help@game.example", page: { ways: ["email"] } }, privacy_url: "https://game.example/privacy" }, { sign_in: { page: null } }],
    unique_visitors: () => [{ unique_visitors: true, privacy_url: "https://game.example/privacy" }, { unique_visitors: false }],
    studio: (other) => [{ studio_from: [other], rules: [{ ...AWAY, do: [{ app: other, act: "won", amount: 1 }] }] }, { studio_from: [], rules: [{ ...AWAY, off: true, do: [{ app: other, act: "won", amount: 1 }] }] }],
    tournaments: () => [{ tournaments: [CUP] }, { tournaments: [{ ...CUP, off: true }] }],
    unusual_scores: () => [{ boards: [{ key: "marked", title: "Marked", mode: "best", unusual: 4 }] }, { boards: [{ key: "marked", title: "Marked", mode: "best", unusual: null }] }],
    score_proofs: () => [{ boards: [{ ...GAME, proof: true }] }, { boards: [{ ...GAME, proof: false, archived: true }] }],
    segments: () => [{ segments: [{ key: "gone", title: "Gone", when: ["player.days_away", ">", 9] }] }, { segments: [{ key: "gone", title: "Gone", off: true, when: ["player.days_away", ">", 9] }] }],
    worn_items: () => [{ item_use: { from: "server", show: true } }, { item_use: { from: "server", show: false } }],
    names: () => [{ names: true }, { names: false }],
    name_checks: () => [{ checks: { names: true } }, { checks: { names: false } }],
    name_country: () => [{ checks: { names: true, country: true } }, { checks: { names: false, country: false } }],
    feedback: () => [{ feedback: true }, { feedback: false }],
    friends: () => [{ friends: "codes" }, { friends: null }],
    online: () => [{ friends: "codes", online: true }, { friends: null }],
    feedback_checks: () => [{ checks: { feedback: true } }, { checks: { feedback: false } }],
    sent_checks: () => [{ checks: { calls: true } }, { checks: { calls: false } }],
    saves: () => [{ saves: { from: "game" } }, { saves: null }],
    purchases: () => [{ purchases: {} }, { purchases: null }],
    play_invites: () => [{ friends: "codes", invites: {} }, { friends: null }],
    invite_links: () => [{ invite_links: {} }, { invite_links: null }],
    push: () => [{ messages: { push: {} } }, { messages: { push: null } }],
    news_push: () => [{ messages: { push: { web: true } } }, { messages: null }],
    groups: () => [{ groups: [{ key: "city", title: "City" }] }, { groups: [{ key: "city", title: "City", off: true }] }],
    player_card_numbers: () => [{ streaks: [{ key: "days", title: "Days", on: "play" }], player_cards: { numbers: ["streak.days"] } }, { player_cards: null }],
    recent_players: () => [{ friends: "codes", recent_players: true }, { friends: null }],
    crashes: () => [{ crashes: true }, { crashes: false }],
    experiments: () => {
      const test = { key: "faster", title: "Faster", variants: [{ speed: 2 }], goal: { action: "win" } };
      return [{ config: [{ key: "speed", value: 1 }], experiments: [test] }, { experiments: [{ ...test, off: true }] }];
    },
    creations: () => [{ creations: { contact: "https://game.example/report" } }, { creations: null }],
    guest: () => [{ boards: [GAME] }, { boards: [{ ...GAME, archived: true }] }],
  };

  // The connection with Steam is no setting. It is refused in both orders in test/steam-sync.test.ts.
  it("has a way here, or is refused where it is called", () => {
    expect([...Object.keys(TURNS), "opens", "sources", "signed_in_with", "opened", "sign_in", "steam_sync"].sort()).toEqual(FEATURES.filter((name) => lineOf(name).children).sort());
  });

  for (const [name, turn] of Object.entries(TURNS))
    it(`${name}: is refused in both orders`, async () => {
      const made = await newApp(`both-${name}`);
      await env.DB.prepare("UPDATE workspace SET player_mail = 1 WHERE id = ?").bind(made.actor.workspace).run();
      const [on, off] = turn((await createApp(env.DB, made.actor, "Other"))!.id);
      const no = name === "online" || name === "play_invites" || name === "recent_players" ? refused("friends", name) : name === "name_country" ? refused("name_checks", name) : name === "score_proofs" ? refused(name, "guest") : name === "matchmaking" || name === "stand_ins" ? refused("rooms", name) : name === "push" || name === "news_push" ? refused("push", "news_push") : refused(name); // Each needs the other.
      expect((await children(made, true)).status).toBe(200);
      for (const check of [true, false]) expect(await setUp(made, { ...on, check })).toEqual(no);
      expect((await children(made, false)).status).toBe(200);
      expect((await setUp(made, on)).body.saved).toBe(true);
      expect(await children(made, true)).toEqual(no);
      expect((await setUp(made, off)).body.saved).toBe(true);
      expect((await children(made, true)).status).toBe(200);
    });

  it("a tournament that was turned off, but is still open, stands in the way until it is cancelled", async () => {
    const made = await newApp("open-cup");
    expect((await setUp(made, { tournaments: [{ ...CUP, starts: new Date(Math.ceil(Date.now() / 3_600_000) * 3_600_000 + 3_600_000).toISOString(), sign_up_minutes: 1440 }] })).body.saved).toBe(true);
    const inside = <T>(run: (object: AppObject) => T) => runInDurableObject(appObject(env, made.app), run);
    await inside(({ store }) => {
      store.change(store.now(), () => runCup(store, firstCup(store)!.ref, store.now(), null));
      store.all("INSERT INTO cup_player (cup, player, joined) SELECT id, 1, 0 FROM cup");
      store.all("UPDATE cup SET players = 1");
    });
    expect((await setUp(made, { tournaments: [{ ...CUP, off: true }] })).body.saved).toBe(true);
    expect(await children(made, true)).toEqual(refused("tournaments"));
    await inside((object) => object.stopCup(object.store.all<{ id: string }>("SELECT id FROM cup")[0]!.id));
    expect((await children(made, true)).status).toBe(200);
  });

  it("names stay off in every form of their setting, and null and false are off", async () => {
    const made = await newApp("names-form");
    expect((await children(made, true)).status).toBe(200);
    for (const names of [{}, { number: "always" }, { from: "server" }]) expect(await setUp(made, { names })).toEqual(refused("names"));
    for (const names of [null, false]) expect((await setUp(made, { names })).status).toBe(200);
  });

  it("a board of the game stays closed, also through the call for boards and without its mark", async () => {
    const made = await newApp("boards");
    expect((await call(made, "POST", "/boards", { boards: [{ ...GAME, archived: true }] })).status).toBe(200);
    expect((await children(made, true)).status).toBe(200);
    const { unchecked: _, ...unmarked } = GAME;
    for (const board of [{ ...GAME, key: "new" }, { ...unmarked, archived: false }]) expect(await call(made, "POST", "/boards", { boards: [board] })).toEqual(refused("guest"));
    // The file of a repo opens each board that it names.
    expect(await setUp(made, { complete: true, boards: [unmarked] })).toEqual(refused("guest"));
    // A streak and an achievement of the game too, and they may stand there turned off.
    const [streak, goal] = [{ key: "days", title: "Days", on: "go", unchecked: true }, { key: "ten", title: "Ten", steps: [{ on: "go", count: 10 }], unchecked: true }];
    for (const body of [{ streaks: [streak] }, { goals: [goal] }]) expect(await setUp(made, body)).toEqual(refused("guest"));
    expect((await setUp(made, { streaks: [{ ...streak, off: true }], goals: [{ ...goal, unchecked: false }] })).body.saved).toBe(true);
    // Turned on again without its mark, it is still open to the game.
    const { unchecked: __, ...bare } = streak;
    expect(await setUp(made, { streaks: [bare] })).toEqual(refused("guest"));
    // A public board with made-up names stays allowed.
    expect((await call(made, "POST", "/boards", { boards: [{ key: "fair", title: "Fair", public: true, order: "high", mode: "best", period: "all" }] })).status).toBe(200);
  });

  it("players cannot sign in, from the game or the server, on the live app and its test app", async () => {
    const made = await newApp("entry");
    const test = await keyFor(made.actor, (await createTestApp(env, made.actor, made.app)) as App);
    expect((await children(made, true)).status).toBe(200);
    for (const one of [made, test]) {
      const key = (await addPublicKey(env.DB, one.actor, one.app, { name: "game", origins: [] })) as { key: string };
      const post = async (path: string, body: object) => {
        const res = await worker(`${SITE}/v1/public/${key.key}${path}`, { method: "POST", body: JSON.stringify(body) });
        return { status: res.status, body: await res.json() };
      };
      const token = { provider: "google", nonce: sealNonce(one.app.id, "google").nonce, token: "test:ann" };
      expect(await post("/sign-in/start", { provider: "google" })).toEqual(refused("sign_in"));
      expect(await post("/sign-in", token)).toEqual(refused("sign_in"));
      expect(await call(one, "POST", "/sign-in", token)).toEqual(refused("sign_in"));
    }
  });
});

describe("the answer", () => {
  it("is yes, no or not given, and a save asks for it only while nobody gave it", async () => {
    const made = await newApp("asked");
    expect(await madeForChildren(env.DB, made.app.id)).toBe(null);
    expect((await setUp(made, { feedback: true, check: true })).body.for_children).toBe(ANSWER_FIRST);
    expect((await setUp(made, { streaks: [{ key: "days", title: "Days", on: "play" }] })).body).not.toHaveProperty("for_children");
    expect((await call(made, "PUT", "/profile", { type: "game", name: "Nest" })).body.profile.for_children).toBe(null);
    expect((await setUp(made, { feedback: true })).body.for_children).toBe(ANSWER_FIRST);
    expect((await setUp(made, { feedback: true })).body).not.toHaveProperty("for_children");
    expect((await children(made, false)).status).toBe(200);
    expect(await madeForChildren(env.DB, made.app.id)).toBe(false);
    expect((await setUp(made, { names: true })).body).not.toHaveProperty("for_children");
  });
});

describe("the texts", () => {
  it("say what is refused, for each feature that is in the list", async () => {
    expect(childrenInWords()).toContain("cannot use unique visitors, actions from or for another game, marks on unusual scores, score proofs, player segments, public names of players or teams, AI checks of names, the player's country in AI checks of names, player feedback, friends, online status, scores on another game platform, AI checks of feedback, AI checks of texts or pictures, game saves, codes by email, the sign-in page, boards, streaks or achievements that count what the game itself sends, push messages, news by push, play invites, invite links, groups, numbers on player cards, recent players, worn items that others see, the check of purchases at Apple or Google, live rooms, matches with strangers, teams that others play against, tournaments, crash reports, A/B tests or creations that players share.");
    expect(childrenInWords()).toContain("takes no opens that the game sends, sign-in for players, platform or store of a player, record of a sign-in at your own server and no players who only opened the game.");
    expect(featureWords(["feedback"])).toBe("player feedback");
  });
});
