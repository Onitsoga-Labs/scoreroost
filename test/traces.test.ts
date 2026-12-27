import { runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { randomBytes } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { appObject } from "../worker/app-object";
import { exportPart, restorePart } from "../worker/app-object/export";
import type { Store } from "../worker/app-object/store";
import { type Actor, addKey, createApp, hashOfKey, hintOf, keysOf } from "../worker/apps";
import { addCopyKey, copyKeysOf } from "../worker/copies";
import { guestOfSecret, addPublicKey, sealGuest } from "../worker/public-keys";
import { SITE, Person, secretFor } from "./agent";

/* What leaves a trace when somebody works with players' data, who may read what players wrote, and how a stolen secret is stopped. */

const DAY = 86_400_000;
const run = (query: string, ...values: unknown[]) => env.DB.prepare(query).bind(...values).run();
const ask = async (path: string, init: RequestInit = {}) => {
  const res = await exports.default.fetch(`${SITE}${path}`, init);
  const text = await res.text();
  return { status: res.status, text, body: (text.startsWith("{") && !text.includes("\n") ? JSON.parse(text) : null) as any };
};
const send = async (who: Person, method: string, path: string, body?: unknown) => {
  const res = await who.open(path, { method, headers: { Origin: SITE, "Content-Type": "application/json", "Sec-Fetch-Mode": "cors" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, text, body: (text.startsWith("{") && !text.includes("\n") ? JSON.parse(text) : null) as any };
};

const [ann, vic] = [new Person("ann@scoreroost.test"), new Person("vic@scoreroost.test", false)];
let who: Actor;
let app: { id: string };
let secret: string;
let publicKey: string;
let viewer: string;
const v1 = (method: string, path: string, body?: unknown, key = secret) =>
  ask(`/v1${path}`, { method, headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "Idempotency-Key": randomBytes(9).toString("hex") }, body: body === undefined ? undefined : JSON.stringify(body) });
const game = (method: string, path: string, key: string, body?: unknown) => ask(`/v1/public/${publicKey}${path}`, { method, headers: { Authorization: `Bearer ${key}` }, body: body === undefined ? undefined : JSON.stringify(body) });
const guest = async () => (await ask(`/v1/public/${publicKey}/players`, { method: "POST", body: "{}" })).body as { player: string; secret: string };
const inside = <T>(run: (store: Store) => T, id = app.id) => runInDurableObject(appObject(env, { id, jurisdiction: "eu" }), ({ store }) => run(store) as any) as Promise<T>;
const event = (player: string) => v1("POST", "/events", { player, occurred_at: new Date().toISOString(), scores: [{ board: "best", score: 5 }] });
const lines = async () => (await env.DB.prepare("SELECT what FROM trail WHERE workspace = ? ORDER BY id").bind(who.workspace).all<{ what: string }>()).results.map(({ what }) => what);

beforeAll(async () => {
  await ann.signIn();
  await vic.signIn();
  const { user, workspace } = (await env.DB.prepare("SELECT m.user, m.workspace FROM member m JOIN user u ON u.id = m.user WHERE u.email = 'ann@scoreroost.test'").first<{ user: string; workspace: string }>())!;
  who = { user, workspace, role: "owner" };
  viewer = (await env.DB.prepare("SELECT id FROM user WHERE email = 'vic@scoreroost.test'").first<string>("id"))!;
  await run("INSERT INTO member VALUES (?, ?, 'viewer', 1)", workspace, viewer);
  const made = (await createApp(env.DB, who, "Owl"))!;
  app = made;
  secret = await secretFor(who, made);
  publicKey = ((await addPublicKey(env.DB, who, made, { name: "game", origins: [] })) as { key: string }).key;
  expect((await v1("POST", "/setup", { boards: [{ key: "best", title: "Best", mode: "best" }], feedback: true, names: true })).text).toContain('"saved":true');
  expect((await event("p")).status).toBe(200);
  expect((await v1("POST", "/players/p/feedback", { kind: "bug", text: "The owl is stuck.", occurred_at: new Date().toISOString() })).status).toBeLessThan(300);
});

describe("a line in the changes", () => {
  it("stands for every file with players, whoever fetched it", async () => {
    const before = (await lines()).length;
    expect((await send(ann, "GET", `/api/apps/${app.id}/export`)).status).toBe(200);
    expect((await send(ann, "GET", `/api/studios/${who.workspace}/export`)).status).toBe(200);
    expect((await send(ann, "POST", `/api/apps/${app.id}/players/copy`, { player: "p" })).status).toBe(200);
    const copy = `sr_ck_${randomBytes(32).toString("base64url")}`;
    expect(await addCopyKey(env, who, { prefix: copy.slice(0, 12), hash: hashOfKey(copy) }, () => {})).toBe(null);
    expect((await v1("GET", "/studio/export", undefined, copy)).status).toBe(200);
    expect((await lines()).slice(before)).toEqual(["app.file", "studio.file", "player.copy (asked for)", "copy_key.add", "studio.fetch"]);
    const { body } = await send(ann, "GET", `/api/people/${who.workspace}/changes`);
    expect(body.lines[0]).toMatchObject({ by: "key", who: copy.slice(0, 12), what: "studio.fetch" });
    expect(JSON.stringify(body)).not.toContain(copy);
  });

  it("stands for each action on one player, and never names the player", async () => {
    await event("some-player");
    const before = (await lines()).length;
    const calls = [["entry", "remove-entry", { board: "best" }], ["hide", "hidden", { from: "everyone" }], ["new_device", "move-code", {}], ["name", "name", { decision: "stop" }], ["feedback", "feedback", { stop: true }], ["restrict", "restricted", { on: true }], ["end_secrets", "end-secrets", {}], ["delete", "delete", {}]] as const;
    for (const [, path, more] of calls) expect([path, (await send(ann, "POST", `/api/apps/${app.id}/players/${path}`, { player: "some-player", ...more })).status]).toEqual([path, 200]);
    expect((await lines()).slice(before)).toEqual(calls.map(([what]) => `player.${what} (asked for)`));
    expect(JSON.stringify(await lines())).not.toContain("some-player");
  });

  it("is not written for a viewer, who may not", async () => {
    const before = (await lines()).length;
    for (const [method, path] of [["GET", "export"], ["POST", "players/copy"], ["POST", "players/delete"], ["POST", "players/restricted"], ["POST", "players/end-secrets"]]) expect((await send(vic, method!, `/api/apps/${app.id}/${path}`, method === "POST" ? { player: "p" } : undefined)).status, path).toBe(403);
    expect((await lines()).length).toBe(before);
  });
});

describe("a file with everybody", () => {
  it("needs a sign-in of the last 10 minutes, and the copy of one player does not", async () => {
    await run("UPDATE session SET createdAt = ? WHERE userId = ?", new Date(Date.now() - 5 * DAY).toISOString(), who.user);
    for (const path of [`/api/apps/${app.id}/export`, `/api/apps/${app.id}/boards/best/csv`, `/api/apps/${app.id}/segments/rich/csv`, `/api/apps/${app.id}/events/csv`, `/api/studios/${who.workspace}/export`]) expect(await send(ann, "GET", path)).toMatchObject({ status: 403, body: { error: "sign_in_again" } });
    expect((await send(ann, "POST", `/api/apps/${app.id}/players/copy`, { player: "p" })).status).toBe(200);
    await run("UPDATE session SET createdAt = ? WHERE userId = ?", new Date().toISOString(), who.user);
  });
});

describe("what players wrote", () => {
  const both = async (person: Person) => [await send(person, "GET", `/api/apps/${app.id}/feedback`), await send(person, "POST", `/api/apps/${app.id}/players/find`, { player: "p" })] as const;
  const viewers = (messages: unknown, person = ann) => send(person, "PUT", `/api/studios/${who.workspace}/viewers`, { messages });

  it("is for owners, admins and members, and for viewers only where the studio turned it on", async () => {
    for (const read of await both(ann)) expect(read.text).toContain("The owl is stuck.");
    const [list, found] = await both(vic);
    expect([list.status, list.body.error, found.status]).toEqual([403, "not_allowed", 200]);
    expect(list.text + found.text).not.toContain("owl is stuck");
    expect((await send(vic, "GET", `/api/apps/${app.id}`)).body).toMatchObject({ feedback: 1, may: { messages: false } });
    expect((await viewers(true, vic)).status).toBe(403);
    expect((await viewers("yes")).status).toBe(400);

    expect((await viewers(true)).body).toEqual({ messages: true });
    await viewers(true); // The same again writes no second line.
    expect((await send(vic, "GET", "/api/apps")).body.workspaces[0]).toMatchObject({ viewer_messages: true, may: { messages: true, boards: false } });
    for (const read of await both(vic)) expect(read.text).toContain("The owl is stuck.");
    // A closing studio cannot turn it on, and can turn it off.
    await run("UPDATE workspace SET state = 'closing' WHERE id = ?", who.workspace);
    expect((await viewers(true)).status).toBe(403);
    expect((await both(ann))[0].text).toContain("The owl is stuck.");
    expect((await viewers(false)).body).toEqual({ messages: false });
    await run("UPDATE workspace SET state = 'active' WHERE id = ?", who.workspace);
    expect((await both(vic))[0].status).toBe(403);
    expect((await lines()).filter((what) => what.startsWith("studio.viewers"))).toEqual(["studio.viewers_on", "studio.viewers_off"]);
    expect((await send(new Person("no@scoreroost.test"), "PUT", `/api/studios/${who.workspace}/viewers`, { messages: true })).status).toBe(401);
  });
});

describe("what a secret key did", () => {
  it("is counted by kind and day, without a player, and only when it was answered", async () => {
    const key = `sr_sk_${randomBytes(32).toString("base64url")}`;
    await addKey(env.DB, who, app as any, { name: "second", prefix: key.slice(0, 12), hash: hashOfKey(key) });
    await event("counted-player");
    expect((await v1("GET", "/players/counted-player", undefined, key)).status).toBe(200);
    expect((await v1("GET", "/boards/best/top", undefined, key)).status).toBe(200);
    expect((await v1("GET", "/boards/best/view", undefined, key)).status).toBe(200);
    expect((await v1("PUT", "/players/counted-player/hidden", { from: "everyone" }, key)).status).toBe(200);
    expect((await v1("DELETE", `/players/counted-player?occurred_at=${new Date().toISOString()}`, undefined, key)).status).toBe(200);
    expect((await v1("GET", "/players/nobody", undefined, key)).status).toBe(404);
    const day = new Date().toISOString().slice(0, 10);
    const mine = async () => (await send(vic, "GET", `/api/apps/${app.id}/keys/use`)).body.days.filter((line: any) => line.key === key.slice(0, 12));
    await vi.waitFor(async () => expect(await mine()).toEqual([{ day, key: key.slice(0, 12), reads: 1, lists: 2, writes: 1, deletions: 1, refused: 0 }]));
    expect(await inside((store) => JSON.stringify(store.all("SELECT * FROM key_day")))).not.toContain("counted-player");
    expect((await send(new Person("else@scoreroost.test"), "GET", `/api/apps/${app.id}/keys/use`)).status).toBe(401);
  });

  it("shows a hint for a key that is old or that nobody uses, and never stops one", async () => {
    const now = Date.now();
    expect(hintOf({ created: now - 366 * DAY, last_used: now }, now)).toEqual({ hint: "old" });
    expect(hintOf({ created: now - 366 * DAY, last_used: null }, now)).toEqual({ hint: "unused" });
    expect(hintOf({ created: now - 100 * DAY, last_used: now - 91 * DAY }, now)).toEqual({ hint: "unused" });
    expect(hintOf({ created: now - 89 * DAY, last_used: null }, now)).toEqual({});
    await run("UPDATE api_key SET created = ? WHERE app = ? AND name = 'server'", now - 400 * DAY, app.id);
    expect((await keysOf(env.DB, app as any)).map(({ name, hint, works }) => [name, hint, works])).toEqual([["server", "old", true], ["second", undefined, true]]);
    await run("UPDATE copy_key SET created = 1, last_used = NULL");
    expect(await copyKeysOf(env.DB, who.workspace)).toMatchObject([{ hint: "unused" }]);
  });
});

describe("a stolen player secret", () => {
  const end = (player: string) => v1("POST", `/players/${player}/end-secrets`, {});

  it("stops on every device, with the codes that the thief may have made, and a code from the server brings the player back", async () => {
    const mine = await guest();
    const other = await guest();
    const code = (await game("POST", "/move-code", mine.secret, {})).body.code;
    expect(code).toBeTruthy();
    const recovery = (await v1("POST", `/players/${mine.player}/move-code`, { kind: "recovery" })).body.code;
    expect((await end(mine.player)).body).toEqual({ ended: true });
    for (const [method, path] of [["GET", "/player"], ["POST", "/move-code"], ["POST", "/player-tokens"], ["DELETE", "/player"]]) expect((await game(method!, path!, mine.secret, method === "POST" ? {} : undefined)).body.error, path).toBe("bad_player_secret");
    expect((await ask(`/v1/public/${publicKey}/moves`, { method: "POST", body: JSON.stringify({ code }) })).status).not.toBe(200);
    expect((await game("GET", "/player", other.secret)).status).toBe(200);
    const back = (await ask(`/v1/public/${publicKey}/moves`, { method: "POST", body: JSON.stringify({ code: recovery }) })).body;
    expect(back.player).toBe(mine.player);
    expect((await game("GET", "/player", back.secret)).body.player).toBe(mine.player);
    expect((await game("GET", "/player", mine.secret)).status).toBe(401);
    // Again: the new one stops too.
    expect((await end(mine.player)).body).toEqual({ ended: true });
    expect((await game("GET", "/player", back.secret)).status).toBe(401);
  });

  it("says that a player of the server has none, and that an unknown player is not there", async () => {
    expect((await end("p")).body).toEqual({ ended: false });
    expect((await end("nobody")).body.error).toBe("no_player");
    expect((await v1("POST", "/players/p/end-secrets", { player: "x" })).status).toBe(400);
  });

  it("stays stopped after a restore, and the secret of a restore from before the number works", async () => {
    const mine = await guest();
    await end(mine.player);
    const text = await inside((store) => {
      const all: string[] = [];
      for (let next: string | null = null; ; ) {
        const piece: { lines: string[]; next: string | null } = exportPart(store, next);
        all.push(...piece.lines);
        if ((next = piece.next) === null) return all;
      }
    });
    const line = text.find((one) => one.includes(mine.player))!;
    expect(JSON.parse(line)).toMatchObject({ secrets_ended: 1 });
    const fresh = await createApp(env.DB, who, "Restored");
    const numbers = await inside((store) => {
      restorePart(store, text, store.now());
      return store.all<{ secrets_ended: number }>("SELECT secrets_ended FROM player WHERE external_id = ?", mine.player);
    }, fresh!.id);
    expect(numbers).toEqual([{ secrets_ended: 1 }]);
  });

  it("is ended for the whole copy by a new key", async () => {
    const [id, { PLAYER_SECRET_KEY }] = ["an-app", env];
    const before = sealGuest(id, "g");
    expect(guestOfSecret(id, before)).toBe("g");
    try {
      Object.assign(env, { PLAYER_SECRET_KEY: "new key ".repeat(5) });
      expect(guestOfSecret(id, before)).toBe(null);
      const after = sealGuest(id, "g", 2);
      expect(guestOfSecret(id, after)).toEqual({ id: "g", ended: 2 });
      Object.assign(env, { PLAYER_SECRET_KEY: "other key ".repeat(4) });
      expect(guestOfSecret(id, after)).toBe(null);
    } finally {
      Object.assign(env, { PLAYER_SECRET_KEY });
    }
    expect(guestOfSecret(id, before)).toBe("g");
  });
});
