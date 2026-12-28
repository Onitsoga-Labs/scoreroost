import { z } from "zod";
import { CODES_DAYS } from "../end-dates";
import type { Room } from "../guard";
import { lettersOf } from "../letters";
import { GIFT_CODES as MOST } from "../numbers";
import { type CodeBatchInput, type Gift, gift, moment, sentBy } from "../schemas";
import { type Caller, cannotGive, gaveInKeys, giveAll, goalOf, namesIn, ownerCall } from "./items";
import { GAME_KEY, callerNumber, isMade, partCall } from "./made";
import { queue } from "./outbox";
import type { PartLife } from "./parts";
import type { Refusal } from "./score";
import { type Refused, rulesOf } from "./setup";
import { DAY, type Store, dateOf, iso, numberOf } from "./store";

/** Gift codes. A batch is what one code of many players or many codes of one player give. No code is stored: what is here are keyed hashes, and the key is in no copy. All times are by our clock. */

const PIECE = 5000; // Rows of one step of the clean-up.
const LETTERS = 12;

type Batch = { id: number; key: string; title: string; gives_json: string; code: string | null; most: number | null; used: number; made: number; from: z.output<typeof sentBy>; starts: number | null; ends: number };
/** One that was deleted has no key that anybody can send, and ended in 1970. The clean-up takes it with its codes, because these can be too many for one change. */
const GONE = "ends > 0";
const batchOf = (store: Store, key: string) => store.all<Batch>(`SELECT * FROM code_batch WHERE key = ? AND ${GONE}`, key)[0];
const hashOf = (store: Store, code: string) => store.hash(`gift_code ${code}`);

/** How many codes that work once each batch still has. One read of them for all batches, because no index has the batch. */
const unusedOf = (store: Store) => new Map(store.all<{ batch: number; n: number }>("SELECT batch, count(*) AS n FROM code_once GROUP BY batch").map(({ batch, n }) => [batch, n]));
/** A batch as the developer reads it. Never a code. `left`: how often it can still be used. */
function lineOf(store: Store, { id, key, title, gives_json, code, most, used, made, from, starts, ends }: Batch, unused = unusedOf(store)) {
  const left = code === null ? (unused.get(id) ?? 0) : Math.max(0, most! - used);
  return { key, title, gives: JSON.parse(gives_json) as Gift[], shared: code !== null, most, from, starts: iso(starts), ends: iso(ends), used, made, left };
}
export type BatchLine = ReturnType<typeof lineOf>;

/** Every batch, the newest first. */
export function listBatches(store: Store) {
  const batches = store.all<Batch>(`SELECT * FROM code_batch WHERE ${GONE} ORDER BY id DESC`);
  const unused = batches.length ? unusedOf(store) : undefined;
  return { batches: batches.map((batch) => lineOf(store, batch, unused)) };
}

/** The batches, how often codes were used, and how often they still can be. */
export function countCodes(store: Store) {
  const { batches } = listBatches(store);
  const open = batches.filter(({ ends }) => Date.parse(ends) > store.now() - store.offset);
  return { batches: batches.length, used: batches.reduce((sum, { used }) => sum + used, 0), left: open.reduce((sum, { left }) => sum + left, 0) };
}

const wrong = (field: string, message: string): Refused => ({ refused: "bad_request", issues: [{ field, message }] });

/** Why a batch can't give these, or null. What is off gives nothing, so nobody makes codes for it. */
function wrongGifts(store: Store, gives: Gift[]): Refused | null {
  const setup = rulesOf(store);
  const names = namesIn(gives);
  if (!names.currencies.every((key) => setup.currencies.some((one) => one.key === key && !one.off))) return { refused: "unknown_currency" };
  const item = names.items.find((key) => !setup.items.some((one) => one.key === key && !one.off));
  if (item !== undefined) return { refused: "unknown_item", item };
  const goal = names.goals.find((key) => !goalOf(setup, key));
  if (goal === undefined) return null;
  return setup.goals.some((one) => one.key === goal && !one.off) ? wrong("gives", "A code can give an achievement or a quest of one player only, and none that the game itself can send.") : { refused: "unknown_goal", goal };
}

/** Makes a batch, or changes the one with this key. Once players used it, only its title, its limit and its end can change. An end in the past stops it now, also before it began. */
export function saveBatch(store: Store, key: string, sent: CodeBatchInput, budget: Room, now: number): Refused | { result: "created" | "changed" | "same"; batch: BatchLine } {
  const real = now - store.offset;
  const refuse = (refused: Refused) => (store.refuse(refused.refused), refused);
  const old = batchOf(store, key);
  const code = sent.code === undefined ? (old?.code ?? null) : hashOf(store, sent.code);
  const most = sent.most ?? old?.most ?? null;
  const gives_json = JSON.stringify(sent.gives);
  if (old && (old.code === null) !== (code === null)) return refuse(wrong("code", "This batch has codes that work once. Make another batch for one code that many players share."));
  if (code === null ? most !== null : most === null) return refuse(wrong("most", "Send `most` with `code`, and only with it."));
  const ends = sent.ends === old?.ends || (old && sent.ends > real) ? sent.ends : old ? real : sent.ends;
  if (!old && ends <= real) return refuse(wrong("ends", "`ends` must be in the future."));
  if (ends > real && sent.starts !== null && sent.starts >= ends) return refuse(wrong("ends", "`ends` must be after `starts`."));
  if (ends > real + MOST.days * DAY) return refuse(wrong("ends", `\`ends\` can be ${MOST.days} days away at most.`));
  if (old?.used && (old.gives_json !== gives_json || old.code !== code || old.from !== sent.from || old.starts !== sent.starts)) return refuse({ refused: "gift_code_started" });
  const gifts = old?.gives_json === gives_json ? null : wrongGifts(store, sent.gives);
  if (gifts) return refuse(gifts);
  if (code !== null && code !== old?.code && store.all("SELECT 1 FROM code_batch WHERE code = ?1 UNION ALL SELECT 1 FROM code_once WHERE code = ?1", code).length) return refuse(wrong("code", "Another batch has this code already. Choose another code, or delete that batch and try again tomorrow."));
  if (!old && store.all<{ n: number }>(`SELECT count(*) AS n FROM code_batch WHERE ${GONE}`)[0]!.n >= MOST.batches) return refuse({ refused: "gift_codes_full" });
  if (old && old.title === sent.title && old.gives_json === gives_json && old.code === code && old.most === most && old.from === sent.from && old.starts === sent.starts && old.ends === ends) return { result: "same", batch: lineOf(store, old) };
  return partCall(store, budget, "items", "server", now, () => {
    store.all(
      `INSERT INTO code_batch (key, title, gives_json, code, most, "from", starts, ends) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (key) DO UPDATE SET title = excluded.title, gives_json = excluded.gives_json, code = excluded.code, most = excluded.most, "from" = excluded."from", starts = excluded.starts, ends = excluded.ends`,
      key, sent.title, gives_json, code, most, sent.from, sent.starts, ends,
    );
    return { result: old ? ("changed" as const) : ("created" as const), batch: lineOf(store, batchOf(store, key)!) };
  });
}

/** Its codes stop at once. What players got stays. No budget stops it, and one that is not there is fine too. */
export function deleteBatch(store: Store, key: string, now: number): { deleted: boolean } {
  const old = batchOf(store, key);
  if (old) store.change(now, () => store.all("UPDATE code_batch SET key = 'gone ' || id, title = '', gives_json = '[]', code = NULL, starts = NULL, ends = 0 WHERE id = ?", old.id));
  return { deleted: !!old };
}

const MADE = "gift codes made"; // In `kv`: how many the app made on which day.
export const forgetMade = (store: Store) => void store.kv.delete(MADE);
/** Makes codes that work once. They are in this one answer and nowhere else, so the same call again can't show them. */
export function makeCodes(store: Store, key: string, count: number, sent: string, budget: Room, now: number): Refused | { codes: string[] } {
  const refuse = (refused: Refused) => (store.refuse(refused.refused), refused);
  const batch = batchOf(store, key);
  if (!batch) return refuse({ refused: "unknown_gift_codes" });
  if (batch.code !== null) return refuse(wrong("code", "All players share the one code of this batch. Make another batch for codes that work once."));
  const once = `gift codes ${sent}`; // Calls without a player keep their key under player 0.
  if (store.all("SELECT 1 FROM event_key WHERE player = 0 AND key = ?", once).length) return refuse({ refused: "codes_shown" });
  const today = dateOf(now - store.offset);
  const before = store.kv.get<{ day: string; made: number }>(MADE);
  const made = before?.day === today ? before.made : 0;
  const [{ unused }] = store.all<{ unused: number }>(`SELECT count(*) AS unused FROM code_once JOIN code_batch ON code_batch.id = batch WHERE ${GONE}`) as [{ unused: number }];
  if (unused + count > MOST.unused || made + count > MOST.a_day) return refuse({ refused: "gift_codes_full" });
  return partCall(store, budget, "items", "server", now, () => {
    const codes = Array.from({ length: count }, () => lettersOf(LETTERS));
    store.all("INSERT INTO code_once (code, batch) SELECT value, ? FROM json_each(?)", batch.id, JSON.stringify(codes.map((code) => hashOf(store, code))));
    store.all("UPDATE code_batch SET made = made + ? WHERE id = ?", count, batch.id);
    store.all("INSERT INTO event_key (player, key, received) VALUES (0, ?, ?)", once, now);
    store.kv.put(MADE, { day: today, made: made + count });
    return { codes: codes.map((code) => code.match(/.{4}/g)!.join("-")) };
  });
}

/** Which doors to the codes that many share are closed, because too many wrong ones came: worker/gift-code-tries.ts. */
export type Closed = { player: boolean; guests: boolean };
/** `made`: a wrong code came from a guest that the game made, so it counts for all of these too. */
export type Redeemed = (Refusal & { made?: true }) | { duplicate: true } | { duplicate: false; batch: string; title: string; gave: Gift[] };
/** The batch, while its codes work. */
const works = (batch: Batch | undefined, real: number) => (batch && (batch.starts ?? 0) <= real && real < batch.ends && (batch.most === null || batch.used < batch.most) ? batch : undefined);
const hasUsed = (store: Store, player: number, batch: Batch) => store.all("SELECT 1 FROM code_used WHERE player = ? AND batch = ?", player, batch.id).length > 0;
const sharedOf = (store: Store, hash: string) => store.all<Batch>(`SELECT * FROM code_batch WHERE code = ? AND ${GONE}`, hash)[0];
const onceOf = (store: Store, hash: string) => store.all<Batch>("SELECT code_batch.* FROM code_once JOIN code_batch ON code_batch.id = batch WHERE code_once.code = ?", hash)[0];

/**
 * Whether this code may be a guess at one that many share, so that it has to be counted. It only reads.
 * Not without such a code in the app, and not for a call that was counted before, a code that works once, or one that this player used: these say nothing new, and cost no write in the database.
 */
export function isGuess(store: Store, who: Caller, code: string, sent: string, now: number): boolean {
  const [hash, real, number] = [hashOf(store, code), now - store.offset, callerNumber(store, who)];
  if (number === undefined || !store.all(`SELECT 1 FROM code_batch WHERE code IS NOT NULL AND ifnull(starts, 0) <= ?1 AND ends > ?1 AND used < most`, real).length) return false;
  if (store.all("SELECT 1 FROM event_key WHERE player = ? AND key = ?", number, "id" in who ? sent : GAME_KEY + sent).length || onceOf(store, hash)) return false;
  const shared = works(sharedOf(store, hash), real);
  return !shared || !hasUsed(store, number, shared);
}

/** A player uses a code. Whatever refuses it does not use it up. One that works once is found also behind a closed door, because nobody can guess it. */
export function redeemCode(store: Store, who: Caller, code: string, closed: Closed, sent: string, budget: Room, now: number): Redeemed {
  const [hash, real, number] = [hashOf(store, code), now - store.offset, callerNumber(store, who)];
  const guest = number !== undefined && isMade(store, number);
  const shut = closed.player || (guest && closed.guests);
  const shared = shut ? undefined : sharedOf(store, hash);
  const found = shared ?? onceOf(store, hash);
  const batch = works(found, real);
  return ownerCall<Exclude<Redeemed, { refused: string } | { duplicate: true }>>(store, "gift_code", who, batch?.from ?? "everyone", sent, budget, now, (player) => {
    if (!batch) return shut && !found ? { refused: "gift_code_tries" } : { refused: "wrong_gift_code", ...(guest && { made: true }) };
    if (hasUsed(store, player.number, batch)) return { refused: "gift_code_had" };
    const gives = JSON.parse(batch.gives_json) as Gift[];
    const none = cannotGive(store, player, gives, now);
    if (none) return none;
    return () => {
      if (!shared) store.all("DELETE FROM code_once WHERE code = ?", hash);
      store.all("UPDATE code_batch SET used = used + 1 WHERE id = ?", batch.id);
      store.all("INSERT INTO code_used (player, batch, at) VALUES (?, ?, ?)", player.number, batch.id, real);
      const gave = gaveInKeys(rulesOf(store), giveAll(store, player, gives, `code:${batch.key}`, now));
      queue(store, "gift_code.redeemed", { player: player.id, batch: batch.key, gave }, now);
      return { duplicate: false, batch: batch.key, title: batch.title, gave };
    };
  });
}

/** The batches that a player used a code of, the first one first. It reads two rows for each. */
const usedBy = (store: Store, player: number) => store.all<{ key: string; title: string; at: number }>(`SELECT key, title, at FROM code_used JOIN code_batch ON code_batch.id = batch WHERE player = ? AND ${GONE} ORDER BY at`, player);
/** The same for our page of the player. */
export function codesOf(store: Store, id: string) {
  const player = numberOf(store, id);
  return { codes: player === undefined ? [] : usedBy(store, player).map(({ key, title, at }) => ({ batch: key, title, used_at: iso(at) })) };
}

/* ---- The lines of a copy. Codes are in them as hashes, which open nothing in another copy. ---- */

const text = z.string().min(1).max(200);
const hash = z.string().min(1).max(200);
const batchLine = z.strictObject({
  code_batch: z.strictObject({ key: text, title: text, gives: z.array(gift), code: hash.optional(), most: z.int().optional(), used: z.int().min(0), made: z.int().min(0), from: sentBy, starts: moment.nullable(), ends: moment }),
});
const onceLine = z.strictObject({ codes_of: text, code_hashes: z.array(hash) });
const usedLine = z.strictObject({ codes_used_of: text, used_by: z.array(z.strictObject({ player: text, at: moment })) });
const LINES = 500; // Codes, or players, of one line of a copy.

export const giftCodesLife: PartLife = {
  remove(store, player) {
    store.all("DELETE FROM code_used WHERE player = ?", player);
  },
  // Who used a code as a guest can't use it once more.
  merge(store, guest, stays) {
    store.all("UPDATE OR IGNORE code_used SET player = ? WHERE player = ?", stays, guest);
  },
  // A batch with its codes, by our clock. The batch goes last, or its codes would stay for ever.
  clean(store, now) {
    const ended = store.all<{ id: number }>("SELECT id FROM code_batch WHERE ends < ?", now - store.offset - CODES_DAYS * DAY);
    if (!ended.length) return false;
    const ids = JSON.stringify(ended.map(({ id }) => id));
    for (const [table, key] of [["code_once", "code"], ["code_used", "player, batch"]] as const) {
      if (store.all(`DELETE FROM ${table} WHERE (${key}) IN (SELECT ${key} FROM ${table} WHERE batch IN (SELECT value FROM json_each(?)) LIMIT ${PIECE}) RETURNING 1`, ids).length === PIECE) return true;
    }
    store.all("DELETE FROM code_batch WHERE id IN (SELECT value FROM json_each(?))", ids);
    return false;
  },
  copy(store, player) {
    const gift_codes = usedBy(store, player).map(({ title, at }) => ({ title, used_at: iso(at) }));
    return gift_codes.length ? { gift_codes } : {};
  },
  // All batches first. Then the codes and the uses, each table once from its start, because no index has the batch. `after`: the table, and the last row that was read.
  appLines(store, after) {
    const keys = new Map(store.all<{ id: number; key: string }>(`SELECT id, key FROM code_batch WHERE ${GONE}`).map(({ id, key }) => [id, key]));
    if (after === null) {
      const lines = store.all<Batch>(`SELECT * FROM code_batch WHERE ${GONE} ORDER BY id`).map(({ key, title, gives_json, code, most, used, made, from, starts, ends }) => ({
        code_batch: { key, title, gives: JSON.parse(gives_json), ...(code !== null && { code }), ...(most !== null && { most }), used, made, from, starts: iso(starts), ends: iso(ends) },
      }));
      return { lines, next: lines.length ? JSON.stringify(["once", ""]) : null };
    }
    /** The rows of one piece by their batch. One that was deleted has no line. */
    const byBatch = <Of extends { batch: number }>(rows: Of[]) => [...Map.groupBy(rows, ({ batch }) => batch)].flatMap(([batch, all]) => (keys.has(batch) ? [[keys.get(batch)!, all] as const] : []));
    const [what, ...last] = JSON.parse(after) as ["once", string] | ["used", number, number];
    if (what === "once") {
      const rows = store.all<{ code: string; batch: number }>("SELECT code, batch FROM code_once WHERE code > ? ORDER BY code LIMIT ?", ...last, LINES);
      return { lines: byBatch(rows).map(([key, all]) => ({ codes_of: key, code_hashes: all.map(({ code }) => code) })), next: JSON.stringify(rows.length === LINES ? ["once", rows.at(-1)!.code] : ["used", 0, 0]) };
    }
    const rows = store.all<{ player: number; batch: number; at: number; id: string }>("SELECT player, batch, at, external_id AS id FROM code_used JOIN player ON number = player WHERE (player, batch) > (?, ?) ORDER BY player, batch LIMIT ?", ...last, LINES);
    const end = rows.at(-1);
    return { lines: byBatch(rows).map(([key, all]) => ({ codes_used_of: key, used_by: all.map(({ id, at }) => ({ player: id, at: iso(at) })) })), next: rows.length === LINES ? JSON.stringify(["used", end!.player, end!.batch]) : null };
  },
  shapes: [batchLine, onceLine, usedLine],
  // Codes and players of now come after the older copy, so a batch that it does not have is left out: worker/restore-rules.ts.
  restore(store, line) {
    if ("code_batch" in (line as object)) {
      const { key, title, gives, code, most, used, made, from, starts, ends } = (line as z.output<typeof batchLine>).code_batch;
      store.all('INSERT INTO code_batch (key, title, gives_json, code, most, used, made, "from", starts, ends) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING', key, title, JSON.stringify(gives), code ?? null, most ?? null, used, made, from, starts, ends);
    } else if ("codes_of" in (line as object)) {
      const { codes_of, code_hashes } = line as z.output<typeof onceLine>;
      store.all("INSERT INTO code_once (code, batch) SELECT value, code_batch.id FROM json_each(?) JOIN code_batch ON code_batch.key = ? AND code_batch.code IS NULL WHERE true ON CONFLICT DO NOTHING", JSON.stringify(code_hashes), codes_of);
    } else if ("codes_used_of" in (line as object)) {
      const { codes_used_of, used_by } = line as z.output<typeof usedLine>;
      const batch = batchOf(store, codes_used_of);
      for (const { player, at } of batch ? used_by : []) {
        const number = numberOf(store, player);
        if (number !== undefined) store.all("INSERT INTO code_used (player, batch, at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING", number, batch!.id, at);
      }
    } else return false;
    return true;
  },
};
