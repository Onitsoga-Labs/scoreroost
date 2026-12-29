import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { z } from "zod";
import { type AppObject, appObject } from "../worker/app-object";
import { QUIET_PLAYER_DAYS } from "../worker/end-dates";
import { clean } from "../worker/app-object/clean";
import { type Actor, type App, createApp, createTestApp } from "../worker/apps";
import { deleteApp } from "../worker/deletion";
import { erasePlayer } from "../worker/players";
import { setup as setupSchema } from "../worker/schemas";
import type { Apps } from "../worker/contract";
import { gate } from "../worker/studio";
import { SITE, Person, madeStudio, secretFor } from "./agent";
import { limitRows, room } from "./room";

/* One player in the games of one studio. The time is far ahead of the real one, so that no alarm goes off by itself. */
const AT = Date.parse("2031-06-10T12:00:00Z");
const DAY = 24 * 3_600_000;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(AT);
});
afterAll(() => void vi.useRealTimers());
/** A message takes its number from the clock, and the test's clock stands still. */
const tick = (ms = 1000) => vi.setSystemTime(Date.now() + ms);

const actor = (workspace: string): Actor => ({ user: `owner of ${workspace}`, workspace, role: "owner" });
let made = 0;
/** A studio of its own for each test, so that no test uses up the apps of another. */
async function studio(...names: string[]) {
  const workspace = `studio-${++made}`;
  await madeStudio(workspace);
  const apps = [];
  for (const name of names) apps.push((await createApp(env.DB, actor(workspace), name))!);
  return apps;
}

const object = (app: App) => appObject(env, app);
const inside = <T>(app: App, run: (object: AppObject) => T | Promise<T>) => runInDurableObject(object(app), run);
const rows = (app: App, query: string) => inside(app, ({ store }) => store.all(query));
const outbox = (app: App) => rows(app, "SELECT endpoint, kind, state, tries, due, body FROM outbox ORDER BY number");
const deliver = (app: App) => runDurableObjectAlarm(object(app));
const status = (app: App, value: string) => env.DB.prepare("UPDATE app SET status = ? WHERE id = ?").bind(value, app.id).run();

const save = async (app: App, sent: z.input<typeof setupSchema>) => (await object(app).saveSetup(setupSchema.parse(sent), room(1e9))) as any;
const saved = async (app: App, sent: z.input<typeof setupSchema>) => expect(await save(app, sent)).toMatchObject({ saved: true });

let keys = 0;
const act = async (app: App, player: string, name: string, amount = 1, budget = 1e9) =>
  (await object(app).record({ player, key: `k${++keys}`, at: Date.now(), actions: [{ name, amount }] }, room(budget))) as any;
const yes = (app: App, player: string, on = true) => object(app).studio(player, on, room(1e9));
const balance = async (app: App, player: string) => ((await object(app).progress(player, 0)) as any).currencies?.[0]?.balance as number | undefined;

const send = (to: App, action = "ally_won", amount: number | "amount" = "amount") => ({ act: action, amount, app: to.id });
const rule = (on: string, ...effects: object[]) => ({ key: on, title: on, on, do: effects as never });
const COINS = { key: "coins", title: "Coins", earn: [{ on: "ally_won", each: 10 }] };

/** A sends a win to B, B takes it from A, and `ann` said yes in both. */
async function pair() {
  const [a, b] = (await studio("Chess", "Cards")) as [App, App];
  await saved(a, { rules: [rule("win", send(b))] });
  await saved(b, { currencies: [COINS], studio_from: [a.id] });
  await act(a, "ann", "hello");
  await act(b, "ann", "hello");
  expect(await yes(a, "ann")).toEqual({ studio: true });
  expect(await yes(b, "ann")).toEqual({ studio: true });
  tick();
  return { a, b };
}

describe("an action for another app of the studio", () => {
  it("waits in the sender's outbox, and counts over there as one event", async () => {
    const { a, b } = await pair();
    expect(await act(a, "ann", "win", 3)).toMatchObject({ rules: ["win"], acts: [{ app: b.id, action: "ally_won", amount: 3 }] });
    expect(await outbox(a)).toMatchObject([{ endpoint: b.id, kind: "studio", state: "waiting", tries: 0, due: Date.now() }]);
    expect(await balance(b, "ann")).toBe(0);
    const before = (await object(b).status(room(1000))).today.events;

    expect(await deliver(a)).toBe(true);
    expect(await outbox(a)).toEqual([]);
    expect(await balance(b, "ann")).toBe(30);
    expect((await object(b).status(room(1000))).today.events).toBe(before + 1);
    const [log] = await rows(b, "SELECT event_json FROM event_log ORDER BY number DESC LIMIT 1");
    expect(JSON.parse(log!.event_json as string)).toMatchObject({ player: "ann", from: a.id, key: `studio:${a.id}:${AT + 1001}` });
  });

  it("is one line for each app and action, and nothing for a rule on trial", async () => {
    const [a, b] = (await studio("Chess", "Cards")) as [App, App];
    await saved(a, { rules: [rule("win", send(b, "x", 2), send(b, "x", 5), send(b, "y", 1)), { ...rule("lose", send(b)), trial: true }] });
    await act(a, "ann", "hello");
    await yes(a, "ann");
    expect((await act(a, "ann", "win")).acts).toEqual([{ app: b.id, action: "x", amount: 7 }, { app: b.id, action: "y", amount: 1 }]);
    expect((await act(a, "ann", "lose")).acts).toEqual([]);
    expect(await outbox(a)).toHaveLength(2);
  });

  it("does not leave the sender without the player's yes, and counts nowhere without one over there", async () => {
    const { a, b } = await pair();
    await yes(a, "ann", false);
    expect((await act(a, "ann", "win")).acts).toEqual([]);
    expect(await outbox(a)).toEqual([]);

    await yes(a, "ann");
    await yes(b, "ann", false);
    const without = await act(a, "ann", "win");
    await deliver(a);
    expect(await outbox(a)).toEqual([]);
    expect(await balance(b, "ann")).toBe(0);

    // The sender's answer is the same, whether the player is over there, said no, or was never there.
    await act(a, "zed", "hello");
    await yes(a, "zed");
    tick();
    const nobody = await act(a, "zed", "win");
    expect(nobody.acts).toEqual(without.acts);
    await deliver(a);
    expect(await outbox(a)).toEqual([]);
    expect(await rows(b, "SELECT external_id FROM player")).toEqual([{ external_id: "ann" }]);
  });

  it("goes no further after a no, also when it was waiting, and not after a later yes", async () => {
    const { a, b } = await pair();
    await act(a, "ann", "win");
    await yes(a, "ann", false);
    expect(await outbox(a)).toEqual([]);
    await yes(a, "ann");
    await deliver(a);
    expect(await balance(b, "ann")).toBe(0);
  });

  it("looks at the player's yes again right before it is sent", async () => {
    const { a, b } = await pair();
    await act(a, "ann", "win");
    await inside(a, ({ store }) => store.change(store.now(), () => store.all("UPDATE player SET studio = 0")));
    await deliver(a);
    expect(await outbox(a)).toEqual([]);
    expect(await balance(b, "ann")).toBe(0);
  });

  it("does not leave an app that only keeps the player since", async () => {
    const { a, b } = await pair();
    await act(a, "ann", "win");
    await object(a).restrict("ann", true, room(1e9));
    await deliver(a);
    expect(await outbox(a)).toEqual([]);
    expect(await balance(b, "ann")).toBe(0);
  });

  it("is dropped by an app that does not name the sender in `studio_from`", async () => {
    const { a, b } = await pair();
    await saved(b, { studio_from: [] });
    await act(a, "ann", "win");
    await deliver(a);
    expect(await outbox(a)).toEqual([]);
    expect(await balance(b, "ann")).toBe(0);
  });

  it("never goes on to a third app, so two apps that act on each other stop", async () => {
    const [a, b] = (await studio("Chess", "Cards")) as [App, App];
    await saved(a, { currencies: [{ key: "coins", title: "Coins", earn: [{ on: "pong", each: 1 }] }], rules: [rule("ping", send(b, "ping", 1)), rule("pong", send(b, "ping", 1))], studio_from: [b.id] });
    await saved(b, { currencies: [{ key: "coins", title: "Coins", earn: [{ on: "local", each: 1 }] }], rules: [rule("ping", send(a, "pong", 1), { act: "local", amount: 1 })], studio_from: [a.id] });
    for (const app of [a, b]) {
      await act(app, "ann", "hello");
      await yes(app, "ann");
    }
    tick();
    await act(a, "ann", "ping");
    for (let turn = 0; turn < 3; turn++) {
      await deliver(a);
      await deliver(b);
      tick();
    }
    // B ran its own rule, with its own act, and sent nothing back.
    expect(await balance(b, "ann")).toBe(1);
    expect(await balance(a, "ann")).toBe(0);
    expect(await outbox(a)).toEqual([]);
    expect(await outbox(b)).toEqual([]);
    // The same rule does send when the event is the app's own.
    await act(b, "ann", "ping");
    await deliver(b);
    expect(await balance(a, "ann")).toBe(1);
  });

  it("counts once when the same delivery comes twice", async () => {
    const { a, b } = await pair();
    const sent = { app: b.id, player: "ann", action: "ally_won", amount: 1 };
    expect(await object(b).fromStudio(a.id, 7, sent, room(1e9))).toBe(true);
    expect(await object(b).fromStudio(a.id, 7, sent, room(1e9))).toBe(true);
    expect(await balance(b, "ann")).toBe(10);
  });

  it("is not sent again by an event that comes a second time", async () => {
    const { a } = await pair();
    const event = { player: "ann", key: "twice", at: Date.now(), actions: [{ name: "win", amount: 1 }] };
    await object(a).record(event, room(1e9));
    await object(a).record(event, room(1e9));
    expect(await outbox(a)).toHaveLength(1);
  });

  it("waits while the other app is over its budget, and says the same for a player that is not there", async () => {
    const { a, b } = await pair();
    const sent = { app: b.id, player: "ann", action: "ally_won", amount: 1 };
    expect(await object(b).fromStudio(a.id, 1, sent, room(0))).toBe(false);
    expect(await object(b).fromStudio(a.id, 2, { ...sent, player: "nobody" }, room(0))).toBe(false);

    await limitRows(b.id, 0);
    await act(a, "ann", "win");
    await deliver(a);
    expect(await outbox(a)).toMatchObject([{ state: "waiting", tries: 1, due: Date.now() + 60_000 }]);
    await limitRows(b.id, 30_000);
    tick(61_000);
    await deliver(a);
    expect(await outbox(a)).toEqual([]);
    expect(await balance(b, "ann")).toBe(10);
  });

  it("is given up after the last try", async () => {
    const { a, b } = await pair();
    await status(b, "restoring");
    await act(a, "ann", "win");
    for (const minutes of [1, 5, 30, 120, 360, 1440, 0]) {
      expect(await outbox(a)).toHaveLength(1);
      await deliver(a);
      tick(minutes * 60_000);
    }
    expect(await outbox(a)).toEqual([]);
  });
});

describe("the gate", () => {
  it("opens between two live apps of one workspace, and two test apps", async () => {
    const [a, b] = (await studio("Chess", "Cards")) as [App, App];
    expect(await gate(env.DB, a.id, b.id)).toMatchObject({ id: b.id, jurisdiction: "eu" });
    const [testA, testB] = [(await createTestApp(env, actor(a.workspace), a)) as App, (await createTestApp(env, actor(a.workspace), b)) as App];
    expect(await gate(env.DB, testA.id, testB.id)).toMatchObject({ id: testB.id });
    expect(await gate(env.DB, a.id, testB.id)).toBeNull();
    expect(await gate(env.DB, testA.id, b.id)).toBeNull();
    expect(await gate(env.DB, a.id, a.id)).toBeNull();
  });

  it("stays shut for another workspace, a suspended app, a stopped workspace and new data that we do not take", async () => {
    const [a, b] = (await studio("Chess", "Cards")) as [App, App];
    const [other] = (await studio("Chess")) as [App];
    expect(await gate(env.DB, a.id, other.id)).toBeNull();
    expect(await gate(env.DB, a.id, "AAAAAAAAAAAAAAAA")).toBeNull();
    for (const app of [a, b]) {
      await status(app, "suspended");
      expect(await gate(env.DB, a.id, b.id)).toBeNull();
      await status(app, "restoring");
      expect(await gate(env.DB, a.id, b.id)).toBe("later");
      await status(app, "live");
    }
    await env.DB.prepare("INSERT INTO ops_setting (name, value) VALUES ('intake', 'off') ON CONFLICT DO UPDATE SET value = 'off'").run();
    expect(await gate(env.DB, a.id, b.id)).toBe("later");
    await env.DB.prepare("DELETE FROM ops_setting WHERE name = 'intake'").run();
    await env.DB.prepare("UPDATE workspace SET frozen = 1 WHERE id = ?").bind(a.workspace).run();
    expect(await gate(env.DB, a.id, b.id)).toBeNull();
  });

  it("is asked at each delivery: an app that was suspended, deleted or is elsewhere since gets nothing", async () => {
    for (const change of ["suspended", "deleted", "elsewhere", "sender"] as const) {
      const { a, b } = await pair();
      await act(a, "ann", "win");
      if (change === "suspended") await status(b, "suspended");
      if (change === "sender") await status(a, "suspended");
      if (change === "deleted") await deleteApp(env, b);
      // No app moves today. When one does, nothing reaches it.
      if (change === "elsewhere") await env.DB.prepare("UPDATE app SET workspace = (SELECT id FROM workspace WHERE id <> ? LIMIT 1), name = id WHERE id = ?").bind(b.workspace, b.id).run();
      await deliver(a);
      expect([change, await outbox(a)]).toEqual([change, []]);
      if (change !== "deleted") expect([change, await balance(b, "ann")]).toEqual([change, 0]);
    }
  });
});

describe("the setup", () => {
  it("names only apps of its own workspace, and `check` tells their names", async () => {
    const [a, b] = (await studio("Chess", "Cards")) as [App, App];
    const [other] = (await studio("Secret game")) as [App];
    for (const id of [other.id, "AAAAAAAAAAAAAAAA", a.id]) {
      expect(await save(a, { rules: [rule("win", { act: "x", amount: 1, app: id })] })).toEqual({ refused: "unknown_app", rule: "win", app: id });
      expect(await save(a, { studio_from: [id] })).toEqual({ refused: "unknown_app", app: id });
    }
    expect(await rows(a, "SELECT key FROM mechanic")).toEqual([]);

    const said = await save(a, { rules: [rule("win", send(b, "x", 2))], studio_from: [b.id], check: true });
    expect(said.rules[0].reads).toContain("counts `x` with an amount of 2 in the app `Cards`. The other app counts it only for players who said yes in both apps");
    expect(said.studio_from).toEqual({ result: "changed", reads: "It takes actions from the app `Cards`, but only for players who said yes in both apps." });
    expect(await object(a).setup()).not.toHaveProperty("studio_from");

    expect(setupSchema.safeParse({ rules: [rule("win", { tell: "x", app: b.id })] }).success).toBe(false);
    expect(setupSchema.safeParse({ studio_from: [b.id, b.id] }).success).toBe(false);
    expect(setupSchema.safeParse({ studio_from: Array.from({ length: 11 }, (_, i) => `AAAAAAAAAAAAAA${String(i).padStart(2, "0")}`) }).success).toBe(false);
  });

  it("is saved again as it was read, also after a named app is gone, and `complete` without the list takes from none", async () => {
    const [a, b] = (await studio("Chess", "Cards")) as [App, App];
    await saved(a, { rules: [rule("win", send(b))], studio_from: [b.id] });
    await deleteApp(env, b);
    const read = (await object(a).setup()) as any;
    expect(read.studio_from).toEqual([b.id]);
    await saved(a, read);

    const said = await save(a, { complete: true, rules: [rule("win", send(b))] });
    expect(said.studio_from).toEqual({ result: "changed", reads: "It doesn't take actions from any other app." });
    expect(await object(a).setup()).not.toHaveProperty("studio_from");
  });

  it("goes to a new test app without `studio_from`, also when a named app is gone", async () => {
    const [a, b] = (await studio("Chess", "Cards")) as [App, App];
    await saved(a, { rules: [rule("win", send(b))], studio_from: [b.id] });
    await deleteApp(env, b);
    const test = (await createTestApp(env, actor(a.workspace), a)) as App;
    const copied = (await object(test).setup()) as any;
    expect(copied.rules).toHaveLength(1);
    expect(copied).not.toHaveProperty("studio_from");
  });
});

describe("a player's data", () => {
  it("goes with a deletion, which says when the player had said yes", async () => {
    const { a, b } = await pair();
    await act(a, "ann", "win");
    await act(a, "bob", "hello");
    expect(await erasePlayer(env, a, "bob")).toEqual({ deleted: true });
    expect(await outbox(a)).toHaveLength(1);
    expect(await erasePlayer(env, a, "ann")).toEqual({ deleted: true, studio: true });
    expect(await outbox(a)).toEqual([]);
    // Over there the player stays: the developer's server deletes there too.
    expect(await rows(b, "SELECT external_id FROM player")).toEqual([{ external_id: "ann" }]);
  });

  it("goes with a quiet player", async () => {
    const { a } = await pair();
    await act(a, "ann", "win");
    await inside(a, ({ store }) => clean(store, store.now() + (QUIET_PLAYER_DAYS + 2) * DAY));
    expect(await rows(a, "SELECT 1 FROM player")).toEqual([]);
    expect(await outbox(a)).toEqual([]);
  });

  it("is in the player's copy, and a restore brings back what was set up, but no yes: the player may have taken it back since", async () => {
    const { a, b } = await pair();
    await saved(a, { studio_from: [b.id] });
    await act(a, "ann", "win", 2);
    const copy = (await object(a).player("ann")) as any;
    expect(copy.studio).toBe(true);
    expect(copy.messages).toMatchObject([{ type: "studio", data: { app: b.id, player: "ann", action: "ally_won", amount: 2 } }]);

    const lines: string[] = [];
    for (let from: string | null = null; ; ) {
      const part: { lines: string[]; next: string | null } = await object(a).exportPart(from);
      lines.push(...part.lines);
      if ((from = part.next) === null) break;
    }
    const [again] = (await studio("Again")) as [App];
    await object(again).restorePart(lines);
    await object(again).restorePart(lines);
    expect(lines.filter((line) => line.includes('"studio'))).not.toEqual([]);
    expect(await rows(again, "SELECT studio FROM player")).toEqual([{ studio: 0 }]);
    expect(await rows(again, "SELECT studio_from FROM meta")).toEqual([{ studio_from: JSON.stringify([b.id]) }]);
    expect(await outbox(again)).toMatchObject([{ endpoint: b.id, kind: "studio", state: "waiting", due: Date.now() }]);
    expect((await object(again).webhooks()).messages).toEqual([]);
  });

  it("is not in the list of webhook messages, and cannot be sent again from there", async () => {
    const { a } = await pair();
    await act(a, "ann", "win");
    expect((await object(a).webhooks()).messages).toEqual([]);
    expect(await object(a).sendAgain(AT + 1001, room(1000))).toEqual({ refused: "no_webhook" });
    expect(await object(a).removeWebhook("AAAAAAAAAAAAAAAA")).toEqual({ refused: "no_webhook" });
    expect(await outbox(a)).toHaveLength(1);
  });

  it("is merged: a new player takes the guest's yes, and one who was there keeps their own answer", async () => {
    const [a, b] = (await studio("Chess", "Cards")) as [App, App];
    await saved(a, { rules: [rule("win", send(b))] });
    const guest = async (id: string) => {
      await object(a).record({ player: id, key: `k${++keys}`, at: Date.now(), guest: true, actions: [{ name: "hello", amount: 1 }] }, room(1e9));
      await yes(a, id);
      await act(a, id, "win");
    };
    const merge = (id: string, from: string) => object(a).merge(id, { guest: from, add: true }, `m${++keys}`, room(1e9));
    const answers = () => rows(a, "SELECT external_id, studio FROM player ORDER BY number");

    await guest("guest_1");
    await merge("ann", "guest_1");
    expect(await answers()).toEqual([{ external_id: "ann", studio: 1 }]);
    expect((await outbox(a)).map((line) => JSON.parse(line.body as string).data.player)).toEqual(["ann"]);

    await act(a, "bob", "hello");
    tick();
    await guest("guest_2");
    await merge("bob", "guest_2");
    expect(await answers()).toContainEqual({ external_id: "bob", studio: 0 });
    // The guest's line went: bob never said yes.
    expect(await outbox(a)).toHaveLength(1);
  });

  it("goes when a test app starts again, and `studio_from` stays", async () => {
    const [a, b] = (await studio("Chess", "Cards")) as [App, App];
    const [testA, testB] = [(await createTestApp(env, actor(a.workspace), a)) as App, (await createTestApp(env, actor(a.workspace), b)) as App];
    await saved(testA, { rules: [rule("win", send(testB))], studio_from: [testB.id] });
    await act(testA, "ann", "hello");
    await yes(testA, "ann");
    await act(testA, "ann", "win");
    await object(testA).resetClock(room(1e9));
    expect(await rows(testA, "SELECT 1 FROM player")).toEqual([]);
    expect(await outbox(testA)).toEqual([]);
    expect(((await object(testA).setup()) as any).studio_from).toEqual([testB.id]);
  });
});

describe("PUT /v1/players/:id/studio", () => {
  async function keyOf(app: App) {
    const key = await secretFor(actor(app.workspace), app);
    return async (player: string, body: unknown) => {
      const res = await exports.default.fetch(`https://scoreroost.test/v1/players/${player}/studio`, { method: "PUT", headers: { Authorization: `Bearer ${key}` }, body: JSON.stringify(body) });
      return { status: res.status, body: (await res.json()) as any };
    };
  }

  it("keeps the answer for this app only, makes no player, and writes once", async () => {
    const [a, b] = (await studio("Chess", "Cards")) as [App, App];
    const [other] = (await studio("Chess")) as [App];
    await act(a, "ann", "hello");
    const [ours, theirs, outside] = [await keyOf(a), await keyOf(b), await keyOf(other)];
    expect(await ours("ann", { on: true })).toEqual({ status: 200, body: { studio: true } });
    const written = async () => (await rows(a, "SELECT rows_written FROM usage_day"))[0]!.rows_written;
    // The app counts each call of a key a moment after the answer: 2 rows, and none of the player's.
    const counted = (writes: number) => vi.waitFor(async () => expect(await rows(a, "SELECT sum(writes) AS writes FROM key_day")).toEqual([{ writes }]));
    await counted(1);
    const before = (await written()) as number;
    expect((await ours("ann", { on: true })).status).toBe(200);
    await counted(2);
    expect(await written()).toBe(before + 2);

    // Another app of the studio, and another workspace, do not have this player.
    for (const key of [theirs, outside]) expect(await key("ann", { on: false })).toMatchObject({ status: 404, body: { error: "no_player" } });
    expect(await rows(a, "SELECT studio FROM player")).toEqual([{ studio: 1 }]);
    expect(await rows(b, "SELECT 1 FROM player")).toEqual([]);

    for (const body of [{}, { on: 1 }, { on: true, app: b.id }]) expect((await ours("ann", body)).status).toBe(400);
  });
});

describe("a setup from our own pages", () => {
  // A sign-in goes by the real time.
  beforeEach(() => void vi.useRealTimers());

  it("names another app only for an owner or an admin", async () => {
    const [ann, bob] = [new Person("ann@scoreroost.test"), new Person("bob@scoreroost.test")];
    for (const person of [ann, bob]) {
      await person.signIn();
    }
    const api = async (who: Person, path: string, body: object) => {
      const res = await who.open(`/api/apps${path}`, { method: "POST", headers: { Origin: SITE, "Content-Type": "application/json", "Sec-Fetch-Mode": "cors" }, body: JSON.stringify(body) });
      return { status: res.status, body: (await res.json()) as any };
    };
    const { workspaces } = await (await ann.open("/api/apps")).json<Apps>();
    const workspace = workspaces[0]!.id;
    const [a, b] = [(await api(ann, "", { name: "Chess", workspace })).body.id as string, (await api(ann, "", { name: "Cards", workspace })).body.id as string];
    await env.DB.prepare(
      `INSERT INTO member (workspace, user, role, created)
       SELECT app.workspace, u.id, 'member', 1 FROM app, user u WHERE app.id = ? AND u.email = 'bob@scoreroost.test'`,
    )
      .bind(a)
      .run();

    const sends = { rules: [rule("win", { act: "x", amount: 1, app: b })] };
    expect(await api(bob, `/${a}/setup`, sends)).toMatchObject({ status: 403, body: { error: "not_allowed" } });
    expect((await api(bob, `/${a}/setup`, { rules: [rule("win", { act: "x", amount: 1 })] })).status).toBe(200);
    expect((await api(ann, `/${a}/setup`, sends)).body).toMatchObject({ saved: true });
  });
});
