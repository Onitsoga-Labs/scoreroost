import { env } from "cloudflare:workers";

/** When the counts of this UTC day start again. */
export const midnight = (now = Date.now()) => new Date(now).setUTCHours(24, 0, 0, 0);

/**
 * Takes one of `most` places under one name. The first one starts the count, and the count ends at the `until` of that one.
 * One statement counts and takes, so that two requests cannot both have the last place. One row for each name, so that a full count costs no more to read than an empty one.
 * The rows are in Better Auth's table of short-lived values, which the daily cleanup empties. They say nothing about a person.
 */
export async function takeOne(name: string, most: number, until: number) {
  if (most < 1) return false;
  const { meta } = await env.DB.prepare(
    `INSERT INTO verification (id, identifier, value, expiresAt, createdAt, updatedAt) VALUES (?1, ?1, '1', ?2, ?3, ?3)
     ON CONFLICT (id) DO UPDATE SET value = iif(expiresAt > ?3, value + 1, 1), expiresAt = iif(expiresAt > ?3, expiresAt, excluded.expiresAt), updatedAt = ?3
     WHERE expiresAt <= ?3 OR value + 0 < ?4`,
  )
    .bind(name, new Date(until).toISOString(), new Date().toISOString(), most)
    .run();
  return meta.changes > 0;
}
export type Place = { name: string; most: number; until: number };
/** Takes one place under each of these names, or none at all. One statement too. When one of them is full it writes nothing, so a flood that finds it full costs no write. */
export async function takeAll(places: Place[]) {
  if (places.some(({ most }) => most < 1)) return false;
  const { meta } = await env.DB.prepare(
    `INSERT INTO verification (id, identifier, value, expiresAt, createdAt, updatedAt)
     SELECT value ->> 'name', value ->> 'name', '1', value ->> 'until', ?2, ?2 FROM json_each(?1)
     WHERE NOT EXISTS (SELECT 1 FROM json_each(?1) p JOIN verification v ON v.id = p.value ->> 'name' WHERE v.expiresAt > ?2 AND v.value + 0 >= p.value ->> 'most')
     ON CONFLICT (id) DO UPDATE SET value = iif(expiresAt > ?2, value + 1, 1), expiresAt = iif(expiresAt > ?2, expiresAt, excluded.expiresAt), updatedAt = ?2`,
  )
    .bind(JSON.stringify(places.map((place) => ({ ...place, until: new Date(place.until).toISOString() }))), new Date().toISOString())
    .run();
  return meta.changes > 0;
}
/** Gives one place back, for something that did not happen after all. */
export const giveBack = (name: string) => env.DB.prepare("UPDATE verification SET value = value - 1 WHERE id = ? AND value + 0 > 0").bind(name).run();
/** Whether all the places under one name are taken. */
export const isFull = async (name: string, most: number) =>
  !!(await env.DB.prepare("SELECT 1 FROM verification WHERE id = ? AND expiresAt > ? AND value + 0 >= ?").bind(name, new Date().toISOString(), most).first());

/** Saves of spending limits a day, for one person. They go on when the database has no writes left, so without an end somebody could take the rest, which is for deletions. */
export const maySaveLimits = (user: string) => takeOne(`limits saved by ${user}`, 100, midnight());

/** New agents a day, for all visitors together. One registration writes about ten rows, and needs no key, so a stranger could use up the day's writes of D1. Agents that are in go on as before. */
export const NEW_AGENTS = { name: "agents registered", most: 1000 };

/** Who asks, for a count that lasts a minute. The address is never stored. */
export const visitorOf = (request: Request, bits?: 48) => homeOf(request.headers.get("CF-Connecting-IP") ?? "none", bits);

/**
 * A provider gives one home up to 2^72 IPv6 addresses, so the first 56 bits of one count for all of them.
 * With `bits` 48, a whole site counts as one, for what is dear to make: one site holds 256 such homes.
 */
export function homeOf(address: string, bits?: 48) {
  if (!address.includes(":")) return address;
  const [head = [], tail] = address.split("::").map((side) => side.split(":").filter(Boolean));
  const [a, b, c, d] = tail ? [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill("0"), ...tail] : head;
  return (bits ? [a, b, c] : [a, b, c, (parseInt(d ?? "0", 16) >> 8).toString(16)]).join(":");
}
