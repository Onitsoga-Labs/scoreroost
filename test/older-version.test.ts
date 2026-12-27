import { env, exports } from "cloudflare:workers";
import { afterEach, expect, it, vi } from "vitest";
import { AppObject } from "../worker/app-object";
import { sweepLeft } from "../worker/app-object/creations";
import { STEPS } from "../worker/app-object/schema";
import { savedAll } from "../worker/changes";
import { cleanD1 } from "../worker/jobs";
import { NEW_LISTS, NEW_SETTINGS } from "../worker/schemas";
import { inApp, newGame, numberOf, players } from "./rooms";

/* The version before knows nothing of the newer tables and parts. It runs for a moment after each deploy, and for longer after a way back. */

afterEach(() => void vi.restoreAllMocks());

/** The columns that hold the number of a player. */
const WHO = ["player", "other", "about", "a", "b"];

it("leaves nothing of a player whom the version before deleted, because the next one gets the number", async () => {
  const game = await newGame();
  await players(game, ["ann", "bob"]);
  await inApp(game, (store) => {
    const [ann, bob] = [numberOf(store, "ann"), numberOf(store, "bob")];
    const tables = STEPS.slice(1).flatMap((step) => [...step.matchAll(/CREATE TABLE (\w+)/g)].map(([, name]) => name!));
    const held = tables.flatMap((table) => {
      const columns = store.all<{ name: string; type: string; notnull: number; pk: number }>("SELECT name, type, \"notnull\", pk FROM pragma_table_info(?)", table);
      const who = columns.filter(({ name }) => WHO.includes(name));
      return who.length ? [{ table, columns, who: who.map(({ name }) => name) }] : [];
    });
    expect(held.length).toBeGreaterThan(15);
    store.change(store.now(), () => {
      // One row for each of the two, and in each column in turn.
      for (const { table, columns, who } of held)
        for (const [i, me] of who.entries())
          for (const [n, number] of [ann, bob].entries()) {
            const value = ({ name, type }: (typeof columns)[number]) => {
              if (name === me) return number;
              if (who.includes(name)) return 900 + 10 * i + n; // Somebody else.
              if (name === "cup") return type === "INTEGER" ? 1 : "cup";
              if (name.endsWith("_json")) return "{}";
              return type === "INTEGER" ? 1 : `${table}${i}${n}`;
            };
            const set = columns.filter((one) => one.notnull || one.pk || who.includes(one.name));
            store.all(`INSERT INTO ${table} (${set.map(({ name }) => name).join()}) VALUES (${set.map(() => "?").join()})`, ...set.map((one) => (one.type === "INTEGER" && one.pk && !who.includes(one.name) && one.name !== "cup" ? 10 * i + n + 1 : value(one))));
          }
      store.all("UPDATE meta SET creation_marks = 99, creation_bytes = 99");
      store.all("DELETE FROM player WHERE number = ?", ann);
    });
    const left = (number: number) => held.flatMap(({ table, who }) => who.filter((name) => store.all(`SELECT 1 FROM ${table} WHERE ${name} = ?`, number).length).map((name) => `${table}.${name}`));
    expect(left(ann)).toEqual([]);
    expect(left(bob)).toEqual(held.flatMap(({ table, who }) => who.map((name) => `${table}.${name}`)));
    // This version works the sums out again.
    store.change(store.now(), () => { while (sweepLeft(store, 100)); });
    expect(store.all("SELECT creation_marks, creation_bytes FROM meta")).toEqual([{ creation_marks: 1, creation_bytes: 5000 }]);
    expect(store.all("SELECT * FROM creation_left")).toEqual([]);
  });
});

it("deletes the keys of studios and apps that are gone", async () => {
  const game = await newGame();
  const add = (id: string, workspace: string, app: string | null) => env.DB.prepare("INSERT INTO outside_key (id, workspace, app, kind, ids_json, sealed, created) VALUES (?, ?, ?, 'fcm', '{}', 'x', 1)").bind(id, workspace, app).run();
  await add("stays", game.actor.workspace, null);
  await add("app stays", game.actor.workspace, game.app.id);
  await add("no app", game.actor.workspace, "gone");
  await add("no studio", "gone", null);
  await cleanD1(env.DB, Date.now());
  expect((await env.DB.prepare("SELECT id FROM outside_key ORDER BY id").all()).results.map(({ id }) => id)).toEqual(["app stays", "stays"]);
});

it("does not call a setup saved when the version before left a part of it out", async () => {
  const said = { saved: true, boards: [] };
  for (const name of [...Object.keys(NEW_LISTS).filter((name) => name !== "templates"), ...NEW_SETTINGS, "experiments"]) {
    expect(savedAll({ [name]: [] }, said), name).toMatchObject({ refused: "busy" });
    expect(savedAll({ [name]: [] }, { ...said, [name]: [] }), name).toHaveProperty("saved");
  }
  expect(savedAll({ messages: { templates: [] } }, { ...said, messages: {} })).toMatchObject({ refused: "busy" });
  expect(savedAll({ boards: [], items: undefined }, said)).toBe(said);
  expect(savedAll({ items: [] }, { refused: "bad_request" })).toEqual({ refused: "bad_request" });

  const { secret } = await newGame();
  const send = (body: object) => exports.default.fetch("https://scoreroost.test/v1/setup", { method: "POST", headers: { Authorization: `Bearer ${secret}` }, body: JSON.stringify(body) });
  const body = { items: [{ key: "hat", title: "Hat" }], messages: { templates: [] }, languages: ["en"] };
  expect((await send(body)).status).toBe(200);
  vi.spyOn(AppObject.prototype, "saveSetup").mockResolvedValue(said as never);
  const res = await send(body);
  expect([res.status, ((await res.json()) as { message: string }).message]).toEqual([503, expect.stringContaining("Send the same request again")]);
  expect(res.headers.get("Retry-After")).toBeTruthy();
});

it("still shows the public catalog when the object knows no groups yet", async () => {
  const { key } = await newGame();
  vi.spyOn(AppObject.prototype, "groupCatalog").mockImplementation(() => { throw new TypeError("no such method"); });
  const res = await exports.default.fetch(`https://scoreroost.test/v1/public/${key}/catalog`);
  expect(res.status).toBe(200);
});
