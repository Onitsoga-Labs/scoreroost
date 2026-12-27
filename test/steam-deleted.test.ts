import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appObject } from "../worker/app-object";
import { addSignIn, ownerOf, whose } from "../worker/app-object/sign-ins";
import { type Store, dateOf } from "../worker/app-object/store";
import { type Actor, type App, createTestApp } from "../worker/apps";
import { backUp, restoreApp } from "../worker/backup";
import { runJob } from "../worker/jobs";
import { sealSteamKey, signedInId } from "../worker/public-keys";
import { forgetRefusals } from "../worker/steam";
import { type SteamAccount, forgetDeletedAccounts } from "../worker/steam-deleted";
import { Person, SITE, liveApp, secretFor, studioOf, worker } from "./agent";
import { limitRows, room } from "./room";

/* Accounts that were deleted at Steam. Steam is answered here, by the key that asks, and no other address is asked. Every list and every id is made up. */

const LIST = "https://partner.steam-api.com/ISteamUser/GetDeletedSteamIDs/v1/?";
const [ONE, TWO, THREE] = ["76561197960287930", "76561197960287931", "76561197960287932"];
/** What Steam says to each key, by the place that is asked for. A key without an entry has an empty list. */
let answers: Record<string, (from: string) => Response>;
let asked: { key: string; from: string }[];
let logged: string[];
const list = (rowversion: string, ...steamids: string[]) => Response.json({ response: { steamids, rowversion } });
/** One page, and then the end. */
const once = (...ids: string[]) => (from: string) => (from === "0" ? list("9007199254740993", ...ids) : list(from));
beforeEach(() => {
  forgetRefusals();
  [answers, asked, logged] = [{}, [], []];
  for (const how of ["error", "warn", "log"] as const) vi.spyOn(console, how).mockImplementation((...said) => void logged.push(said.map(String).join(" ")));
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if (!url.startsWith(LIST)) throw new Error("No other address is asked.");
    const key = new Headers(init?.headers).get("x-webapi-key")!;
    const sent = Object.fromEntries(new URL(url).searchParams);
    expect([init?.method, init?.redirect, Object.keys(sent), url.includes(key)]).toEqual(["GET", "manual", ["rowversion"], false]);
    asked.push({ key, from: sent.rowversion! });
    return (answers[key] ?? list)(sent.rowversion!);
  });
});
afterEach(async () => {
  expect(logged.join("\n")).not.toMatch(/7656119/);
  const { results } = await env.DB.prepare("SELECT note FROM job_run").all();
  expect(JSON.stringify([results, (await env.DB.prepare("SELECT * FROM ops_error").all()).results, (await env.DB.prepare("SELECT * FROM steam_app").all()).results])).not.toMatch(/7656119/);
  vi.restoreAllMocks();
});

let n = 0;
type Studio = { actor: Actor; key: string };
async function studio(steamApp = 480): Promise<Studio> {
  const ann = new Person(`deleted-${++n}@scoreroost.test`);
  await ann.signIn();
  const actor = await studioOf(env.DB, (await env.DB.prepare("SELECT id FROM user WHERE email = ?").bind(`deleted-${n}@scoreroost.test`).first<string>("id"))!);
  return { actor, key: await addKey(actor, steamApp) };
}
async function addKey(actor: Actor, steamApp: number) {
  const key = String(++n).padStart(32, "0");
  await env.DB.prepare("INSERT INTO steam_app (workspace, steam_app, sealed, created) VALUES (?, ?, ?, ?)").bind(actor.workspace, steamApp, sealSteamKey(actor.workspace, steamApp, key), n).run();
  return key;
}
const game = async ({ actor }: Studio) => (await liveApp(actor, { name: `Game ${++n}` })) as unknown as { app: App };
const inside = <T>(app: App, run: (store: Store) => T) => runInDurableObject(appObject(env, app), ({ store }) => run(store));
const idOf = ({ actor }: Studio, steam: string) => signedInId(actor.workspace, "live", "steam", steam);
/** Signs a person in, as the edge does after Steam said who it is. With `steam` their scores go there. */
const enter = async (of: Studio, app: App, steam: string, sync = false) => {
  const id = idOf(of, steam);
  const said = await appObject(env, app).signIn({ id, provider: "steam", nonce: crypto.randomUUID(), ends: Date.now() + 600_000, ...(sync && { steam }) } as never, room(1e9));
  expect(said).not.toHaveProperty("refused");
  return id;
};
/** Another way in, as after a join. */
const alsoGoogle = (app: App, id: string) =>
  inside(app, (store) => store.change(store.now(), () => {
    const [{ number }] = store.all<{ number: number }>("SELECT number FROM player WHERE external_id = ?", id) as [{ number: number }];
    store.all("INSERT INTO joined_sign_in (id, player, provider, added) VALUES (?1, ?2, 'steam', 1), ('pl_google' || ?2, ?2, 'google', 2)", id, number);
  }));
const players = (app: App) => inside(app, (store) => store.all<{ id: string }>("SELECT external_id AS id FROM player ORDER BY number").map(({ id }) => id));
const signIns = (app: App) => inside(app, (store) => store.all<{ provider: string }>("SELECT provider FROM joined_sign_in ORDER BY added").map(({ provider }) => provider));
const place = ({ actor }: Studio, steamApp = 480) => env.DB.prepare("SELECT deleted_from FROM steam_app WHERE workspace = ? AND steam_app = ?").bind(actor.workspace, steamApp).first<string>("deleted_from");
const inD1 = async (app: App) => (await env.DB.prepare("SELECT hash, at FROM deleted_player WHERE app = ?").bind(app.id).all<{ hash: string; at: number }>()).results;
const run = () => forgetDeletedAccounts(env);
/** Every row of every table of an app, as text. */
const everything = (app: App) =>
  inside(app, (store) => JSON.stringify(store.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_cf%' ESCAPE '\\' AND name NOT LIKE 'sqlite%'").map(({ name }) => store.all(`SELECT * FROM "${name}"`))));

describe("who goes", () => {
  it("deletes the player in every live app of the studio, and nobody in another studio", async () => {
    const [ours, theirs] = [await studio(), await studio(481)];
    const [{ app: a }, { app: b }, { app: c }] = [await game(ours), await game(ours), await game(theirs)];
    for (const app of [a, b]) for (const steam of [ONE, TWO]) await enter(ours, app, steam);
    await enter(theirs, c, ONE);
    const test = (await createTestApp(env, ours.actor, a)) as App;
    answers[ours.key] = once(ONE, ONE, THREE);
    expect(await runJob(env, "steam_deleted", Date.now())).toBe(true);
    for (const app of [a, b]) {
      expect(await players(app)).toEqual([idOf(ours, TWO)]);
      const [line, ...more] = await inD1(app);
      expect([line!.hash, more]).toEqual([await appObject(env, app).hashOf(idOf(ours, ONE)), []]);
    }
    expect(await players(c)).toEqual([idOf(theirs, ONE)]);
    expect(await inD1(test)).toEqual([]);
    expect(await place(ours)).toBe("9007199254740993"); // Over 2^53, and not a digit is lost.
    expect(await env.DB.prepare("SELECT note FROM job_run WHERE job = 'steam_deleted' ORDER BY id DESC LIMIT 1").first("note")).toMatch(/^\d+ pages, 2 players deleted, \d+ skipped$/);
  });

  it("keeps whoever has another way in, and takes only the Steam sign-in and the SteamID", async () => {
    const us = await studio();
    const { app } = await game(us);
    await env.DB.prepare("UPDATE steam_app SET app = ? WHERE workspace = ?").bind(app.id, us.actor.workspace).run();
    await inside(app, (store) => store.change(store.now(), () => store.all("INSERT INTO steam_state (one, steam_app) VALUES (1, 480)")));
    const id = await enter(us, app, ONE, true);
    await alsoGoogle(app, id);
    await inside(app, (store) => store.change(store.now(), () => {
      store.all("UPDATE steam_player SET sent_json = '{\"boards\":{\"7001\":5}}'");
      store.all("INSERT INTO steam_gone (steam, board, due, ends) VALUES (?, 7002, ?2, ?2)", ONE, Date.now() + 1e8);
    }));
    expect(await everything(app)).toContain(ONE);
    const ended = () => inside(app, (store) => store.all<{ n: number }>("SELECT secrets_ended AS n FROM player")[0]!.n);
    answers[us.key] = once(ONE);
    await run();
    expect([await players(app), await signIns(app), await ended()]).toEqual([[id], ["google"], 0]); // They are not signed out.
    expect(await everything(app)).not.toContain(ONE); // Nothing waits to come off either.
    expect(await inD1(app)).toEqual([]);
  });

  it("deletes a player with the sync on, and no SteamID waits afterwards", async () => {
    const us = await studio();
    const { app } = await game(us);
    await inside(app, (store) => store.change(store.now(), () => store.all("INSERT INTO steam_state (one, steam_app) VALUES (1, 480)")));
    await enter(us, app, ONE, true);
    await inside(app, (store) => store.change(store.now(), () => store.all("UPDATE steam_player SET sent_json = '{\"boards\":{\"7001\":5}}'")));
    answers[us.key] = once(ONE);
    await run();
    expect(await players(app)).toEqual([]);
    expect(await everything(app)).not.toContain(ONE);
  });

  it("leaves a player alone who took Steam away before, although their id came from it", async () => {
    const us = await studio();
    const { app } = await game(us);
    const id = await enter(us, app, ONE);
    await alsoGoogle(app, id);
    expect(await appObject(env, app).serverUnlink(id, id)).toMatchObject({ removed: 1 });
    answers[us.key] = once(ONE);
    await run();
    expect([await players(app), await signIns(app), await inD1(app)]).toEqual([[id], ["google"], []]);
  });

  it("keeps a player with a passkey, one whom the developer only keeps, and one with the developer's own id", async () => {
    const us = await studio();
    const { app } = await game(us);
    const [passkey, kept] = [await enter(us, app, ONE), await enter(us, app, TWO)];
    await inside(app, (store) => store.change(store.now(), () => {
      store.all("INSERT INTO passkey (id, player, domain, key, created) SELECT 'k', number, 'game.example', 'x', 1 FROM player WHERE external_id = ?", passkey);
      store.all("INSERT INTO player (external_id, handle, created) VALUES ('u1', 'own', 1)");
      store.all("INSERT INTO joined_sign_in (id, player, provider, added) SELECT ?, number, 'steam', 1 FROM player WHERE external_id = 'u1'", idOf(us, THREE));
    }));
    expect(await appObject(env, app).restrict(kept, true, room(1e9))).toEqual({ restricted: true });
    answers[us.key] = once(ONE, TWO, THREE);
    await run();
    expect([await players(app), await signIns(app), await inD1(app)]).toEqual([[passkey, kept, "u1"], ["steam", "steam"], []]); // Marks: the next sign-in takes their place.
    // A restore must not bring that sign-in back, and this mark says so.
    expect(await inside(app, (store) => store.all("SELECT secrets_ended AS n FROM player WHERE external_id = 'u1'"))).toEqual([{ n: 1 }]);
  });

  it("keeps a player who has a recovery code, and the code still works", async () => {
    const us = await studio();
    const { app } = await game(us);
    const id = await enter(us, app, ONE);
    const { code } = (await appObject(env, app).moveCode(id, "recovery", room(1e9))) as { code: string };
    answers[us.key] = once(ONE);
    await run();
    expect([await players(app), await inD1(app)]).toEqual([[id], []]);
    expect(await appObject(env, app).useMoveCode(code, room(1e9))).toEqual({ player: id });
  });

  it("never opens a player again to a sign-in that was taken away, although Steam was their last one", async () => {
    const us = await studio();
    const { app } = await game(us);
    const google = signedInId(us.actor.workspace, "live", "google", "person-1");
    const enterGoogle = async () => ((await appObject(env, app).signIn({ id: google, provider: "google", nonce: crypto.randomUUID(), ends: Date.now() + 600_000 } as never, room(1e9))) as { player: string }).player;
    const old = await enterGoogle();
    await inside(app, (store) => store.change(store.now(), () => addSignIn(store, whose(store, google)!, { id: idOf(us, ONE), provider: "steam" }, store.now())));
    expect(await appObject(env, app).serverUnlink(google, google)).toMatchObject({ removed: 1 });
    await appObject(env, app).moveCode(google, "recovery", room(1e9));
    answers[us.key] = once(ONE);
    await run();
    expect([await players(app), await inside(app, (store) => whose(store, google))]).toEqual([[google], undefined]);
    // A copy keeps the mark, and whoever holds that sign-in starts anew.
    await backUp(env, Date.now());
    await restoreApp(env, app, dateOf(Date.now()));
    expect(await enterGoogle()).not.toBe(old);
    expect(await players(app)).toHaveLength(2);
  });

  it.each(["from Google", "from Steam"])("does not count the deleted account as a way in: a sign-in that is joined later is the only one, for an id %s", async (from) => {
    const us = await studio();
    const { app } = await game(us);
    const [google, apple] = ["google", "apple"].map((provider) => signedInId(us.actor.workspace, "live", provider as "google", "person-2")) as [string, string];
    const proof = (id: string, provider: string) => ({ id, provider, nonce: crypto.randomUUID(), ends: Date.now() + 600_000 }) as never;
    const add = (to: string, id: string, provider: "steam" | "apple") => inside(app, (store) => store.change(store.now(), () => addSignIn(store, ownerOf(store, to)!, { id, provider }, store.now())));
    const id = from === "from Google" ? google : await enter(us, app, ONE);
    if (id === google) {
      await appObject(env, app).signIn(proof(google, "google"), room(1e9));
      await add(id, idOf(us, ONE), "steam");
      expect(await appObject(env, app).serverUnlink(id, google)).toMatchObject({ removed: 1 });
    }
    await appObject(env, app).moveCode(id, "recovery", room(1e9));
    answers[us.key] = once(ONE);
    await run();
    // The mark is in a copy too.
    await backUp(env, Date.now());
    await restoreApp(env, app, dateOf(Date.now()));
    await add(id, apple, "apple");
    expect(await signIns(app)).toEqual(["apple"]);
    expect(await appObject(env, app).unlink(proof(apple, "apple"), apple)).toEqual({ refused: "only_sign_in" });
    expect(await inside(app, (store) => [whose(store, apple)?.id, whose(store, google), whose(store, idOf(us, ONE))])).toEqual([id, undefined, undefined]);
  });

  it("works in a closed app that is over its limit, and tells the developer's server without the SteamID", async () => {
    const us = await studio();
    const { app } = await game(us);
    const secret = await secretFor(us.actor, app);
    const hook = await worker(`${SITE}/v1/webhooks`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${secret}` }, body: JSON.stringify({ url: "https://hooks.example.com/x", events: ["player.deleted"] }) });
    expect(hook.status).toBeLessThan(300);
    const id = await enter(us, app, ONE);
    await env.DB.prepare("UPDATE app SET status = 'suspended' WHERE id = ?").bind(app.id).run();
    await limitRows(app.id, 1);
    answers[us.key] = once(ONE);
    await run();
    expect(await players(app)).toEqual([]);
    const all = await everything(app);
    expect(all).toContain('\\"cause\\":\\"steam\\"');
    expect([all.includes(id), all.includes(ONE)]).toEqual([true, false]);
  });

  it("does not come back with an older copy", async () => {
    const us = await studio();
    const { app } = await game(us);
    await enter(us, app, ONE);
    const two = await enter(us, app, TWO);
    await backUp(env, Date.now());
    answers[us.key] = once(ONE);
    await run();
    await restoreApp(env, app, dateOf(Date.now()));
    expect(await players(app)).toEqual([two]);
  });

  it("keeps a player who joins another sign-in while the job runs, also in a later restore", async () => {
    const us = await studio();
    const { app } = await game(us);
    const id = await enter(us, app, ONE);
    const prepare = env.DB.prepare.bind(env.DB);
    let joined = false;
    // Right after the line for D1 was made, and before the app is told to delete.
    const spy = vi.spyOn(env.DB, "prepare").mockImplementation((sql) => {
      const made = prepare(sql);
      if (!sql.startsWith("INSERT INTO deleted_player") || joined) return made;
      joined = true;
      return { bind: (...values: unknown[]) => ({ run: async () => (await alsoGoogle(app, id), made.bind(...values).run()) }) } as never;
    });
    answers[us.key] = once(ONE);
    await run();
    spy.mockRestore();
    expect([joined, await players(app), await signIns(app)]).toEqual([true, [id], ["google"]]);
    const [{ created }] = (await inside(app, (store) => store.all<{ created: number }>("SELECT created FROM player"))) as [{ created: number }];
    expect((await inD1(app)).map(({ at }) => at)).toEqual([created - 1]);
  });
});

describe("the place in the list", () => {
  it("is saved after each page, ten pages a day, and goes on the next day", async () => {
    const us = await studio();
    await game(us);
    answers[us.key] = (from) => list(String(Number(from) + 1));
    await run();
    expect([asked.filter(({ key }) => key === us.key).map(({ from }) => from), await place(us)]).toEqual([Array.from({ length: 10 }, (_, i) => String(i)), "10"]);
    await run();
    expect(await place(us)).toBe("20");
  });

  it("stops where it does not move, and takes the same page twice", async () => {
    const us = await studio();
    const { app } = await game(us);
    const id = await enter(us, app, ONE);
    await alsoGoogle(app, id);
    await enter(us, app, TWO);
    answers[us.key] = () => list("0", ONE, TWO);
    await run();
    const after = [await players(app), await signIns(app), await inD1(app)];
    expect(after.slice(0, 2)).toEqual([[id], ["google"]]);
    await run();
    expect([await players(app), await signIns(app), await inD1(app)]).toEqual(after);
    expect(asked.filter(({ key }) => key === us.key)).toHaveLength(2);
  });

  it("goes on after a stop in the middle, and nobody goes without a line in D1", async () => {
    const [us, other] = [await studio(), await studio()];
    const [{ app }, { app: theirs }] = [await game(us), await game(other)];
    await enter(us, app, ONE);
    await enter(us, app, TWO);
    await enter(other, theirs, ONE);
    answers[us.key] = (from) => (from === "0" ? list("1", ONE) : from === "1" ? list("2", TWO) : list(from));
    answers[other.key] = once(ONE);
    const prepare = env.DB.prepare.bind(env.DB);
    let lines = 0;
    // D1 fails at the line of the second player.
    const down = vi.spyOn(env.DB, "prepare").mockImplementation((sql) => {
      if (!sql.startsWith("INSERT INTO deleted_player")) return prepare(sql);
      const made = prepare(sql);
      return { bind: (hash: string, ...values: unknown[]) => ({ run: () => (hash === app.id && ++lines === 2 ? Promise.reject(new Error("D1 is down")) : made.bind(hash, ...values).run()) }) } as never;
    });
    expect(await runJob(env, "steam_deleted", Date.now())).toBe(false);
    down.mockRestore();
    expect([await place(us), await players(app)]).toEqual(["1", [idOf(us, TWO)]]); // The first page stands, and nothing went without its line.
    expect(await players(theirs)).toEqual([]); // The other studio did not wait.
    await run();
    expect([await place(us), await players(app), (await inD1(app)).length]).toEqual(["2", [], 2]);
  });

  it("deletes nobody and stays for an answer that it does not know", async () => {
    const us = await studio();
    const { app } = await game(us);
    const id = await enter(us, app, ONE);
    const unknown: [string, () => Response, boolean][] = [
      ["no list", () => Response.json({}), true],
      ["empty", () => Response.json({ response: {} }), true],
      ["one field more", () => Response.json({ response: { steamids: [ONE], rowversion: "5", more: true } }), true],
      ["a number for the place", () => Response.json({ response: { steamids: [ONE], rowversion: 5 } }), true],
      ["numbers for ids", () => Response.json({ response: { steamids: [7], rowversion: "5" } }), true],
      ["an id that is none", () => list("5", ONE, "12"), true],
      ["no place", () => Response.json({ response: { steamids: [ONE] } }), true],
      ["text", () => new Response("<html>"), true],
      ["400", () => new Response(null, { status: 400 }), true],
      ["a redirect", () => new Response(null, { status: 302 }), false],
      ["429", () => new Response(null, { status: 429 }), false],
      ["500", () => new Response(null, { status: 500 }), false],
      ["no answer", () => { throw new Error(`Lost ${ONE}`); }, false],
    ];
    for (const [name, answer, reports] of unknown) {
      answers[us.key] = answer;
      logged = [];
      await env.DB.prepare("DELETE FROM ops_error").run();
      expect(await run(), name).toMatch(/ 0 players deleted, [1-9]/);
      expect([await place(us), await players(app)], name).toEqual(["0", [id]]);
      const times = async () => (await env.DB.prepare("SELECT message FROM ops_error WHERE place = 'steam_answer_unknown'").all<{ message: string }>()).results;
      // An isolate writes the same cause once a minute, so only the first of these has to be there.
      if (name === "no list") await vi.waitFor(async () => expect(await times()).toEqual([{ message: "Status 200" }]));
      if (!reports) expect(await times(), name).toEqual([]);
    }
    answers[us.key] = (from) => (from === "0" ? list("8") : list("7", ONE)); // Backwards.
    await run();
    expect([await place(us), await players(app)]).toEqual(["8", [id]]);
  });

  it("asks a key that Steam refuses once, and goes on with the other studios", async () => {
    const [us, other] = [await studio(), await studio()];
    const { app } = await game(other);
    await enter(other, app, ONE);
    for (const status of [401, 403]) {
      forgetRefusals();
      asked = [];
      answers = { [us.key]: () => new Response(null, { status }), [other.key]: once(ONE) };
      for (let i = 0; i < 2; i++) await run();
      expect(asked.filter(({ key }) => key === us.key)).toHaveLength(1);
      expect(await place(us)).toBe("0");
    }
    expect(await players(app)).toEqual([]);
  });

  it("has a place for each Steam app, and asks nothing with a key that was removed", async () => {
    const us = await studio();
    await game(us);
    const second = await addKey(us.actor, 570);
    const third = await addKey(us.actor, 730);
    await env.DB.prepare("UPDATE steam_app SET closing = ? WHERE workspace = ? AND steam_app = 730").bind(Date.now() + 1e8, us.actor.workspace).run();
    answers = { [us.key]: (from) => (from === "0" ? list("3") : list(from)), [second]: (from) => (from === "0" ? list("4") : list(from)) };
    await run();
    expect([await place(us), await place(us, 570), await place(us, 730)]).toEqual(["3", "4", "0"]);
    expect(asked.some(({ key }) => key === third)).toBe(false);
  });

  it("waits while an app of the studio is being restored", async () => {
    const us = await studio();
    const [{ app }, { app: other }] = [await game(us), await game(us)];
    await enter(us, app, ONE);
    await env.DB.prepare("UPDATE app SET status = 'restoring' WHERE id = ?").bind(other.id).run();
    answers[us.key] = once(ONE);
    await run();
    expect([asked.filter(({ key }) => key === us.key), await place(us), (await players(app)).length]).toEqual([[], "0", 1]);
    await env.DB.prepare("UPDATE app SET status = 'live' WHERE id = ?").bind(other.id).run();
    await run();
    expect(await players(app)).toEqual([]);
  });
});

it("writes nothing in an app that knows nobody on the list, and reads little", async () => {
  const us = await studio();
  const { app } = await game(us);
  await enter(us, app, ONE);
  const accounts: SteamAccount[] = Array.from({ length: 1000 }, (_, i) => `7656119${String(8e9 + i)}`).map((steam) => ({ id: idOf(us, steam), steam }));
  const use = () => inside(app, (store) => ({ read: store.rowsRead, written: store.today(store.now()).rows_written }));
  const before = await use();
  expect(await appObject(env, app).knownSteamAccounts(accounts)).toEqual([]);
  const after = await use();
  expect(after.written).toBe(before.written);
  expect(after.read - before.read).toBeLessThan(10_000);
});
