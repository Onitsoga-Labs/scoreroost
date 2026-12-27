import { CONFIG_LIMITS } from "../numbers";
import { type ConfigItem, type Json, bytesOf } from "../schemas";
import { valuesInTests } from "./experiment";
import { segmentsOf } from "./segment";
import { rulesOf } from "./setup";
import { type Store, iso, numberOf } from "./store";

/**
 * Live config: named values that a game reads when it starts. Everybody with the public key can read them, so nothing here is about a player.
 * A value can have others for the players of a segment (`for`). Only the read of one player goes by them, and it never says that there are any.
 */

export type For = { segment: string; value: Json }[] | null;
type Value = { key: string; value: Json; note: string | null; for: For; changed: number };
export const configOf = (store: Store) =>
  store
    .all<{ key: string; value_json: string; note: string | null; for_json: string | null; changed: number }>("SELECT key, value_json, note, for_json, changed FROM config ORDER BY key")
    .map(({ value_json, for_json, ...one }): Value => ({ ...one, value: JSON.parse(value_json), for: for_json === null ? null : JSON.parse(for_json) }));

/** In the form that a save takes. */
const sent = ({ key, value, note, for: by }: Value) => ({ key, value, ...(note !== null && { note }), ...(by && { for: by }) });
export const readConfig = (store: Store) => configOf(store).map(sent);
/** For the developer's page. */
export const describeConfig = (store: Store) => configOf(store).map(({ changed, ...one }) => ({ ...one, changed_at: iso(changed) }));
/** For everybody. `fromEntries` makes a key such as `__proto__` plain data too. A note and `for` are never in it. */
export const publicConfig = (store: Store) => ({ values: Object.fromEntries(configOf(store).map(({ key, value }) => [key, value])) });

/**
 * The values of one player: of each `for`, the first segment that they are in, and then those of the A/B tests that run. It has the form of `publicConfig` for everybody, so a player who said no,
 * or whom we do not know, sees nothing else than the defaults. A test is the one exception: an id that we do not know yet gets its variant, or the first start of a game would show another value than the second one.
 */
export function configFor(store: Store, id: string, now: number) {
  const all = configOf(store);
  const named = new Set(all.flatMap((one) => one.for?.map(({ segment }) => segment) ?? []));
  const player = named.size ? numberOf(store, id) : undefined;
  const setup = player && rulesOf(store);
  const mine = new Set(setup ? segmentsOf(store, setup, setup.segments.filter(({ key }) => named.has(key)), player, now).map(({ key }) => key) : []);
  const tested = valuesInTests(store, id, now);
  return { values: Object.fromEntries(all.map(({ key, value, for: by }) => [key, tested.get(key) ?? by?.find(({ segment }) => mine.has(segment))?.value ?? value])) };
}

/** The same for the developer's server, which hears when there is no such player. */
export const configOfPlayer = (store: Store, id: string, now: number) => (store.all("SELECT 1 FROM player WHERE external_id = ?", id).length ? configFor(store, id, now) : { refused: "no_player" as const });

export const configLines = (store: Store) => configOf(store).map((one) => ({ config: { ...sent(one), changed_at: iso(one.changed) } }));
/** One line of a copy. What is there stays, as with every line. */
export const restoreConfig = (store: Store, { key, value, note = null, for: by, changed_at }: ConfigItem & { changed_at?: number }, now: number) =>
  store.all("INSERT INTO config (key, value_json, note, for_json, changed) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING", key, JSON.stringify(value), note, by ? JSON.stringify(by) : null, changed_at ?? now);
/** After a restore the values are those of now and the segments those of the copy. A value for a segment that the copy does not have goes, so that no name dangles. */
export function dropLostSegments(store: Store) {
  const there = new Set(rulesOf(store).segments.map(({ key }) => key));
  for (const { key, for: by } of configOf(store)) {
    const left = by?.filter(({ segment }) => there.has(segment));
    if (left && left.length < by!.length) store.all("UPDATE config SET for_json = ? WHERE key = ?", left.length ? JSON.stringify(left) : null, key);
  }
}

const KIND = { boolean: "true or false", number: "a number", string: "a text", list: "a list", object: "an object", null: "null" };
export const kindOf = (value: Json) => KIND[value === null ? "null" : Array.isArray(value) ? "list" : (typeof value as "boolean" | "number" | "string" | "object")];
export const short = (value: Json) => {
  const text = JSON.stringify(value);
  return `\`${text.length > 80 ? `${text.slice(0, 80)}…` : text}\``;
};

const byInWords = (by: For) => (by ? ` ${by.map(({ segment, value }) => `Players in the segment \`${segment}\` get ${short(value)}.`).join(" ")}${by.length > 1 ? " For a player in more than one of them, the first one counts." : ""}` : "");

/** What a save does with one value, in plain words. */
export function configInWords({ key, value, note, for: by }: ConfigItem, old?: { value: Json; note: string | null; for?: For }) {
  if (value === null) return old ? `The value \`${key}\` is removed. It was ${short(old.value)}. A game that reads it uses its own default.` : `There is no value \`${key}\`, so nothing changes.`;
  if (!old) return `A new value, ${short(value)}. Anyone with a public key can read it.${byInWords(by ?? null)}`;
  const same = by === undefined || JSON.stringify(by) === JSON.stringify(old.for ?? null);
  const noted = `${note !== undefined && note !== old.note ? " Its note changes." : ""}${same ? "" : by ? byInWords(by) : " Players in a segment now get the same value as everyone else."}`;
  if (JSON.stringify(value) === JSON.stringify(old.value)) return `It stays ${short(value)}.${noted}`;
  const [was, is] = [kindOf(old.value), kindOf(value)];
  return `It changes from ${short(old.value)} to ${short(value)}.${was === is ? "" : ` It was ${was} and is now ${is}. Versions of your game that are already out may not expect that.`}${noted}`;
}

type Saved = { key: string; result: "created" | "changed" | "same" | "removed"; reads: string };

/** How much of the room of live config this takes. The values for segments count too: a player's read has no more room than that of everybody. */
export const configBytes = (values: { value: Json; for: For }[]) => values.reduce((sum, { value, for: by }) => sum + bytesOf(value) + (by ?? []).reduce((more, one) => more + bytesOf(one.value), 0), 0);

/** What a save would do with the values that it names. With `complete` the values that it leaves out are removed. It writes nothing itself. */
export function planConfig(store: Store, sent: ConfigItem[], complete: boolean): { refused: "config_too_large" } | { config: Saved[]; removed: string[]; after: { key: string; value: Json; for: For }[]; writes: (() => void)[] } {
  const after = new Map(configOf(store).map((one) => [one.key, one]));
  const writes: (() => void)[] = [];
  const remove = (key: string) => {
    after.delete(key);
    writes.push(() => store.all("DELETE FROM config WHERE key = ?", key));
  };
  const removed = complete ? [...after.keys()].filter((key) => !sent.some((one) => one.key === key)) : [];
  removed.forEach(remove);
  const config = sent.map((one): Saved => {
    const old = after.get(one.key);
    const reads = configInWords(one, old);
    if (one.value === null) {
      if (old) remove(one.key);
      return { key: one.key, result: old ? "removed" : "same", reads };
    }
    const json = JSON.stringify(one.value);
    const note = one.note === undefined ? (old?.note ?? null) : one.note; // Left out, the note stays.
    const by = one.for === undefined ? (old?.for ?? null) : one.for; // And `for` too.
    const byJson = by && JSON.stringify(by);
    if (old && json === JSON.stringify(old.value) && note === old.note && byJson === (old.for && JSON.stringify(old.for))) return { key: one.key, result: "same", reads };
    const now = store.now();
    after.set(one.key, { key: one.key, value: one.value, note, for: by, changed: now });
    writes.push(() =>
      store.all(
        "INSERT INTO config (key, value_json, note, for_json, changed) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT (key) DO UPDATE SET value_json = ?2, note = ?3, for_json = ?4, changed = ?5",
        one.key, json, note, byJson, now,
      ),
    );
    return { key: one.key, result: old ? "changed" : "created", reads };
  });
  return after.size > CONFIG_LIMITS.values || configBytes([...after.values()]) > CONFIG_LIMITS.together ? { refused: "config_too_large" } : { config, removed, after: [...after.values()], writes };
}
