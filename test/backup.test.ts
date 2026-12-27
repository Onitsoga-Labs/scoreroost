import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import { AppObject, appObject } from "../worker/app-object";
import { listBoards } from "../worker/app-object/board";
import { exportPart } from "../worker/app-object/export";
import { stepOf } from "../worker/app-object/schema";
import type { GameEvent } from "../worker/app-object/score";
import { DAY, dateOf } from "../worker/app-object/store";
import type { App } from "../worker/apps";
import { RESTORE_OF, backUp, backupsOf, finishRestores, forgetBackups, halfRestored, restoreApp } from "../worker/backup";
import { deleteApp } from "../worker/deletion";
import { runJob } from "../worker/jobs";
import { erasePlayer } from "../worker/players";
import { board as boardInput, setup } from "../worker/schemas";
import { copyUsage } from "../worker/usage";
import { backupState } from "../worker/watch";
import { room } from "./room";

const LOTS = room(1e9);
const HOUR = 3_600_000;
const today = () => dateOf(Date.now());
const ago = (days: number) => dateOf(Date.now() - days * DAY);

async function newApp(name: string): Promise<App> {
  await env.DB.batch([
    env.DB.prepare("INSERT INTO workspace (id, name, created) VALUES (?, ?, 0)").bind(name, name),
    env.DB.prepare("INSERT INTO app (id, workspace, name, jurisdiction, created) VALUES (?, ?, ?, 'eu', 0)").bind(name, name, name),
  ]);
  return { id: name, workspace: name, name, jurisdiction: "eu", status: "live", room: LOTS, created: 0, test_of: null };
}
const status = (app: App) => env.DB.prepare("SELECT status FROM app WHERE id = ?").bind(app.id).first("status");
const file = async (app: App, name = today()) => (await env.BACKUPS.get(`apps/${app.id}/${name}.jsonl`))!.text();
const dates = async (app: App) => (await backupsOf(env, app.id)).map((copy) => copy.date);
const rows = <Row = Record<string, unknown>>(app: App, query: string) => runInDurableObject(appObject(env, app), (object) => object.store.all(query) as Row[]);
const names = async (app: App) => (await rows<{ external_id: string }>(app, "SELECT external_id FROM player ORDER BY number")).map((row) => row.external_id);
const plain = <Value>(value: Value): Value => JSON.parse(JSON.stringify(value)); // What a call to an object returns carries more than data.

const WIDE = { opens_before: 10080, closes_after: 10080 };
const BOARDS = [
  { key: "daily", mode: "first", period: "day", segment: true, ...WIDE },
  { key: "race", mode: "best", ties: "tiebreak", segment: true },
  { key: "fastest", mode: "best", order: "low", period: "week", ties: "tiebreak", tiebreak_order: "high", ...WIDE },
  { key: "rank", mode: "latest", list_from: 10, buckets: true },
  { key: "row", mode: "latest", period: "day", one_period: true, ...WIDE },
  { key: "run", mode: "best", period: "week", one_period: true, ...WIDE },
  { key: "tries", mode: "first", order: "low", list_from: 50, buckets: true, segment: true },
  { key: "sum", mode: "total", period: "month", ties: "tiebreak", segment: true, public: true, ...WIDE },
  { key: "season", mode: "total", order: "low", period: "season", season_start: ago(20), season_days: 7, ...WIDE },
  { key: "closed", mode: "best", period: "month", archived: true, ...WIDE },
].map((settings) => boardInput.parse({ title: `Board ${settings.key}`, ...settings }));

/** The same numbers in every run, so that a failure can be looked at again. */
function dice(seed: number) {
  return (below: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % below;
  };
}

/** Boards of each kind, and events with many equal scores, a few large ones, segments and looks. */
async function play(app: App, seed: number, players = 30, events = 250) {
  const object = appObject(env, app);
  await object.saveBoards(BOARDS, false, room(1e9));
  const roll = dice(seed);
  const sent: GameEvent[] = [];
  for (let i = 0; i < events; i++) {
    const event: GameEvent = {
      player: `p:${roll(players)}`,
      key: `e${seed}:${i}`,
      at: Date.now() - roll(6 * 24) * HOUR,
      segment: [undefined, "PT", "ES"][roll(3)],
      look: roll(5) ? undefined : { avatar: roll(9) },
      scores: [...new Set([roll(BOARDS.length), roll(BOARDS.length), roll(BOARDS.length)])].map((board) => ({
        board: BOARDS[board]!.key,
        score: roll(8) ? roll(60) : 1000 + roll(100_000),
        tiebreak: roll(4) ? roll(5) : 1000 + roll(9000),
        version: roll(50),
        show: roll(3) ? undefined : { hat: roll(4) },
      })),
    };
    sent.push(event);
    await object.record(event, LOTS);
  }
  return sent;
}

/** Everything that a developer or a player can read, and what is under it. */
async function picture(app: App) {
  const object = appObject(env, app);
  const all = await runInDurableObject(object, ({ store }) => ({
    boards: listBoards(store),
    players: store.all("SELECT external_id, handle, look_json, look_at, created, last_day FROM player ORDER BY number"),
    entries: store.all(
      `SELECT external_id, key, period, segment, score, tiebreak, version, show_json, occurred FROM entry
       JOIN player ON number = player JOIN board ON board.id = board ORDER BY external_id, key, period`,
    ),
    keys: store.all("SELECT external_id, key, received FROM event_key JOIN player ON number = player ORDER BY external_id, key"),
    tally: store.all("SELECT * FROM tally ORDER BY board, period, segment, step"),
    ties: store.all("SELECT * FROM tally_tie ORDER BY board, period, segment, score, step"),
  }));
  const reads: unknown[] = [];
  const ids = all.players.map((player) => player.external_id as string);
  for (const board of all.boards) {
    const periods = [...new Set(all.entries.filter((entry) => entry.key === board.key).map((entry) => entry.period as string))].sort();
    const parts: (string[] | undefined)[] = periods.map((period) => (period ? [period] : undefined));
    if (board.one_period) parts.push(periods.slice(-4));
    for (const period of parts) {
      for (const segment of board.segment ? [undefined, "PT", "ES"] : [undefined]) {
        const asked = { period, segment };
        reads.push(await object.top(board.key, asked, 10_000));
        for (const id of ids.slice(0, 6)) reads.push(await object.view(board.key, asked, id));
        if (board.buckets) reads.push(await object.buckets(board.key, asked));
      }
    }
  }
  return plain({ ...all, reads });
}

/** The tallies must always equal a fresh count of the entries. */
async function checkTallies(app: App) {
  await runInDurableObject(appObject(env, app), ({ store }) => {
    const boards = listBoards(store);
    const ids = store.all<{ id: number; key: string }>("SELECT id, key FROM board");
    const fresh = new Map<string, number>();
    for (const entry of store.all<{ board: number; period: string; segment: string | null; score: number; tiebreak: number }>("SELECT * FROM entry")) {
      const board = boards.find((b) => b.key === ids.find((id) => id.id === entry.board)!.key)!;
      for (const segment of entry.segment ? ["", entry.segment] : [""]) {
        const add = (...key: unknown[]) => fresh.set(key.join("|"), (fresh.get(key.join("|")) ?? 0) + 1);
        add(entry.board, entry.period, segment, stepOf(entry.score, board.buckets).step);
        if (board.ties === "tiebreak") add(entry.board, entry.period, segment, entry.score, stepOf(entry.tiebreak).step, "tie");
      }
    }
    const kept = new Map<string, number>();
    for (const r of store.all("SELECT * FROM tally")) kept.set([r.board, r.period, r.segment, r.step].join("|"), r.count as number);
    for (const r of store.all("SELECT * FROM tally_tie")) kept.set([r.board, r.period, r.segment, r.score, r.step, "tie"].join("|"), r.count as number);
    expect(Object.fromEntries([...kept].sort())).toEqual(Object.fromEntries([...fresh].sort()));
  });
}

/** A line that fits, but not into the app, so that a restore stops after it emptied the app. */
const STOPS = '{"open_period":{"board":"nowhere","period":"2026-01-01"}}';
const stopAt = async (app: App, good: string, lines: number) => env.BACKUPS.put(`apps/${app.id}/${today()}.jsonl`, `${good.trimEnd().split("\n").slice(0, lines).join("\n")}\n${STOPS}`);
const marksOf = async (app: App) => (await env.BACKUPS.list({ prefix: `apps/${app.id}/` })).objects.filter(({ key }) => key.endsWith(".unfinished")).length;

const one = (app: App, player: string, key = `${player}:1`, at = Date.now()) =>
  appObject(env, app).record({ player, key, at, scores: [{ board: "race", score: 5, tiebreak: 1 }] }, LOTS);
const copyUsageOf = (app: App) => runInDurableObject(appObject(env, app), (object) => copyUsage(env.DB, app.id, object.store));
const small = async (app: App, ...players: string[]) => {
  await appObject(env, app).saveBoards([BOARDS[1]!], false, room(1e9));
  for (const player of players) await one(app, player);
};

describe("a restore", () => {
  it("brings back every board, place and player, and a resend still counts once", async () => {
    const app = await newApp("whole");
    const sent = await play(app, 7);
    const before = await picture(app);
    expect(before.players.length).toBeGreaterThan(20);
    expect(before.ties.length).toBeGreaterThan(20);
    const [used] = await appObject(env, app).usage(1);

    await backUp(env, Date.now());
    await appObject(env, app).wipe();
    expect(await names(app)).toEqual([]);
    expect(await restoreApp(env, app, today())).toEqual({ players: before.players.length });

    // Nothing was left to say which boards were still public, so none of them is.
    const closed = before.boards.map((board) => ({ ...board, public: false }));
    expect(await picture(app)).toEqual({ ...before, boards: closed });
    await checkTallies(app);
    for (const event of sent.slice(-20)) expect(await appObject(env, app).record(event, LOTS)).toEqual({ duplicate: true });
    const [after] = await appObject(env, app).usage(1);
    expect(after!.events).toBe(used!.events);
    expect(after!.month_players).toBe(used!.month_players);
    expect(await status(app)).toBe("live");
  });

  it("gets the same from many small pieces as from one large one", async () => {
    const app = await newApp("pieces");
    await play(app, 11, 8, 80);
    const read = (bytes: number, players: number) =>
      runInDurableObject(appObject(env, app), ({ store }) => {
        const lines: string[] = [];
        let next: string | null = null;
        let pieces = 0;
        do {
          const part: { lines: string[]; next: string | null } = exportPart(store, next, { bytes, players, keys: 3, deleted: 1 });
          lines.push(...part.lines);
          next = part.next;
          pieces++;
        } while (next !== null);
        return { lines, pieces };
      });
    const large = await read(1e9, 1e6);
    const many = await read(1, 1);
    const few = await read(2000, 3);
    expect(large.pieces).toBe(1);
    expect(many.pieces).toBeGreaterThan(20);
    expect(many.lines).toEqual(large.lines);
    expect(few.lines).toEqual(large.lines);
    expect(large.lines.filter((line) => line.startsWith('{"keys_of"')).length).toBeGreaterThan(8);
    expect(large.lines.at(-1)).toMatch(/^\{"usage"/);
  });

  it("fills an archived board again, keeps who may read it, and takes a copy from before the new settings", async () => {
    const app = await newApp("closed");
    const object = appObject(env, app);
    const [board] = [BOARDS.find(({ key }) => key === "sum")!];
    await object.saveBoards([board], false, room(1e9));
    await object.record({ player: "a", key: "1", at: Date.now(), scores: [{ board: "sum", score: 5, tiebreak: 1 }] }, LOTS);
    await object.saveBoards([{ ...board, archived: true }], false, room(1e9));
    const before = await picture(app);
    const copy = [...(await object.exportPart(null)).lines];
    await object.wipe();
    await object.restorePart(copy);
    expect(await picture(app)).toEqual(before);
    expect(before.boards[0]).toMatchObject({ public: true, archived: true });

    const { season_start, season_days, public: _, archived, ...old } = JSON.parse(copy[0]!).board;
    await object.wipe();
    await object.restorePart([JSON.stringify({ board: old }), ...copy.slice(1)]);
    expect((await picture(app)).boards[0]).toMatchObject({ public: false, archived: false, season_start: null, season_days: null });
  });

  it("never opens a board to the public again that was closed after the copy", async () => {
    const app = await newApp("private-again");
    const object = appObject(env, app);
    const two = ["one", "two"].map((key) => ({ ...BOARDS[0]!, key, title: key, public: true }));
    await object.saveBoards(two, false, room(1e9));
    await env.BACKUPS.put(`apps/${app.id}/${today()}.jsonl`, (await object.exportPart(null)).lines.join("\n"));
    await object.saveBoards([{ ...two[0]!, public: false }], false, room(1e9));
    await restoreApp(env, app, today());
    expect((await object.boards()).map(({ key, public: open }) => [key, open])).toEqual([["one", false], ["two", true]]);
  });

  it("sends no value and no call that is too large, however much stands now", async () => {
    const app = await newApp("large-restore");
    await small(app, "stays");
    await backUp(env, Date.now());
    // Two years with 100 names of actions a day, and more players with a mark than one call takes.
    await runInDurableObject(appObject(env, app), ({ store }) => {
      const actions = JSON.stringify(Array.from({ length: 100 }, (_, i) => [`action-with-a-long-name-${String(i).padStart(8, "0")}`, 1000 + i, 10]));
      store.all("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 740) INSERT INTO usage_day (day, events, actions_json) SELECT date('now', '-' || CAST(i AS INTEGER) || ' days'), i, ? FROM n", actions);
      store.all("WITH RECURSIVE n(i) AS (SELECT 100 UNION ALL SELECT i + 1 FROM n WHERE i < 6099) INSERT INTO player (number, external_id, handle, created, no_segments) SELECT i, 'p' || CAST(i AS INTEGER), 'h' || CAST(i AS INTEGER), 1, 1 FROM n");
    });
    const values: number[] = [];
    const prepare = env.DB.prepare.bind(env.DB);
    vi.spyOn(env.DB, "prepare").mockImplementation((query) => {
      const statement = prepare(query);
      const bind = statement.bind.bind(statement);
      statement.bind = (...sent) => (values.push(...sent.map((value) => (typeof value === "string" ? value.length : 0))), bind(...sent));
      return statement;
    });
    const checked = vi.spyOn(AppObject.prototype, "checkPart");
    try {
      await restoreApp(env, app, today());
      expect(Math.max(...values)).toBeLessThan(2_000_000);
      expect(Math.max(...checked.mock.calls.map(([lines]) => lines.length))).toBe(5000);
    } finally {
      vi.restoreAllMocks();
    }
    expect(await env.DB.prepare("SELECT count(*) AS days, max(events) AS most FROM usage_day WHERE app = ? AND day < ?").bind(app.id, today()).first()).toEqual({ days: 740, most: 740 });
    expect((await rows(app, "SELECT day FROM usage_day WHERE events > 0")).length).toBeGreaterThanOrEqual(740);
  });

  it("changes nothing when the same piece is loaded twice", async () => {
    const app = await newApp("twice");
    await play(app, 13, 10, 80);
    const before = await picture(app);
    const { lines, next } = await appObject(env, app).exportPart(null);
    expect(next).toBeNull();
    const copy = [...lines];
    await appObject(env, app).wipe();
    for (let run = 0; run < 2; run++) {
      expect(await appObject(env, app).restorePart(copy)).toEqual({ players: before.players.length });
      expect(await picture(app)).toEqual(before);
    }
    await checkTallies(app);
  });

  it("leaves out whoever was deleted after the copy, whichever list knows of it", async () => {
    const app = await newApp("gone");
    const object = appObject(env, app);
    await small(app, "both", "object-only", "d1-only", "stays", "back");
    // Deleted before the copy and back again: they are in it.
    await erasePlayer(env, app, "back", Date.now());
    await new Promise((done) => setTimeout(done, 5));
    await one(app, "back", "back:2");
    // Their deletion names a moment before their newest entry.
    await one(app, "old-moment", "om:1", Date.now() - 2 * DAY);
    await object.saveBoards([BOARDS[0]!], false, room(1e9));
    await object.record({ player: "old-moment", key: "om:2", at: Date.now(), scores: [{ board: "daily", score: 1 }] }, LOTS);
    await backUp(env, Date.now());

    await erasePlayer(env, app, "both", Date.now());
    await object.erase("object-only", Date.now(), LOTS);
    await erasePlayer(env, app, "old-moment", Date.now() - DAY);
    const hash = await runInDurableObject(object, ({ store }) => store.hash("d1-only"));
    await env.DB.prepare("INSERT INTO deleted_player (app, hash, at, received) VALUES (?, ?, ?, ?)").bind(app.id, hash, Date.now(), Date.now()).run();

    expect(await restoreApp(env, app, today())).toEqual({ players: 2 });
    expect(await names(app)).toEqual(["stays", "back"]);
    for (const table of ["entry", "event_key"]) expect((await rows(app, `SELECT DISTINCT player FROM ${table}`)).length).toBe(2);
    await checkTallies(app);
    // Both lists know all of them now, and a late event brings nobody back.
    expect((await rows(app, "SELECT hash FROM deleted")).length).toBe(5);
    expect((await env.DB.prepare("SELECT hash FROM deleted_player WHERE app = ?").bind(app.id).all()).results.length).toBe(5);
    expect(await one(app, "object-only", "late", Date.now() - HOUR)).toEqual({ refused: "deleted" });
  });

  it("removes a player who is deleted while it runs", async () => {
    const app = await newApp("sweep");
    await small(app, "a", "b");
    const object = appObject(env, app);
    const hash = await runInDurableObject(object, ({ store }) => store.hash("a"));
    await object.restorePart([JSON.stringify({ deleted: { hash, at: Date.now(), received: Date.now() } }), '{"sweep":true}']);
    expect(await names(app)).toEqual(["b"]);
    await checkTallies(app);
  });

  it("removes a player whose deletion reached only D1 while it ran", async () => {
    const app = await newApp("late-line");
    await small(app, "a", "b");
    await backUp(env, Date.now());
    const hash = await runInDurableObject(appObject(env, app), ({ store }) => store.hash("a"));
    const load = AppObject.prototype.restorePart;
    let there = 0;
    const loads = vi.spyOn(AppObject.prototype, "restorePart").mockImplementation(async function (this: AppObject, ...given) {
      const said = await load.apply(this, given);
      if (said.players && !there++) await env.DB.prepare("INSERT INTO deleted_player (app, hash, at, received) VALUES (?, ?, ?3, ?3)").bind(app.id, hash, Date.now()).run();
      return said;
    });
    await restoreApp(env, app, today());
    loads.mockRestore();
    expect(there).toBe(1);
    expect(await names(app)).toEqual(["b"]);
    await checkTallies(app);
  });

  it("works the second time when it stopped half way", async () => {
    const app = await newApp("half");
    await appObject(env, app).saveBoards([BOARDS[1]!], false, room(1e9));
    // More lines than one call takes: each player has two.
    await runInDurableObject(appObject(env, app), async (object) => {
      for (let i = 0; i < 1250; i++) await object.record({ player: `secret-player-${i}`, key: `${i}`, at: Date.now(), scores: [{ board: "race", score: i % 60, tiebreak: 1 }] }, LOTS);
    });
    const before = await picture(app);
    await backUp(env, Date.now());
    const good = await file(app);
    expect(good.split("\n").length).toBeGreaterThan(2500);
    await stopAt(app, good, 2400);

    const error = await restoreApp(env, app, today()).then(
      () => null,
      (e: Error) => e.message,
    );
    expect(error).toContain("a board that it does not have");
    expect(error).not.toContain("secret-player");
    const loaded = (await names(app)).length;
    expect(loaded).toBeGreaterThan(0);
    expect(loaded).toBeLessThan(1250);
    expect(await status(app)).toBe("restoring"); // It takes nothing while it is half loaded.

    await env.BACKUPS.put(`apps/half/${today()}.jsonl`, good);
    // A run may make 10,000 calls, so a call takes many lines.
    const checks = vi.spyOn(AppObject.prototype, "checkPart");
    const loads = vi.spyOn(AppObject.prototype, "restorePart");
    try {
      expect(await restoreApp(env, app, today())).toEqual({ players: 1250 });
      expect(checks.mock.calls[0]![0]).toHaveLength(2000);
      expect(loads.mock.calls.filter(([lines]) => lines.some((line) => /^\{"(player|keys_of)"/.test(line)))).toHaveLength(2);
    } finally {
      vi.restoreAllMocks();
    }
    expect(await picture(app)).toEqual(before);
    expect(await status(app)).toBe("live");
  });

  it("changes nothing for a copy with a line that is damaged or that it does not know", async () => {
    const app = await newApp("newer");
    await small(app, "p-kept");
    await backUp(env, Date.now());
    const good = await file(app);
    await one(app, "p-later");
    // The last line is broken off, or is of a kind that a later version writes.
    for (const bad of [good.trimEnd().slice(0, -5), `${good}{"save":{"player":"p-kept"}}`]) {
      await env.BACKUPS.put(`apps/newer/${today()}.jsonl`, bad);
      const error = await restoreApp(env, app, today()).catch((e: Error) => e.message);
      expect(error).toContain("a line that does not fit");
      expect(error).not.toContain("p-kept");
      expect([await names(app), await status(app), await halfRestored(env, app), await dates(app)]).toEqual([["p-kept", "p-later"], "live", false, [today()]]);
    }
  });

  it("keeps a webhook removed that somebody removed between two tries, also when the second try stops too", async () => {
    const app = await newApp("leak");
    const object = appObject(env, app);
    await small(app, "u1");
    const hook = async (path: string) => ((await object.saveWebhook({ url: `https://game.example/${path}`, events: ["goal.done"], off: false }, room(1e9))) as { id: string }).id;
    await hook("stays");
    const leak = await hook("leak");
    await backUp(env, Date.now());
    const good = await file(app);
    await stopAt(app, good, 8);
    await expect(restoreApp(env, app, today())).rejects.toThrow("does not have");
    expect(await object.removeWebhook(leak)).toEqual({ removed: true });
    await expect(restoreApp(env, app, today())).rejects.toThrow("does not have");
    await object.wipe(); // As when the second try stopped right after it emptied the app.
    await env.BACKUPS.put(`apps/leak/${today()}.jsonl`, good);
    await restoreApp(env, app, today());
    expect(await rows(app, "SELECT url, off FROM endpoint")).toEqual([{ url: "https://game.example/stays", off: null }]);
  });

  it("saves a new copy when the app is live, also with an old mark, and leaves no mark", async () => {
    const app = await newApp("old-mark");
    await small(app, "a");
    await backUp(env, Date.now());
    const good = await file(app);
    for (const name of ["01", "02"]) for (const [end, text] of [[".jsonl", good], [".unfinished", ""]]) await env.BACKUPS.put(`apps/old-mark/before-restore-${ago(3)}T01-02-03-0${name}Z${end}`, text!);
    await one(app, "since");
    await restoreApp(env, app, today());
    expect([await names(app), await marksOf(app), await status(app)]).toEqual([["a"], 0, "live"]);
    const newest = (await dates(app)).filter((name) => name.startsWith("before")).sort().at(-1)!;
    expect(await file(app, newest)).toContain('"since"');
  });

  it("gives way when another restore began, or the app went live, while it saved its copy", async () => {
    const app = await newApp("overlap");
    await small(app, "a");
    await backUp(env, Date.now());
    await one(app, "since");
    const put = env.BACKUPS.put.bind(env.BACKUPS);
    const other = `apps/overlap/before-restore-${today()}T00-00-00-000Z`;
    for (const meanwhile of [
      async () => void (await put(`${other}.unfinished`, "[]")),
      async () => void (await env.DB.prepare("UPDATE app SET status = 'live' WHERE id = 'overlap'").run()),
    ]) {
      const spy = vi.spyOn(env.BACKUPS, "put").mockImplementation((async (key: string, value: string) => {
        const done = await put(key, value);
        if (key.endsWith(".jsonl")) await meanwhile();
        return done;
      }) as typeof env.BACKUPS.put);
      await expect(restoreApp(env, app, today())).rejects.toThrow("Nothing was changed");
      spy.mockRestore();
      // Its own mark and copy are gone. Those of the other one stay.
      expect([await names(app), await dates(app)]).toEqual([["a", "since"], [today()]]);
      await env.BACKUPS.delete(`${other}.unfinished`);
    }
    // The other one can also finish right before this one empties the app.
    const written = vi.spyOn(AppObject.prototype, "written").mockImplementationOnce((async () => {
      await env.DB.prepare("UPDATE app SET status = 'live' WHERE id = 'overlap'").run();
      return [];
    }) as never);
    await expect(restoreApp(env, app, today())).rejects.toThrow("Nothing was changed");
    expect(written).toHaveBeenCalledOnce();
    expect([await names(app), await dates(app), await halfRestored(env, app)]).toEqual([["a", "since"], [today()], false]);
  });

  it("stops the run that another one overtook, so that no app goes live with half of its data", async () => {
    const app = await newApp("two-runs");
    await small(app, ...Array.from({ length: 30 }, (_, i) => `p${i}`));
    await backUp(env, Date.now());
    const load = AppObject.prototype.restorePart;
    const wipes = vi.spyOn(AppObject.prototype, "wipe");
    let second: Promise<unknown> | undefined;
    const statuses: unknown[] = [];
    const loads = vi.spyOn(AppObject.prototype, "restorePart").mockImplementation(async function (this: AppObject, ...given) {
      const said = await load.apply(this, given);
      // The first run has emptied the app and loaded its first piece. Now somebody presses again.
      if (!second) {
        second = restoreApp(env, app, today());
        await vi.waitFor(() => expect(wipes).toHaveBeenCalledTimes(2));
      }
      return said;
    });
    const first = await restoreApp(env, app, today()).catch((e: Error) => e.message);
    statuses.push(await status(app));
    expect(first).toContain("Another restore of this app began");
    expect(await second).toEqual({ players: 30 });
    loads.mockRestore();
    wipes.mockRestore();
    expect([(await names(app)).length, await status(app), await halfRestored(env, app)]).toEqual([30, "live", false]);
    expect(await appObject(env, app).restoredAt()).toBe(undefined); // Nothing of the runs stays in the app.
  });

  it("goes on by itself when the browser went away, with the messages of players, for some hours and not beside a run that still works", async () => {
    const app = await newApp("tab-closed");
    const object = appObject(env, app);
    await small(app, "a", "b");
    await object.saveSetup(setup.parse({ feedback: true }), room(1e9));
    await backUp(env, Date.now());
    const good = await file(app);
    expect(await object.feedback("a", { kind: "bug", text: "The door is stuck", occurred_at: Date.now() } as never, "f1", LOTS)).toHaveProperty("id");
    await stopAt(app, good, 4);
    await env.DB.prepare("INSERT INTO ops_audit (what, target, detail, time) VALUES ('app.restore', ?, ?, ?)").bind(app.id, RESTORE_OF + today(), Date.now()).run();
    await expect(restoreApp(env, app, today())).rejects.toThrow("does not have");
    await env.BACKUPS.put(`apps/tab-closed/${today()}.jsonl`, good);
    const messages = () => rows<{ text: string }>(app, "SELECT text FROM feedback").then((all) => all.map(({ text }) => text));
    expect(await messages()).toEqual([]);

    expect(await finishRestores(env, Date.now())).toBe("0 finished"); // It loaded something a moment ago.
    expect(await finishRestores(env, Date.now() + 7 * HOUR)).toBe("0 finished"); // The owner looks at it by then.
    expect(await status(app)).toBe("restoring");
    expect(await runJob(env, "restores", Date.now() + HOUR)).toBe(true); // As the hourly job.
    expect([await names(app), await messages(), await status(app), await halfRestored(env, app)]).toEqual([["a", "b"], ["The door is stuck"], "live", false]);
    expect(await finishRestores(env, Date.now() + HOUR)).toBe("0 finished");
  });

  it("keeps closed what was closed after the copy, also when the first try stopped after it emptied the app", async () => {
    const app = await newApp("second");
    const object = appObject(env, app);
    const game = { mode: "best", most: 1000, run_code: true, least_seconds: 5, unchecked: true };
    const board = (key: string, more: object = {}) => boardInput.parse({ key, title: key, mode: "best", public: true, ...more });
    const total = (key: string, open: boolean) => ({ key, title: key, for: "everyone" as const, public: open });
    const league = (key: string, open: boolean, off = false) => ({ key, title: key, on: "go", tiers: ["Bronze"], public: open, off });
    await object.saveSetup(setup.parse({ names: true, show_platforms: true, teams: { size: 5 }, counters: [total("seen", true), total("closed", true), total("off", true)], leagues: [league("shown", true), league("hidden", true), league("ended", true)] }), room(1e9));
    await object.setTotal({ counter: "seen", set: 42 }, LOTS);
    await object.saveBoards([board("open"), board("shut"), board("plays", game), board("stops", game)], false, room(1e9));
    for (const player of ["p1", "p2"]) await object.record({ player, key: player, at: Date.now(), scores: [{ board: "open", score: 1 }] }, LOTS);
    for (const team of ["t1", "t2"]) await object.saveTeam(team, "Falcons", LOTS);
    const hook = async (path: string) => ((await object.saveWebhook({ url: `https://game.example/${path}`, events: ["goal.done"], off: false }, room(1e9))) as { id: string }).id;
    await hook("stays");
    const gone = await hook("gone");
    await backUp(env, Date.now());
    const good = await file(app);

    // After the copy, everything is closed that can be.
    await object.decideName("p1", "stop", room(1e9));
    await object.decideTeamName("t1", "stop", room(1e9));
    await object.saveBoards([board("shut", { public: false }), board("stops", { ...game, archived: true })], false, room(1e9));
    await object.removeWebhook(gone);
    await object.saveSetup(setup.parse({ names: false, show_platforms: false, counters: [total("closed", false), { ...total("off", true), off: true }], leagues: [league("hidden", false), league("ended", true, true)] }), room(1e9));
    await rows(app, "UPDATE usage_day SET open_saves = 30, open_social = 7");

    const before = async () => (await dates(app)).filter((name) => name.startsWith("before"));
    // One try stops in the middle of the load, and one right after the app was emptied.
    await stopAt(app, good, 8);
    await expect(restoreApp(env, app, today())).rejects.toThrow("does not have");
    const [saved] = await before();
    await object.wipe();
    expect([await marksOf(app), await status(app), await halfRestored(env, app)]).toEqual([1, "restoring", true]);
    // It can take more than 30 days until somebody presses again. The copy that knows what stood does not go.
    const old = saved!.replace(/\d{4}-\d{2}-\d{2}/, ago(40));
    for (const end of [".jsonl", ".unfinished"]) {
      await env.BACKUPS.put(`apps/second/${old}${end}`, await (await env.BACKUPS.get(`apps/second/${saved}${end}`))!.text());
      await env.BACKUPS.delete(`apps/second/${saved}${end}`);
    }
    await backUp(env, Date.now()).catch(() => {}); // Another app of this file can fail in it.
    expect(await before()).toEqual([old]);

    await env.BACKUPS.put(`apps/second/${today()}.jsonl`, good);
    expect(await restoreApp(env, app, today())).toEqual({ players: 2 });
    expect((await object.boards()).map(({ key, public: open, archived }) => [key, open, archived])).toEqual([["open", true, false], ["shut", false, false], ["plays", true, false], ["stops", true, true]]);
    expect(await rows(app, "SELECT external_id, no_name FROM player ORDER BY 1")).toEqual([{ external_id: "p1", no_name: 1 }, { external_id: "p2", no_name: 0 }]);
    expect(await rows(app, "SELECT external_id, no_name FROM team ORDER BY 1")).toEqual([{ external_id: "t1", no_name: 1 }, { external_id: "t2", no_name: 0 }]);
    expect(await rows(app, "SELECT url, off FROM endpoint")).toEqual([{ url: "https://game.example/stays", off: null }]);
    expect(await rows(app, "SELECT names, show_platforms FROM meta")).toEqual([{ names: 0, show_platforms: 0 }]);
    expect((await object.totals(false)).map(({ counter, value, public: open }) => [counter, value, open])).toEqual([["seen", 42, true], ["closed", 0, false], ["off", 0, false]]);
    expect((await object.rules()).leagues!.map(({ key, public: open }) => [key, open])).toEqual([["shown", true], ["hidden", false], ["ended", false]]);
    expect(await rows(app, "SELECT open_saves, open_social FROM usage_day")).toEqual([{ open_saves: 30, open_social: 7 }]);
    // No copy was made of half an app, and the next restore starts from what stands then.
    expect([await before(), await marksOf(app), await status(app), await halfRestored(env, app)]).toEqual([[old], 0, "live", false]);
    await object.decideName("p1", "allow", room(1e9));
    await object.decideName("p2", "stop", room(1e9));
    await restoreApp(env, app, today());
    expect(await rows(app, "SELECT external_id, no_name FROM player ORDER BY 1")).toEqual([{ external_id: "p1", no_name: 0 }, { external_id: "p2", no_name: 1 }]);
  });

  it("does not take a try that failed before the app was emptied for one that emptied it", async () => {
    const app = await newApp("early-stop");
    await small(app, "a");
    await backUp(env, Date.now());
    const put = env.BACKUPS.put.bind(env.BACKUPS);
    const spy = vi.spyOn(env.BACKUPS, "put").mockImplementation((async (key: string, value: string) => {
      if (key.includes("before-restore")) throw new Error("R2 is away");
      return put(key, value);
    }) as typeof env.BACKUPS.put);
    await expect(restoreApp(env, app, today())).rejects.toThrow("R2 is away");
    spy.mockRestore();
    expect([await names(app), await status(app), await halfRestored(env, app)]).toEqual([["a"], "restoring", false]);
  });

  it("keeps the wording of the AI checks of now, also when it takes two tries", async () => {
    const app = await newApp("wording");
    const words = (names: object) => appObject(env, app).saveSetup(setup.parse({ check_config: { names } }), room(1e9));
    await small(app, "a", "b", "c");
    await words({ ok: "From the copy" });
    await backUp(env, Date.now());
    const good = await file(app);
    await words({ ok: "Of now" });
    const lines = good.trimEnd().split("\n").length;
    await stopAt(app, good, lines - 1);
    await expect(restoreApp(env, app, today())).rejects.toThrow("does not have");
    await env.BACKUPS.put(`apps/wording/${today()}.jsonl`, good);
    await restoreApp(env, app, today());
    expect(await appObject(env, app).setup()).toMatchObject({ check_config: { names: { ok: "Of now" } } });
  });

  it("keeps whether an unchecked name may show as it is now, in both directions", async () => {
    for (const now of [true, false]) {
      const app = await newApp(`unseen${now}`);
      const set = (unseen: boolean) => appObject(env, app).saveSetup(setup.parse({ names: true, checks: { names: true, unseen } }), room(1e9));
      await small(app, "a");
      expect(await set(!now)).toMatchObject({ saved: true });
      await backUp(env, Date.now());
      await set(now);
      await runInDurableObject(appObject(env, app), ({ store }) => void store.all("UPDATE meta SET check_failed = 9"));
      await restoreApp(env, app, today());
      expect(await rows(app, "SELECT check_names, check_unseen, check_failed FROM meta")).toEqual([{ check_names: 1, check_unseen: Number(now), check_failed: 0 }]);
    }
  });

  it("brings the webhooks back turned off when nothing is left that says which ones stood", async () => {
    const app = await newApp("hooks");
    await small(app, "u1");
    await appObject(env, app).saveWebhook({ url: "https://game.example/hook", events: ["goal.done"], off: false }, room(1e9));
    await backUp(env, Date.now());
    const hooks = () => rows<{ url: string; off: number | null }>(app, "SELECT url, off FROM endpoint");
    expect(await restoreApp(env, app, today())).toEqual({ players: 1 });
    expect(await hooks()).toEqual([{ url: "https://game.example/hook", off: null }]);
    // As when the app's object was lost.
    await appObject(env, app).wipe();
    expect(await restoreApp(env, app, today())).toEqual({ players: 1 });
    expect(await hooks()).toEqual([{ url: "https://game.example/hook", off: expect.any(Number) }]);
  });

  it("keeps what the app used, also when it takes two tries, and does not use up its day", async () => {
    const app = await newApp("used");
    await small(app, ...Array.from({ length: 60 }, (_, i) => `u${i}`));
    await backUp(env, Date.now());
    const good = await file(app);
    await one(app, "u1", "after");
    const yesterday = ago(1);
    await runInDurableObject(appObject(env, app), ({ store }) => void store.all("INSERT INTO usage_day (day, events, rows_written) VALUES (?, 5000, 70000)", yesterday));
    const used = await rows(app, "SELECT day, events, rows_written FROM usage_day ORDER BY day");
    expect(used).toMatchObject([{ day: yesterday, events: 5000 }, { day: today(), events: 61 }]);

    await stopAt(app, good, 20);
    await expect(restoreApp(env, app, today())).rejects.toThrow("does not have");
    // A deletion between the two tries counts as an event.
    await erasePlayer(env, app, "u5", Date.now());
    // The rows of the deletion are the app's, and it also counts those of the piece that failed.
    const [, between] = await rows<{ rows_written: number }>(app, "SELECT rows_written FROM usage_day ORDER BY day");
    await env.BACKUPS.put(`apps/used/${today()}.jsonl`, good);
    expect(await restoreApp(env, app, today())).toEqual({ players: 59 });
    // The hundreds of rows that the restore itself wrote are not the app's.
    const after = await rows<{ day: string; events: number; rows_written: number }>(app, "SELECT day, events, rows_written FROM usage_day ORDER BY day");
    expect(after.map(({ day, events }) => [day, events])).toEqual([[yesterday, 5000], [today(), 62]]);
    expect(after[1]!.rows_written).toBeGreaterThanOrEqual(between!.rows_written);
    expect(after[1]!.rows_written - between!.rows_written).toBeLessThan(20);
  });

  it("stops when the app is deleted while it runs, and leaves nobody behind", async () => {
    const app = await newApp("leaves");
    await small(app, "a", "b");
    await backUp(env, Date.now());
    const put = env.BACKUPS.put.bind(env.BACKUPS);
    const spy = vi.spyOn(env.BACKUPS, "put").mockImplementation((async (key: string, value: string) => {
      const done = await put(key, value);
      if (key.includes("before-restore")) {
        spy.mockRestore();
        await deleteApp(env, app);
      }
      return done;
    }) as typeof env.BACKUPS.put);
    await expect(restoreApp(env, app, today())).rejects.toThrow("deleted");
    expect(await rows(app, "SELECT name FROM sqlite_master WHERE name = 'player'")).toEqual([]);
    expect(await dates(app)).toEqual([]);
    for (const table of ["usage_day", "deleted_player"]) expect(await env.DB.prepare(`SELECT 1 FROM ${table} WHERE app = 'leaves'`).first()).toBe(null);
  });

  it("has no player name in any copy, and leaves names as they are now", async () => {
    const app = await newApp("names");
    const object = appObject(env, app);
    await object.saveSetup(setup.parse({ names: true, boards: [{ key: "race", title: "Race", mode: "best" }] }), room(1e9));
    let sent = 0;
    const send = (player: string, name: string) => object.record({ player, key: `event-${++sent}`, at: Date.now(), name, scores: [{ board: "race", score: 5 }] }, LOTS);
    await send("named", "Zorblax");
    await send("stopped", "Quillon");
    await object.decideName("stopped", "stop", room(1e9));
    await backUp(env, Date.now());
    const text = await file(app);
    expect(text).not.toMatch(/Zorblax|Quillon|name_changed_at/);
    expect(text).toContain('{"names":true}');
    expect(text).toContain('"no_name":true'); // The stop is in it.

    const after = async () => ({ on: !!(await object.rules()).names, players: await rows(app, "SELECT external_id, name, no_name FROM player ORDER BY number") });
    const kept = [{ external_id: "named", name: "Zorblax", no_name: 0 }, { external_id: "stopped", name: null, no_name: 1 }];
    await restoreApp(env, app, today());
    expect(await after()).toEqual({ on: true, players: kept });
    // A new name of now stays too, also when it came after the copy.
    await send("named", "Zorblax2");
    await restoreApp(env, app, today());
    expect((await object.places("named"))!.name).toBe("Zorblax2");
    // The copy of before the restore has none either.
    const before = (await dates(app)).find((date) => date.startsWith("before"))!;
    expect(await file(app, before)).not.toMatch(/Zorblax|Quillon/);

    // Turned off after the copy: they stay off.
    await object.saveSetup(setup.parse({ names: false }), room(1e9));
    await restoreApp(env, app, today());
    expect(await after()).toEqual({ on: false, players: kept.map((one) => ({ ...one, name: null })) });

    // Turned on after the copy: they stay on, with their names.
    await backUp(env, Date.now());
    await object.saveSetup(setup.parse({ names: true }), room(1e9));
    await send("named", "Zorblax3");
    await restoreApp(env, app, today());
    expect(await after()).toEqual({ on: true, players: kept.map((one) => ({ ...one, name: one.no_name ? null : "Zorblax3" })) });
    // An app that lost everything has none, and nobody turns them on by a copy.
    await object.wipe();
    await restoreApp(env, app, today());
    expect(await after()).toEqual({ on: false, players: kept.map((one) => ({ ...one, name: null })) });
  });

  it("keeps what the developer stopped after the copy: a name, and a board that the game may not write to", async () => {
    const app = await newApp("stopped");
    const object = appObject(env, app);
    const game = { mode: "best", most: 1000, run_code: true, least_seconds: 5, unchecked: true };
    const board = (key: string, more: object = {}) => boardInput.parse({ key, title: key, ...game, ...more });
    const server = boardInput.parse({ key: "server", title: "server", mode: "best" });
    await object.saveSetup(setup.parse({ names: true }), room(1e9));
    await object.saveBoards([board("open"), board("shut"), board("was", { archived: true }), board("unmarked"), server], false, room(1e9));
    let key = 0;
    const say = async (player: string, name: string) =>
      ((await object.record({ player, key: `n${key++}`, at: Date.now(), name, scores: [{ board: "server", score: 1 }] }, LOTS)) as { name?: { result: string; reason?: string } }).name;
    // A look may hold any key: it is not the developer's stop.
    await object.record({ player: "p-look", key: "l", at: Date.now(), look: { no_name: true }, scores: [{ board: "server", score: 1 }] }, LOTS);
    await say("p-stopped", "Quillon");
    await say("p-other", "Ramona");
    await backUp(env, Date.now());

    // After the copy: a name is stopped, one board is closed, and one loses the mark.
    await object.decideName("p-stopped", "stop", room(1e9));
    await object.saveBoards([board("shut", { archived: true }), board("unmarked", { unchecked: false })], false, room(1e9));
    const after = async () => Object.fromEntries((await object.boards()).map(({ key: name, archived }) => [name, archived]));
    await restoreApp(env, app, today());
    // Closed now stays closed, and closed in the copy stays so. The server's board is as it was.
    expect(await after()).toEqual({ open: false, shut: true, was: true, unmarked: true, server: false });
    expect(await rows(app, "SELECT external_id, no_name FROM player ORDER BY external_id")).toEqual([
      { external_id: "p-look", no_name: 0 },
      { external_id: "p-other", no_name: 0 },
      { external_id: "p-stopped", no_name: 1 },
    ]);
    expect(await say("p-stopped", "Quillon")).toMatchObject({ result: "refused", reason: "name_stopped" });
    expect(await say("p-other", "Ramona")).toEqual({ result: "same" });

    // With nothing left to say which boards the game may write to, none of them takes its scores.
    await object.wipe();
    await restoreApp(env, app, today());
    expect(await after()).toEqual({ open: true, shut: true, was: true, unmarked: true, server: false });
  });

  it("opens a streak or an achievement for the game only where it is open now, and brings back the size of the daily draw", async () => {
    const app = await newApp("stopped-goals");
    const object = appObject(env, app);
    const streak = (key: string, more: object = {}) => ({ key, title: key, on: "go", unchecked: true, ...more });
    const goal = (key: string, more: object = {}) => ({ key, title: key, steps: [{ on: "go", count: 1 }], unchecked: true, ...more });
    await object.saveSetup(setup.parse({ streaks: [streak("open"), streak("shut"), streak("unmarked"), streak("server", { unchecked: false })], goals: [goal("open"), goal("shut"), goal("unmarked"), goal("server", { unchecked: false })], daily_draw_size: 5 }), room(1e9));
    await object.record({ player: "p1", key: "k", at: Date.now(), actions: [{ name: "go", amount: 1 }] }, LOTS);
    await backUp(env, Date.now());
    await object.saveSetup(setup.parse({ streaks: [streak("shut", { off: true }), streak("unmarked", { unchecked: false })], goals: [goal("shut", { off: true }), goal("unmarked", { unchecked: false })] }), room(1e9));
    await restoreApp(env, app, today());
    const { streaks, goals, daily_draw_size } = (await object.setup()) as unknown as { streaks: { key: string; off: boolean }[]; goals: { key: string; off: boolean }[]; daily_draw_size: number };
    for (const list of [streaks, goals]) expect(Object.fromEntries(list.map(({ key, off }) => [key, off]))).toEqual({ open: false, shut: true, unmarked: true, server: false });
    expect(daily_draw_size).toBe(5);
    expect(await rows(app, "SELECT 1 FROM streak")).toHaveLength(4); // What players have stays.
  });

  it("keeps a player hidden and restricted who is so now or was so in the copy, also one who came after it", async () => {
    const app = await newApp("out-of-sight");
    const object = appObject(env, app);
    await small(app, "now", "then", "both", "shown", "wide", "plain");
    await object.hide("then", "everyone", LOTS);
    await object.hide("both", "everyone", LOTS);
    await object.hide("wide", "public", LOTS);
    await object.restrict("then", true, LOTS);
    await backUp(env, Date.now());
    await object.hide("now", "public", LOTS);
    await object.hide("both", "public", LOTS);
    await object.hide("then", "nobody", LOTS);
    await object.hide("wide", "everyone", LOTS);
    await object.restrict("now", true, LOTS);
    await one(app, "new");
    await object.hide("new", "everyone", LOTS);
    await object.restrict("new", true, LOTS);
    await runInDurableObject(object, ({ store }) => store.all("UPDATE player SET loaded = '2026-12-01' WHERE external_id = 'new'")); // As an import does.
    await object.saveSetup(setup.parse({ quiet_days: 50 }), LOTS);
    await restoreApp(env, app, today());
    const stand = Object.fromEntries((await Promise.all(["now", "then", "both", "shown", "wide", "plain", "new"].map((id) => object.player(id)))).map((player) => [player!.player, [player!.hidden ?? null, "restricted_since" in player!]]));
    expect(stand).toEqual({ now: ["public", true], then: ["everyone", true], both: ["everyone", false], shown: [null, false], wide: ["everyone", false], plain: [null, false], new: ["everyone", true] });
    expect(await rows(app, "SELECT loaded FROM player WHERE external_id = 'new'")).toEqual([{ loaded: "2026-12-01" }]);
    expect(await rows(app, "SELECT quiet_days, log_days FROM meta")).toEqual([{ quiet_days: 50, log_days: 7 }]);
  });

  it("keeps the marks of a player who was deleted after the copy and came back", async () => {
    const app = await newApp("came-back");
    const object = appObject(env, app);
    await small(app, "p", "q");
    await object.hide("q", "everyone", LOTS);
    await backUp(env, Date.now());
    for (const player of ["p", "q"]) {
      expect(await erasePlayer(env, app, player, Date.now())).toMatchObject({ deleted: true });
      await new Promise((done) => setTimeout(done, 5)); // What happened in the moment of the deletion is gone with it.
      expect(await object.record({ player, key: `back-${player}`, at: Date.now(), scores: [] }, LOTS)).not.toHaveProperty("refused");
      await object.chooseSegments(player, false, LOTS);
      await object.restrict(player, true, LOTS);
      await object.hide(player, player === "p" ? "everyone" : "public", LOTS);
    }
    await restoreApp(env, app, today());
    const marks = async (id: string) => plain(await object.player(id));
    expect(await marks("p")).toMatchObject({ hidden: "everyone", no_segments: true, restricted_since: expect.any(String), entries: [] });
    // Hidden as now, and not as before they were deleted.
    expect(await marks("q")).toMatchObject({ hidden: "public", no_segments: true, restricted_since: expect.any(String), entries: [] });
    expect(await object.record({ player: "p", key: "next", at: Date.now(), scores: [] }, LOTS)).toMatchObject({ refused: "player_restricted" });
  });

  it("keeps a player's secrets ended that were ended after the copy, also of a guest who came after it", async () => {
    const app = await newApp("ended");
    const object = appObject(env, app);
    await object.saveSetup(setup.parse({ feedback: true }), LOTS); // Without it or a board of the game there are no guests.
    const start = async () => ((await object.startGuest(LOTS)) as { player: string }).player;
    const [before, twice] = [await start(), await start()];
    await object.endSecrets(twice);
    await backUp(env, Date.now());
    const since = await start();
    for (const player of [before, twice, since]) expect(await object.endSecrets(player)).toMatchObject({ ended: true });
    await restoreApp(env, app, today());
    for (const [player, ended] of [[before, 1], [twice, 2], [since, 1]] as const) {
      expect(await object.hasGuest(player), "the stolen secret").toBe(false);
      expect(await object.hasGuest({ id: player, ended })).toBe(true);
    }
  });

  it("never turns actions between games on again, also in an app that is made for children by now, and keeps what each key did", async () => {
    const [app, other, third] = [await newApp("between"), await newApp("between-other-01"), await newApp("between-third-01")];
    await env.DB.prepare("UPDATE app SET workspace = 'between' WHERE id IN ('between-other-01', 'between-third-01')").run();
    const object = appObject(env, app);
    const rule = (key: string, to?: string, off = false) => ({ key, title: key, on: "go", do: [{ act: "seen", amount: 1, ...(to && { app: to }) }], off });
    const save = (sent: object) => object.saveSetup(setup.parse(sent), room(1e9));
    expect(await save({ studio_from: [other.id, third.id], rules: [rule("stays", other.id), rule("stops", other.id), rule("moves", other.id), rule("here")] })).not.toHaveProperty("refused");
    await object.countKey(today(), "sr_sk_first", "reads", 5);
    await backUp(env, Date.now());
    expect(await save({ studio_from: [other.id], rules: [rule("stops", other.id, true), rule("moves", third.id), rule("here", undefined, true)] })).not.toHaveProperty("refused");
    await object.countKey(today(), "sr_sk_first", "deletions", 9);
    await object.countKey(today(), "sr_sk_first", "refused", 2);
    await restoreApp(env, app, today());
    const stand = async () => {
      const { rules, studio_from } = plain(await object.setup()) as unknown as { rules: { key: string; off: boolean }[]; studio_from?: string[] };
      return [studio_from ?? [], Object.fromEntries(rules.map(({ key, off }) => [key, !off]))];
    };
    expect(await stand()).toEqual([[other.id], { stays: true, stops: false, moves: false, here: true }]);
    expect(plain(await object.keyUse())).toEqual([{ day: today(), key: "sr_sk_first", reads: 5, lists: 0, writes: 0, deletions: 9, refused: 2 }]);

    expect(await save({ studio_from: [], rules: [rule("stays", other.id, true)] })).not.toHaveProperty("refused");
    await restoreApp(env, app, today());
    expect(await stand()).toEqual([[], { stays: false, stops: false, moves: false, here: true }]);
  });

  it("does not give games without a server their share of the day again", async () => {
    const app = await newApp("share");
    await one(app, "a");
    await backUp(env, Date.now());
    await rows(app, "UPDATE usage_day SET open_calls = 40, open_players = 7");
    await restoreApp(env, app, today());
    expect(await rows(app, "SELECT open_calls, open_players FROM usage_day")).toEqual([{ open_calls: 40, open_players: 7 }]);
  });

  it("can be undone, leaves a suspended app suspended, and refuses a copy that is too old", async () => {
    const app = await newApp("undo");
    await small(app, "early");
    await backUp(env, Date.now());
    await one(app, "later");
    await env.DB.prepare("UPDATE app SET status = 'suspended' WHERE id = ?").bind(app.id).run();

    await restoreApp(env, app, today());
    expect(await names(app)).toEqual(["early"]);
    expect(await status(app)).toBe("suspended");
    const [newest, saved] = await dates(app);
    expect(newest).toBe(today());
    expect(saved).toMatch(/^before-restore-/);
    await restoreApp(env, app, saved!);
    expect(await names(app)).toEqual(["early", "later"]);

    await env.BACKUPS.put(`apps/undo/${ago(61)}.jsonl`, "");
    await expect(restoreApp(env, app, ago(61))).rejects.toThrow("older than the deleted list");
    await expect(restoreApp(env, app, ago(3))).rejects.toThrow("no such copy");
    await expect(restoreApp(env, app, "../whole/2026-01-01")).rejects.toThrow();
    expect(await names(app)).toEqual(["early", "later"]);
  });

  it("goes up in parts when it is large, and comes back", async () => {
    const app = await newApp("large");
    await small(app, "a");
    await runInDurableObject(appObject(env, app), ({ store }) => {
      store.all("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 60000) INSERT INTO event_key SELECT 1, printf('%.100c', 'k') || i, ? FROM n", Date.now());
    });
    await backUp(env, Date.now());
    const head = (await env.BACKUPS.head(`apps/large/${today()}.jsonl`))!;
    expect(head.size).toBeGreaterThan(5 * 1024 * 1024);
    expect(head.etag).toContain("-"); // R2 marks a file that came in parts.
    await restoreApp(env, app, today());
    expect(await rows(app, "SELECT count(*) AS n FROM event_key")).toEqual([{ n: 60001 }]);

    // One that fails in the middle leaves no parts behind, and the first failure is the one that is told.
    const abort = vi.fn(async () => Promise.reject(new Error("The abort failed too")));
    const upload = { abort, uploadPart: async () => Promise.reject(new Error("The part failed")) };
    const BACKUPS = new Proxy(env.BACKUPS, { get: (to, name) => (name === "createMultipartUpload" ? async () => upload : (Reflect.get(to, name, to) as () => unknown).bind(to)) });
    await expect(restoreApp({ ...env, BACKUPS }, app, today())).rejects.toThrow("The part failed");
    expect(abort).toHaveBeenCalledOnce();
  });
});

describe("the nightly copy", () => {
  it("copies what changed and once a week, keeps 30 days, keeps the only copy, and goes on after a failure", async () => {
    const quiet = await newApp("quiet");
    const broken = await newApp("broken");
    await small(quiet, "a");
    await small(broken, "a");
    await runInDurableObject(appObject(env, broken), ({ store }) => void store.all("DROP TABLE board"));
    for (const day of [40, 31, 30, 29]) await env.BACKUPS.put(`apps/quiet/${ago(day)}.jsonl`, "");
    await env.BACKUPS.put(`apps/quiet/before-restore-${ago(40)}T01-02-03-004Z.jsonl`, "");
    for (const day of [45, 40]) await env.BACKUPS.put(`apps/broken/${ago(day)}.jsonl`, "");
    for (const day of [40, 10]) await env.BACKUPS.put(`apps/deleted-app/${ago(day)}.jsonl`, "");
    await env.BACKUPS.put(`database/${ago(40)}.json`, "{}");

    await expect(backUp(env, Date.now())).rejects.toThrow(/^\d+ copied, 1 failed$/);
    expect(await dates(quiet)).toEqual([today(), ago(29)]);
    expect(await dates(broken)).toEqual([ago(40)]); // The only copy of an app that exists.
    expect(await dates({ ...quiet, id: "deleted-app" })).toEqual([ago(10)]);
    expect(await env.BACKUPS.head(`database/${ago(40)}.json`)).toBeNull();
    expect(await env.BACKUPS.head(`database/${today()}.json`)).not.toBeNull();
    await env.DB.prepare("DELETE FROM app WHERE id = 'broken'").run();

    // Nothing changed: the next night writes no new copy. A change does, and so does a week.
    const written = async (now: number) => {
      await backUp(env, now);
      return (await dates(quiet)).includes(dateOf(now));
    };
    expect(await written(Date.now() + DAY)).toBe(false);
    expect(await written(Date.now() + 6 * DAY)).toBe(false);
    await env.DB.prepare("INSERT INTO usage_day VALUES ('quiet', ?, 1, 1, 0, 0, '{}', 3, 0, 0, 0, 0)").bind(ago(-2)).run();
    expect(await written(Date.now() + 2 * DAY)).toBe(true);
    await env.DB.prepare("DELETE FROM usage_day WHERE app = 'quiet'").run();
    expect(await written(Date.now() + 8 * DAY)).toBe(false);
    expect(await written(Date.now() + 9 * DAY)).toBe(true);
    expect(await backUp(env, Date.now() + 9 * DAY)).toMatch(/^\d+ copied, 0 failed$/);
  });

  it("never puts a second copy over the one of the same day, or saves an app that is half loaded", async () => {
    const app = await newApp("night");
    await small(app, "a");
    await backUp(env, Date.now());
    const good = await file(app);
    await one(app, "spoiled");
    await copyUsageOf(app);
    await backUp(env, Date.now());
    expect(await file(app)).toBe(good);
    await env.DB.prepare("UPDATE app SET status = 'restoring' WHERE id = 'night'").run();
    await backUp(env, Date.now() + DAY);
    expect(await dates(app)).toEqual([today()]);
    // One that is suspended keeps that state during a restore, so there the mark says it.
    await env.DB.prepare("UPDATE app SET status = 'suspended' WHERE id = 'night'").run();
    const saved = `apps/night/before-restore-${ago(50)}T01-02-03-004Z`;
    await env.BACKUPS.put(`${saved}.jsonl`, good);
    await env.BACKUPS.put(`${saved}.unfinished`, "[]");
    await backUp(env, Date.now() + DAY);
    expect(await dates(app)).toEqual([today(), saved.split("/").at(-1)]);
    // After 60 days nothing can be restored from it any more, so it goes.
    await backUp(env, Date.now() + 11 * DAY);
    expect(await dates(app)).toEqual([today()]);
    await env.BACKUPS.delete(`${saved}.unfinished`);
    await env.DB.prepare("UPDATE app SET status = 'live' WHERE id = 'night'").run();
  });

  it("saves the database first, and then the app that has waited the longest", async () => {
    // A night that runs out of time stops somewhere in the middle, and each run would stop at the same place.
    const at = Date.now() + 40 * DAY;
    const [old, large, fresh] = [await newApp("waits-old"), await newApp("waits-large"), await newApp("waits-new")];
    for (const app of [old, large, fresh]) await small(app, "p");
    await env.BACKUPS.put(`apps/waits-old/${dateOf(at - 12 * DAY)}.jsonl`, "x".repeat(9000));
    await env.BACKUPS.put(`apps/waits-large/${dateOf(at - 9 * DAY)}.jsonl`, "x");
    const put = env.BACKUPS.put.bind(env.BACKUPS);
    const keys: string[] = [];
    const spy = vi.spyOn(env.BACKUPS, "put").mockImplementation((async (key: string, value: string) => (keys.push(key), put(key, value))) as typeof env.BACKUPS.put);
    await backUp(env, at).catch(() => {}); // Another app of this file can fail in it.
    spy.mockRestore();
    expect(keys[0]).toBe(`database/${dateOf(at)}.json`);
    expect(keys.filter((key) => key.startsWith("apps/waits-")).map((key) => key.split("/")[1])).toEqual(["waits-new", "waits-old", "waits-large"]);
  });

  it("puts an app whose copy did not end today behind all others, and leaves no mark behind", async () => {
    const at = Date.now();
    const [large, other, again] = [await newApp("tried-large"), await newApp("tried-other"), await newApp("tried-again")];
    for (const app of [large, other, again]) await small(app, "p");
    // By their copies alone, the large one would be first in each run. Its last run was cut off, so it left only its mark.
    await env.BACKUPS.put(`apps/tried-large/${ago(9)}.jsonl`, "x");
    for (const { id } of [other, again]) await env.BACKUPS.put(`apps/${id}/${ago(8)}.jsonl`, "x");
    for (const { id } of [again, large]) {
      await env.BACKUPS.put(`tried/${id}`, "");
      await new Promise((done) => setTimeout(done, 5));
    }
    await env.BACKUPS.put("tried/no-such-app", "");
    const marks = async () => (await env.BACKUPS.list({ prefix: "tried/" })).objects.map(({ key }) => key);
    expect(await dates(large)).toEqual([ago(9)]); // A mark is no copy.

    // The large one fails again, after its mark stood there.
    const order: string[] = [];
    let marked: string[] = [];
    const read = AppObject.prototype.exportPart;
    const spy = vi.spyOn(AppObject.prototype, "exportPart").mockImplementation(async function (this: AppObject, ...given) {
      const app = this.ctx.id.name!;
      if (app.startsWith("tried-")) order.push(app);
      if (app !== large.id) return read.apply(this, given);
      marked = await marks();
      throw new Error("made up");
    });
    expect(await runJob(env, "backup", at)).toBe(false);
    spy.mockRestore();
    expect(order).toEqual(["tried-other", "tried-again", "tried-large"]);
    expect(marked).toEqual(["tried/tried-large"]);
    expect(await marks()).toEqual(["tried/tried-large"]);
    expect([await dates(other), await dates(large)]).toEqual([[today(), ago(8)], [ago(9)]]);
    // The others have their copies, and the desk still doesn't call the night a good one.
    const good = () => backupState(env.DB, Date.now()).then(({ last }) => last ?? 0);
    expect(await good()).toBeLessThan(at);
    expect(await runJob(env, "backup", at)).toBe(true);
    expect(await good()).toBeGreaterThanOrEqual(at);
    expect(await dates(large)).toEqual([today(), ago(9)]);
    expect(await marks()).toEqual([]);

    // A mark counts for its day only, and goes with its app.
    await env.BACKUPS.put("tried/tried-large", "");
    await backUp(env, at + DAY);
    expect(await marks()).toEqual([]);
    await env.BACKUPS.put("tried/tried-large", "");
    await deleteApp(env, large);
    expect(await marks()).toEqual([]);
  });

  it("misses no row of D1 when others go while it reads", async () => {
    await env.DB.prepare("WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 10010) INSERT INTO trail (workspace, who, what, time) SELECT 'pages', 'x', 'line ' || i, 1 FROM n").run();
    let read = 0;
    const DB = new Proxy(env.DB, { get: (db, name) => {
      const own = Reflect.get(db, name, db) as unknown;
      if (name !== "prepare") return typeof own === "function" ? own.bind(db) : own;
      return (query: string) => {
        const wrap = (statement: D1PreparedStatement): D1PreparedStatement => new Proxy(statement, { get: (to, name) => {
          const own = Reflect.get(to, name, to) as unknown;
          if (name === "bind") return (...values: unknown[]) => wrap(to.bind(...values));
          // The nightly cleanup takes the oldest lines away after the first page.
          if (name === "all") return async () => {
            const said = await to.all();
            if (!read++) await db.prepare("DELETE FROM trail WHERE id IN (SELECT id FROM trail WHERE workspace = 'pages' ORDER BY id LIMIT 100)").run();
            return said;
          };
          return typeof own === "function" ? own.bind(to) : own;
        } });
        return query.includes('FROM "trail"') ? wrap(db.prepare(query)) : db.prepare(query);
      };
    } });
    const at = Date.now() + 50 * DAY;
    await backUp({ ...env, DB }, at).catch(() => {});
    const { trail } = JSON.parse(await (await env.BACKUPS.get(`database/${dateOf(at)}.json`))!.text()) as { trail: { workspace: string; what: string }[] };
    await env.DB.prepare("DELETE FROM trail WHERE workspace = 'pages'").run();
    const lines = trail.filter(({ workspace }) => workspace === "pages").map(({ what }) => what);
    expect(read).toBe(3);
    expect([lines.length, new Set(lines).size]).toEqual([10010, 10010]);
  });

  it("holds nothing that signs anybody in, and every table of D1 is in it or left out on purpose", async () => {
    const at = new Date().toISOString();
    const later = new Date(Date.now() + DAY).toISOString();
    await env.DB.batch(
      [
        `INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('u1', '', 'dev@example.test', 1, '${at}', '${at}')`,
        `INSERT INTO session (id, expiresAt, token, createdAt, updatedAt, userId) VALUES ('s1', '${later}', 'SECRET-session', '${at}', '${at}', 'u1')`,
        `INSERT INTO account (id, accountId, providerId, userId, accessToken, refreshToken, idToken, password, createdAt, updatedAt)
         VALUES ('a1', '42', 'github', 'u1', 'SECRET-access', 'SECRET-refresh', 'SECRET-id', 'SECRET-password', '${at}', '${at}')`,
        `INSERT INTO verification (id, identifier, value, expiresAt, createdAt, updatedAt) VALUES ('v1', 'SECRET-identifier', 'SECRET-code', '${later}', '${at}', '${at}')`,
        `INSERT INTO oauthClient (id, clientId, clientSecret, redirectUris) VALUES ('c1', 'client', 'SECRET-client', '[]')`,
        `INSERT INTO oauthConsent (id, clientId, userId, scopes, createdAt, updatedAt) VALUES ('g1', 'client', 'u1', 'read', '${at}', '${at}')`,
        `INSERT INTO oauthRefreshToken (id, token, clientId, userId, expiresAt, createdAt, scopes) VALUES ('r1', 'SECRET-renew', 'client', 'u1', '${later}', '${at}', 'read')`,
        `INSERT INTO oauthAccessToken (id, token, clientId, userId, expiresAt, createdAt, scopes) VALUES ('t1', 'SECRET-token', 'client', 'u1', '${later}', '${at}', 'read')`,
        `INSERT INTO api_key (hash, app, prefix, name, created) VALUES ('SECRET-hash', 'whole', 'sr_sk_abcdef', 'server', 0)`,
        `INSERT INTO copy_key (hash, workspace, prefix, created_by, created) SELECT 'SECRET-copy', id, 'sr_ck_abcdef', 'u1', 0 FROM workspace LIMIT 1`,
        `INSERT INTO member SELECT id, 'u1', 'owner', 0 FROM workspace LIMIT 1`,
        `INSERT INTO agent_key (hash, workspace, user, prefix, name, write, created, ends) SELECT 'SECRET-agent', workspace, user, 'sr_ak_abcdef', 'job', 1, 0, 1 FROM member LIMIT 1`,
        `INSERT INTO play_games_client SELECT id, 'made-up-client', 'SECRET-sealed', 0 FROM workspace LIMIT 1`,
        `INSERT INTO steam_app (workspace, steam_app, sealed, created) SELECT id, 480, 'SECRET-sealed', 0 FROM workspace LIMIT 1`,
        `INSERT INTO outside_key (id, workspace, app, kind, ids_json, sealed, wrong, state_json, created) SELECT 'k1', id, 'whole', 'web_push', '{"public_key":"open"}', 'SECRET-sealed', 'refused', 'SECRET-state', 0 FROM workspace LIMIT 1`,
        `INSERT INTO public_key (key, app, name, origins_json, created) VALUES ('sr_pk_example', 'whole', 'website', '[]', 0)`,
        `INSERT INTO listing (app, slug, title, url, created, changed) VALUES ('whole', 'whole', 'A made-up game', 'https://game.example.test/', 0, 0)`,
        `INSERT INTO profile (app, words, screenshots, created, changed) VALUES ('whole', '{"type":"game","name":"A made-up game"}', '[]', 0, 0)`,
        `INSERT INTO invite (hash, workspace, email, role, created_by, created, expires) SELECT 'SECRET-invite', id, 'SECRET@example.test', 'viewer', 'u1', 0, 0 FROM workspace LIMIT 1`,
      ].map((statement) => env.DB.prepare(statement)),
    );
    // The limits of all three levels, and the use of apps that are gone. What is full is worked out again.
    await env.DB.batch(
      [
        `INSERT OR REPLACE INTO ops_setting (name, value) VALUES ('limits', '{"plan":"paid"}')`,
        `UPDATE workspace SET own_limits = '{"rows_written":{"n":5,"per":"day"}}', guard = 'SECRET-mark'`,
        `UPDATE app SET limits_json = '{"requests":{"n":6,"per":"day"}}', guard = 'SECRET-mark' WHERE id = 'whole'`,
        `INSERT INTO spend_day (day, workspace, rows_written, neurons, mails) VALUES ('2026-12-01', 'whole', 7, 8, 9)`,
      ].map((statement) => env.DB.prepare(statement)),
    );
    await env.BACKUPS.delete(`database/${today()}.json`); // Another test made the one of today.
    await backUp(env, Date.now());
    const text = await (await env.BACKUPS.get(`database/${today()}.json`))!.text();
    expect(text).not.toContain("SECRET");
    const copy = JSON.parse(text);
    for (const row of copy.last_sign_in) expect(row).not.toHaveProperty("warned"); // docs/RESTORE.md
    expect(copy.user).toContainEqual({ id: "u1", email: "dev@example.test", emailVerified: 1, createdAt: at, updatedAt: at });
    expect(copy.api_key).toContainEqual({ app: "whole", prefix: "sr_sk_abcdef", name: "server", kind: "full", created_by: null, created: 0, last_used: null, revoked: null });
    expect(copy.copy_key).toEqual([{ workspace: expect.any(String), prefix: "sr_ck_abcdef", created_by: "u1", created: 0, last_used: null, revoked: null }]);
    expect(copy.agent_key).toEqual([{ workspace: expect.any(String), user: expect.any(String), prefix: "sr_ak_abcdef", name: "job", write: 1, created: 0, last_used: null, ends: 1 }]);
    expect(copy.play_games_client).toEqual([{ workspace: expect.any(String), client: "made-up-client", created: 0 }]);
    expect(copy.steam_app).toEqual([{ workspace: expect.any(String), steam_app: 480, created: 0 }]);
    expect(copy.outside_key).toEqual([{ id: "k1", workspace: expect.any(String), app: "whole", kind: "web_push", ids_json: '{"public_key":"open"}', created: 0 }]);
    expect(copy.workspace[0]).toMatchObject({ state: "active", state_until: null, warned: null, limits_json: null });
    expect(copy.app.length).toBeGreaterThan(3);
    expect(copy.ops_setting).toContainEqual({ name: "limits", value: '{"plan":"paid"}' });
    expect(copy.workspace[0].own_limits).toBe('{"rows_written":{"n":5,"per":"day"}}');
    expect(copy.app.find(({ id }: { id: string }) => id === "whole")).toMatchObject({ limits_json: '{"requests":{"n":6,"per":"day"}}' });
    expect(copy.spend_day!.filter(({ workspace }: { workspace: string }) => workspace === "whole")).toMatchObject([{ day: "2026-12-01", workspace: "whole", rows_written: 7, neurons: 8, mails: 9 }]);
    expect(copy.usage_day[0]).toMatchObject({ rows_read: expect.any(Number), busy_ms: expect.any(Number), neurons: 0 });

    expect(copy.public_key).toEqual([{ key: "sr_pk_example", app: "whole", name: "website", origins_json: "[]", created_by: null, created: 0, revoked: null }]);

    expect(copy.listing).toMatchObject([{ app: "whole", slug: "whole", title: "A made-up game", state: "draft" }]);
    expect(copy.profile).toMatchObject([{ app: "whole", words: '{"type":"game","name":"A made-up game"}', screenshots: "[]" }]);

    // An invite and an offer of a handover are ways in, and last 7 days. An old copy must not let an agent in again.
    const leftOut = ["invite", "handover", "agent_studio", "account", "session", "verification", "oauthClient", "oauthResource", "oauthClientResource", "oauthRefreshToken", "oauthAccessToken", "oauthConsent", "oauthClientAssertion", "ops_error", "ops_error_hour", "ops_alert", "job_run"];
    const { results } = await env.DB.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite%' AND name NOT LIKE '#_cf%' ESCAPE '#' AND name <> 'd1_migrations'",
    ).all<{ name: string }>();
    expect([...Object.keys(copy), ...leftOut].sort()).toEqual(results.map((table) => table.name).sort());
  });

  it("forgets every copy of one app, page by page, and no other", async () => {
    for (let at = 0; at < 1005; at += 100) {
      await Promise.all(Array.from({ length: Math.min(100, 1005 - at) }, (_, i) => env.BACKUPS.put(`apps/many/before-restore-${today()}T00-00-00-${at + i}Z.jsonl`, "")));
    }
    await env.BACKUPS.put(`apps/many-more/${today()}.jsonl`, "");
    await forgetBackups(env, "many");
    expect((await env.BACKUPS.list({ prefix: "apps/many/" })).objects).toEqual([]);
    expect(await dates({ id: "many-more" } as App)).toEqual([today()]);
  });
});
