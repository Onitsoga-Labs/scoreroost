import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect } from "vitest";
import { type AppObject, appObject } from "../worker/app-object";
import type { Holder } from "../worker/app-object/made";
import { type FriendsOf, relate } from "../worker/app-object/friends";
import { countEvent } from "../worker/app-object/score";
import { saveSetup } from "../worker/app-object/setup";
import type { Store } from "../worker/app-object/store";
import { setup } from "../worker/schemas";
import { room } from "./room";

/* What the tests of invites, links, groups, cards and recent players share. All names and ids are made up. */

export const LOTS = room(1e9);
/** By our own clock. The tests turn it on and move it. */
export const NOW = Date.parse("2027-01-01T12:00:00Z");
export const MINUTE = 60_000;

export const inside = <T>(name: string, run: (store: Store, object: AppObject) => T) => runInDurableObject(appObject(env, { id: `social ${name}`, jurisdiction: "eu" }), (object) => run(object.store, object));
export const save = (store: Store, sent: object) => saveSetup(store, setup.parse(sent), store.now()) as any;
export const saved = (store: Store, sent: object) => {
  const said = save(store, sent);
  expect(said).toMatchObject({ saved: true });
  return said;
};
let events = 0;
export const play = (store: Store, id: string, more: object = {}) => {
  const said = countEvent(store, { player: id, key: `e${events++}`, at: store.now(), scores: [], actions: [{ name: "seen", amount: 1 }], ...more } as never, LOTS, store.now()) as any;
  expect(said.refused).toBeUndefined();
  return said;
};
export const players = (store: Store, ...ids: string[]) => ids.forEach((id) => play(store, id));
export const numberOf = (store: Store, id: string) => store.all<{ number: number }>("SELECT number FROM player WHERE external_id = ?", id)[0]!.number;
export const handleOf = (store: Store, id: string) => store.all<{ handle: string }>("SELECT handle FROM player WHERE external_id = ?", id)[0]!.handle;
/** A player as the game knows them after a sign-in. */
export const inGame = (store: Store, id: string): FriendsOf & { holder: Holder } => {
  store.all("UPDATE player SET device = 2 WHERE external_id = ?", id);
  return { holder: { id, handle: handleOf(store, id), until: Date.now() + 90 * 86_400_000 } };
};
export const befriend = (store: Store, one: string, ...others: string[]) => others.forEach((other) => expect(relate(store, { id: one }, { id: other }, { as: "friend", agreed: true }, LOTS, store.now())).toEqual({ is: "friend" }));
export const refused = (reason: string) => expect.objectContaining({ refused: reason });
/** The rows of the parts' own tables. */
export const rows = (store: Store, table: string) => store.all<{ n: number }>(`SELECT count(*) AS n FROM ${table}`)[0]!.n;
export const written = (store: Store) => store.told(Date.now()).rows_written as number;
