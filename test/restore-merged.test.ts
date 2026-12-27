import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, expect, it, vi } from "vitest";
import { AppObject, appObject } from "../worker/app-object";
import { clean } from "../worker/app-object/clean";
import { exportPart } from "../worker/app-object/export";
import { type MergeInput, decide } from "../worker/app-object/merge";
import { copyOf } from "../worker/app-object/person";
import type { Store } from "../worker/app-object/store";
import type { App } from "../worker/apps";
import { DAY, dateOf } from "../worker/app-object/day";
import { backUp, backupsOf, restoreApp } from "../worker/backup";
import { deleteSave, erasePlayer } from "../worker/players";
import { restoreRules } from "../worker/restore-rules";
import { setup } from "../worker/schemas";
import { room } from "./room";

/*
 * A restore of a copy from before two players became one, and names after a restore: docs/RESTORE.md. All people are made up.
 * That such a merge gives the same as the one of then, over all tables, is in test/full-restore.test.ts.
 */

const LOTS = room(1e9);
const HOUR = 3_600_000;
const NOW = Date.parse("2027-01-06T12:00:00Z");
afterEach(() => (vi.useRealTimers(), vi.restoreAllMocks()));

let made = 0;
async function newApp(more: object = {}): Promise<App> {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  const id = `merged-${++made}`;
  await env.DB.batch([
    env.DB.prepare("INSERT INTO workspace (id, name, created) VALUES (?1, ?1, 0)").bind(id),
    env.DB.prepare("INSERT INTO app (id, workspace, name, jurisdiction, created) VALUES (?1, ?1, ?1, 'eu', 0)").bind(id),
  ]);
  const app: App = { id, workspace: id, name: id, jurisdiction: "eu", status: "live", room: LOTS, created: 0, test_of: null };
  await well(appObject(env, app).saveSetup(setup.parse({ boards: [{ key: "sum", title: "Sum", mode: "total" }, { key: "best", title: "Best", mode: "best" }, { key: "game", title: "Game", mode: "best", unchecked: true, most: 9, run_code: true, least_seconds: 1 }], names: { from: "everyone", number: "never" }, teams: { size: 5 }, ...more }), LOTS));
  return app;
}
const well = async (call: Promise<unknown>) => {
  const answer = (await call) as any;
  expect(answer?.refused).toBeUndefined();
  return answer;
};
const inside = <T>(app: App, run: (store: Store) => T) => runInDurableObject(appObject(env, app), ({ store }) => run(store));
const play = (app: App, player: string, score: number, more: object = {}) => well(appObject(env, app).record({ player, key: `result ${score}`, at: Date.now(), scores: ["sum", "best"].map((board) => ({ board, score })), ...more }, LOTS));
const name = (app: App, player: string, name: string) => appObject(env, app).look(player, undefined, Date.now(), LOTS, name);
const merge = (app: App, stays: string, guest: string, choice: Partial<MergeInput> = { add: true }) => well(appObject(env, app).merge(stays, { guest, any: true, ...choice } as MergeInput, `merge ${guest} ${Date.now()}`, LOTS));
/** Who is there, with the total and the best score. */
const scores = (app: App) =>
  inside(app, (store) => Object.fromEntries(store.all<{ id: string; sum: number | null; best: number | null }>("SELECT external_id AS id, (SELECT score FROM entry JOIN board ON board.id = abs(board) WHERE player = number AND key = 'sum') AS sum, (SELECT score FROM entry JOIN board ON board.id = abs(board) WHERE player = number AND key = 'best') AS best FROM player").map(({ id, sum, best }) => [id, [sum, best]])));
const later = (ms = HOUR) => vi.setSystemTime(Date.now() + ms);
const day = () => dateOf(NOW);
const signIn = (app: App, who: string, guest?: string) => well(appObject(env, app).signIn({ id: `pl_${who.padEnd(32, "x")}`, provider: "google", nonce: `nonce of ${who} ${Date.now()}`, ends: Date.now() + HOUR, server: false, ...(guest && { guest: { id: guest, ended: 0 } }) } as never, LOTS));
/** A copy, then what happens after it, then the restore. */
const restored = async (app: App, change: () => Promise<unknown>) => {
  await backUp(env, Date.now());
  later();
  await change();
  later();
  await restoreApp(env, app, day());
};

it("keeps what a guest did when they signed in after the copy, also at a second try, and in no file is their id beside the account", async () => {
  const app = await newApp();
  const guest = (await well(appObject(env, app).startGuest(LOTS))).player as string;
  await play(app, guest, 7);
  await name(app, guest, "Wrenna");
  await backUp(env, Date.now());
  later();
  const { player } = await signIn(app, "ann", guest);
  await play(app, player, 9);
  later();

  // The first try stops when the names are in, right before its last piece.
  const load = AppObject.prototype.restorePart;
  const spy = vi.spyOn(AppObject.prototype, "restorePart").mockImplementation(function (this: AppObject, lines, run) {
    if (lines.includes('{"sweep":true}')) throw new Error("made up");
    return load.call(this, lines, run);
  });
  await expect(restoreApp(env, app, day())).rejects.toThrow("made up");
  spy.mockRestore();
  await restoreApp(env, app, day());
  for (const again of [false, true]) {
    if (again) await restoreApp(env, app, day()); // And once more, when all of it is done.
    expect(await scores(app)).toEqual({ [player]: [7, 7] }); // The 9 came after the copy, and the developer can send it again.
    expect(await inside(app, (store) => store.all("SELECT name FROM player"))).toEqual([{ name: "Wrenna" }]);
    expect(await inside(app, (store) => [...store.kv.list({ prefix: "restore" })])).toEqual([]);
  }
  await play(app, player, 9);
  expect(await scores(app)).toEqual({ [player]: [16, 9] });
  expect(await inside(app, (store) => store.all("SELECT 1 FROM event_key WHERE key LIKE 'merge %'"))).toEqual([]);
  // The guest is gone, and an old event of theirs brings nobody back.
  expect(await appObject(env, app).record({ player: guest, key: "old", at: NOW, scores: [] }, LOTS)).toMatchObject({ refused: "deleted" });
  for (const { date } of await backupsOf(env, app.id)) {
    const text = await (await env.BACKUPS.get(`apps/${app.id}/${date}.jsonl`))!.text();
    expect(text).not.toMatch(/wrenna/i);
    expect(text.includes(guest) && text.includes(player), date).toBe(false);
    if (text.includes(player)) expect(text).toContain(`{"merged_of":"${player}"`);
  }
});

it("goes on after a stop between two merges, and counts neither twice", async () => {
  const app = await newApp();
  for (const [i, id] of ["a", "b", "c"].entries()) await play(app, id, 10 ** i);
  await backUp(env, Date.now());
  later();
  await merge(app, "c", "a");
  await merge(app, "c", "b");
  const load = AppObject.prototype.restorePart;
  const spy = vi.spyOn(AppObject.prototype, "restorePart").mockImplementation(async function (this: AppObject, lines, run) {
    if (!lines[0]?.startsWith('{"join":')) return load.call(this, lines, run);
    expect(lines).toHaveLength(2);
    await load.call(this, lines.slice(0, 1), run);
    throw new Error("made up");
  });
  await expect(restoreApp(env, app, day())).rejects.toThrow("made up");
  spy.mockRestore();
  expect(await scores(app)).toMatchObject({ b: [10, 10], c: [101, 100] });
  await restoreApp(env, app, day());
  expect(await scores(app)).toEqual({ c: [111, 100] });
});

it("brings nobody back who was deleted after the merge, by whichever id, or while the restore runs", async () => {
  const app = await newApp();
  for (const id of ["a guest", "account", "b guest", "kept", "c guest", "leaves"]) await play(app, id, id.length);
  await restored(app, async () => {
    await merge(app, "account", "a guest");
    await merge(app, "kept", "b guest");
    await merge(app, "leaves", "c guest");
    later();
    for (const id of ["account", "b guest"]) expect(await erasePlayer(env, app, id)).not.toHaveProperty("refused"); // The second one by an id that is gone already.
    const load = AppObject.prototype.restorePart;
    vi.spyOn(AppObject.prototype, "restorePart").mockImplementation(async function (this: AppObject, lines, run) {
      const said = await load.call(this, lines, run);
      if (lines[0]?.startsWith('{"join":')) await erasePlayer(env, app, "leaves", Date.now());
      return said;
    });
  });
  expect(await scores(app)).toEqual({ kept: [4, 4] });
  expect(await inside(app, (store) => store.all("SELECT into_hash = ? AS kept FROM merged", store.hash("kept")))).toEqual([{ kept: 1 }]);
});

it("gives a player who is only kept now what the guest had, and keeps them so", async () => {
  const app = await newApp();
  for (const id of ["guest", "account"]) await play(app, id, 5);
  await restored(app, async () => {
    await merge(app, "account", "guest");
    await well(appObject(env, app).restrict("account", true, LOTS));
  });
  expect(await scores(app)).toEqual({ account: [10, 5] });
  expect(await inside(app, (store) => store.all("SELECT restricted FROM player"))).toEqual([{ restricted: NOW + HOUR }]);
});

it("goes the way of then through a player between two, and by the last choice when that one is not in the copy", async () => {
  const [last, all] = [{ add: false, keep: "player" } as const, { a: [10, 10], b: [100, 100], guest: [1, 1] }];
  const app = await newApp();
  for (const [id, [score]] of Object.entries(all)) await play(app, id, score!);
  await restored(app, async () => {
    await merge(app, "a", "guest"); // Both at one moment.
    await merge(app, "b", "a", last);
  });
  expect(await scores(app)).toEqual({ b: [100, 100] });

  const other = await newApp();
  for (const id of ["guest", "b"] as const) await play(other, id, all[id][0]!);
  await restored(other, async () => {
    await play(other, "a", 10);
    await merge(other, "a", "guest");
    later();
    await merge(other, "b", "a", last);
  });
  expect(await scores(other)).toEqual({ b: [100, 100] }); // Not 101: nobody wanted these two added.
  expect(await inside(other, (store) => store.all("SELECT hash = ? AS guest, into_hash = ? AS a, player = (SELECT number FROM player) AS b FROM merged ORDER BY at", store.hash("guest"), store.hash("a")))).toEqual([{ guest: 1, a: 1, b: 1 }, { guest: 0, a: 0, b: 1 }]);
});

it("keeps apart who came anew by an id that was merged", async () => {
  const app = await newApp();
  for (const id of ["guest", "account"]) await play(app, id, 5);
  await restored(app, async () => {
    await merge(app, "account", "guest");
    later();
    await play(app, "guest", 3);
    await well(appObject(env, app).hide("guest", "public", LOTS));
  });
  expect(await scores(app)).toEqual({ account: [10, 5], guest: [null, null] });
  expect(await inside(app, (store) => store.all("SELECT hidden_dev FROM player ORDER BY external_id"))).toEqual([{ hidden_dev: 0 }, { hidden_dev: 1 }]);
});

// The copy has guest 500, account 1 and other 2. A step is a merge of the second into the first, a new score of 3, or a deletion.
type Step = ["merge", string, string] | ["play", string] | ["erase", string];
const again: [string, Step[], Record<string, number>][] = [
  ["into the same account", [["merge", "account", "guest"], ["play", "guest"], ["merge", "account", "guest"]], { account: 501, other: 2 }],
  ["into another account", [["merge", "account", "guest"], ["play", "guest"], ["merge", "other", "guest"]], { account: 501, other: 2 }],
  ["into where the first went by then", [["merge", "account", "guest"], ["merge", "other", "account"], ["play", "guest"], ["merge", "other", "guest"]], { other: 503 }],
  ["and take in the account that they went into", [["merge", "account", "guest"], ["play", "guest"], ["merge", "guest", "account"]], { guest: 501, other: 2 }],
  ["and take in somebody else", [["merge", "account", "guest"], ["play", "guest"], ["merge", "guest", "other"]], { account: 501, guest: 2 }],
  ["when two went into each other whom the copy does not have", [["play", "a"], ["merge", "a", "guest"], ["play", "b"], ["merge", "b", "a"], ["play", "a"], ["merge", "a", "b"]], { a: 500, account: 1, other: 2 }],
  ["after a deletion, so that nothing of before comes back", [["erase", "guest"], ["play", "guest"], ["merge", "account", "guest"]], { account: 1, other: 2 }],
  ["after the first account was deleted with all of theirs", [["merge", "account", "guest"], ["erase", "account"], ["play", "guest"], ["merge", "other", "guest"]], { other: 2 }],
  ["into an account that was deleted and came anew", [["erase", "account"], ["play", "account"], ["merge", "account", "guest"]], { account: 500, other: 2 }],
  ["and are deleted then", [["merge", "account", "guest"], ["play", "guest"], ["merge", "account", "guest"], ["play", "guest"], ["erase", "guest"]], { account: 1, other: 2 }],
];
it.each(again)("knows who is who when players come anew by an id that was merged, and go %s", async (_, steps, left) => {
  const app = await newApp();
  for (const [id, score] of [["guest", 500], ["account", 1], ["other", 2]] as const) await play(app, id, score);
  await restored(app, async () => {
    for (const [what, who, guest] of steps) {
      // As a sign-in does it, which also takes a guest in who is older than a deletion of the account.
      if (what === "merge") await inside(app, (store) => store.change(store.now(), () => expect(decide(store, who, { guest, any: true, add: true } as MergeInput, `merge ${guest} ${Date.now()}`, store.now(), store.all<{ number: number }>("SELECT number FROM player WHERE external_id = ?", who)[0]!.number)).toHaveProperty("hash")));
      else if (what === "play") await play(app, who, 3);
      else expect(await erasePlayer(env, app, who)).not.toHaveProperty("refused");
      later();
    }
  });
  const sums = async () => Object.fromEntries(Object.entries(await scores(app)).map(([id, [sum]]) => [id, sum]));
  expect(await sums()).toEqual(left);
  await restoreApp(env, app, day()); // The merges of then are all still known.
  expect(await sums()).toEqual(left);
});

it("runs the second merge of an id when the copy has the first", async () => {
  const app = await newApp();
  for (const [id, score] of [["guest", 500], ["account", 1], ["other", 2]] as const) await play(app, id, score);
  await merge(app, "account", "guest");
  later();
  await play(app, "guest", 3);
  await restored(app, () => merge(app, "other", "guest"));
  expect(await scores(app)).toEqual({ account: [501, 500], other: [5, 3] });
});

it("ends when a player went round with their sign-ins, and gives them all of it", async () => {
  const app = await newApp();
  const [object, ids] = [appObject(env, app), { google: `pl_${"g".repeat(32)}`, apple: `pl_${"a".repeat(32)}` }];
  const proof = (provider: keyof typeof ids) => ({ id: ids[provider], provider, nonce: `${provider} ${Date.now()} ${Math.random()}`, ends: Date.now() + HOUR, server: false }) as never;
  const join = async (stays: keyof typeof ids, goes: keyof typeof ids) => {
    const { code } = await well(object.linkCode(proof(stays), LOTS));
    await well(object.link(proof(goes), code, "this", LOTS));
    later();
  };
  for (const [provider, score] of [["google", 50], ["apple", 1]] as const) (await well(object.signIn(proof(provider), LOTS)), await play(app, ids[provider], score));
  await restored(app, async () => {
    await join("apple", "google");
    await well(object.unlink(proof("google"), ids.google));
    later();
    await well(object.signIn(proof("google"), LOTS));
    later();
    await join("google", "apple");
  });
  expect(await scores(app)).toEqual({ [ids.google]: [50, 50] });
});

it.each([["after the merge, and it stays away", "after", []], ["before the guest came, and theirs stays", "before", ["of the guest"]], ["not at all", "never", ["of the guest"]]])("takes a game save along that was deleted %s", async (_, when, left) => {
  const app = await newApp({ saves: {} });
  const object = appObject(env, app);
  const save = (id: string, data: string) => well(object.putSave({ id }, "main", { base: 0, data } as never, LOTS));
  const remove = async () => (later(), await well(deleteSave(env, app, { id: "account" }, "main")), later());
  for (const id of ["guest", "account"]) await play(app, id, 5);
  if (when === "before") await save("account", "old");
  await save("guest", "of the guest");
  if (when === "before") await remove();
  await restored(app, async () => {
    await merge(app, "account", "guest");
    if (when === "after") await remove();
  });
  expect((await inside(app, (store) => store.all<{ data: string }>("SELECT data FROM save"))).map(({ data }) => data)).toEqual(left);
});

it("counts a merge once that happened while the copy was written", async () => {
  const app = await newApp();
  for (const id of ["guest", "account"]) await play(app, id, 5);
  const [guest] = (await inside(app, (store) => exportPart(store, null, undefined, true).lines)).filter((line) => line.startsWith('{"player":"guest"'));
  later();
  await merge(app, "account", "guest");
  const lines = await inside(app, (store) => exportPart(store, null, undefined, true).lines);
  const at = lines.findIndex((line) => line.startsWith('{"player":'));
  await env.BACKUPS.put(`apps/${app.id}/${day()}.jsonl`, [...lines.slice(0, at), guest, ...lines.slice(at)].join("\n"));
  await restoreApp(env, app, day());
  expect(await scores(app)).toEqual({ account: [10, 5] });
});

it("keeps everybody who signed in and is there now, and takes their results again", async () => {
  const app = await newApp();
  await play(app, "other", 1);
  let player = "";
  await restored(app, async () => {
    ({ player } = await signIn(app, "ann"));
    await play(app, player, 8);
    await play(app, "late", 8); // Who is not signed in, as before.
  });
  expect(await scores(app)).toEqual({ other: [1, 1], [player]: [null, null] });
  expect(await inside(app, (store) => store.all("SELECT device, guest, secrets_ended, provider, last_day FROM player WHERE external_id = ?", player))).toEqual([{ device: 2, guest: 0, secrets_ended: 0, provider: "google", last_day: day() }]);
  await play(app, player, 8);
  await play(app, player, 8);
  expect(await scores(app)).toMatchObject({ [player]: [8, 8] });
});

it("leaves every name as it is now, with its number, its wait and what was refused", async () => {
  const app = await newApp({ names: { from: "everyone", number: "always" } });
  const object = appObject(env, app);
  for (const [id, first] of [["stays", "Quillon"], ["changes", "Larkin"], ["loses", "Ramona"], ["stops", "Zorblax"], ["bad", "Tamsin"], ["waits", "Orla"]] as const) (await play(app, id, 5), await name(app, id, first));
  await well(object.saveTeam("owls", "Red Foxes", LOTS));
  let before: object[] = [];
  const read = () =>
    inside(app, (store) => [
      ...store.all("SELECT external_id, no_name, name, name_at, name_key, name_tag, name_late, name_reported, name_changed, name_free, name_was, name_was_tag, name_was_late, name_was_until, name_day, name_tries, name_looks FROM player ORDER BY 1"),
      ...store.all("SELECT external_id, no_name, name, name_key, name_tag, name_late, name_reported FROM team"),
      ...store.all("SELECT name_check.*, NULL AS number, coalesce(player.external_id, team.external_id) AS of FROM name_check LEFT JOIN player ON team = 0 AND player.number = name_check.number LEFT JOIN team ON name_check.team = 1 AND team.number = name_check.number ORDER BY of, state, name_check.name_key"),
    ]);
  await restored(app, async () => {
    await well(object.look("changes", undefined, Date.now(), LOTS, "Wrenna", true));
    await well(object.look("loses", undefined, Date.now(), LOTS, null));
    await well(object.decideName("stops", "stop", LOTS));
    await well(object.decideName("bad", "refuse", LOTS, "Tamsin"));
    await well(object.saveSetup(setup.parse({ checks: { names: true } }), LOTS));
    await name(app, "waits", "Badling");
    before = await read();
    expect(JSON.stringify(before)).toMatch(/"state":"refused".*"state":"waiting"/);
  });
  expect(await read()).toEqual(before);
  expect(await name(app, "bad", "Tamsin")).toMatchObject({ refused: "bad_name", why: "word" });
  // A name that is kept for who had it is nobody else's either.
  await well(object.saveSetup(setup.parse({ names: { number: "never" }, checks: { names: false } }), LOTS));
  for (const taken of ["Quillon", "Larkin", "Wrenna"]) expect(await name(app, "bad", taken), taken).toMatchObject({ refused: "player_name_taken" });
});

it("brings back the names of a large app in pieces", async () => {
  const app = await newApp();
  const all = "FROM player WHERE name = 'Name ' || number AND name_tag = number";
  await inside(app, (store) => store.change(NOW, () => store.all("WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 3500) INSERT INTO player (number, external_id, handle, created, name, name_key, name_tag, name_at) SELECT i, 'p' || i, 'h' || i, ?, 'Name ' || i, 'name' || i, i, ? FROM n", NOW, NOW)));
  const calls = vi.spyOn(AppObject.prototype, "namesBack");
  await restored(app, async () => {});
  expect(calls.mock.calls.length).toBeGreaterThan(2); // The last one finds nothing.
  expect(await inside(app, (store) => store.all(`SELECT count(*) AS n ${all}`))).toEqual([{ n: 3500 }]);
});

it("comes back without names and without the merges since the copy when the app lost everything", async () => {
  const app = await newApp();
  for (const id of ["a", "b", "c", "account"]) await play(app, id, 5);
  await merge(app, "account", "a");
  await restored(app, async () => {
    await merge(app, "account", "b");
    await signIn(app, "ann");
    await name(app, "c", "Quillon");
    await appObject(env, app).wipe();
  });
  expect(await scores(app)).toEqual({ b: [5, 5], c: [5, 5], account: [10, 5] });
  expect(await inside(app, (store) => store.all("SELECT hash = ? AS a FROM merged", store.hash("a")))).toEqual([{ a: 1 }]); // The one that the copy knows.
});

it("says in the player's own copy that somebody was merged into them, and in no download into whom", async () => {
  const app = await newApp();
  for (const id of ["guest", "account"]) await play(app, id, 5);
  await merge(app, "account", "guest");
  await inside(app, (store) => {
    const hash = store.hash("guest");
    expect(copyOf(store, "account")).toMatchObject({ players_merged: [{ merged_at: new Date(NOW).toISOString() }] });
    expect(JSON.stringify(copyOf(store, "account"))).not.toContain(hash);
    expect(exportPart(store, null).lines.join()).not.toMatch(/merged_of/);
    expect(exportPart(store, null, undefined, true).lines.join()).toContain(hash);
    // It goes with the deleted list, after 60 days.
    const left = (days: number) => {
      store.change(NOW + days * DAY, () => store.all("UPDATE player SET last_day = ?", dateOf(NOW + days * DAY)));
      while (clean(store, NOW + days * DAY));
      return store.all("SELECT 1 FROM merged").length;
    };
    expect([left(59), left(61)]).toEqual([1, 0]);
  });
});

it("hashes nobody without a merge, and takes a later deletion for a real one", () => {
  const hash = vi.fn((id: string) => `#${id}`);
  const player = (id: string, more: object = {}) => JSON.stringify({ player: id, handle: id, first_event_at: new Date(1).toISOString(), last_day: null, ...more, entries: [] });
  const merged = (of: string, ...rows: [string, string, number][]) => JSON.stringify({ merged_of: of, merged: rows.map(([id, into, at]) => ({ hash: `#${id}`, into: `#${into}`, how: { add: true }, at, born: 1 })) });
  const plain = restoreRules(false, 100, hash);
  for (const line of [player("ann", { no_name: true }), merged("ann", ["old", "ann", 99])]) plain.see(line);
  plain.load(player("ann"));
  expect([hash.mock.calls.length, plain.comesBack("#old", 99), plain.joins()]).toEqual([0, false, []]);

  const rules = restoreRules(false, 100, hash);
  for (const line of [player("b"), merged("b", ["a", "b", 200], ["g", "a", 199], ["h", "b", 150], ["i", "b", 100])]) rules.see(line);
  expect([["a", 200], ["g", 199], ["h", 151], ["i", 100], ["x", 1]].map(([id, at]) => rules.comesBack(`#${id}`, at as number))).toEqual([true, true, false, true, false]);
  const [line] = rules.load(player("g", { signed_in: true, sign_ins: [], joins: 2, secrets_ended: 1, restricted_since: "x", passkeys: [{ id: "k" }] }));
  expect(JSON.parse(line!)).toEqual({ ...JSON.parse(player("g")), guest: true, passkeys: [] });
  for (const id of ["a", "h", "i"]) rules.load(player(id));
  expect(rules.joins().map((line) => JSON.parse(line).join).map(({ guest, player }) => [guest, player])).toEqual([["i", "b"], ["g", "a"], ["a", "b"]]);
  expect(rules.left().map((line) => JSON.parse(line).player)).toEqual(["b"]);
});
