import type { Platforms } from "../contract";
import { PLATFORM } from "./stats";
import { DAY, type Store, dateOf } from "./store";

/**
 * On which platforms a game is opened, for its players: everywhere, and in the country of the one who asks.
 * It comes from the counts of `open_day`, which name nobody, and never from what `player_source` has of a player. The store stays with the developer.
 */
const DAYS = 30;
/** With fewer opens a share would say something about a few people, so there is none. */
const LEAST = 100;
/** A platform with less goes into `other`, in percent. */
const SMALL = 5;

export const platformsShown = (store: Store) => !!store.all<{ on: number }>("SELECT show_platforms AS \"on\" FROM meta")[0]!.on;

type Count = { platform: string; opens: number };
export type Opens = Count & { country: string };
/** In one read of the days, which can be some ten thousand rows. The object keeps the answer for an hour. */
export const opensByCountry = (store: Store, now: number) =>
  store.all<Opens>(`SELECT country, ${PLATFORM} AS platform, sum(count) AS opens FROM open_day WHERE day >= ? GROUP BY 1, 2`, dateOf(now - store.offset - (DAYS - 1) * DAY));

function shares(counts: Count[]): Platforms["everywhere"] {
  const sum = counts.reduce((n, { opens }) => n + opens, 0);
  if (sum < LEAST) return null;
  const all = new Map<string, number>();
  const add = (name: string, opens: number) => all.set(name, (all.get(name) ?? 0) + opens);
  for (const [platform, some] of Map.groupBy(counts, (one) => one.platform)) {
    const opens = some.reduce((n, one) => n + one.opens, 0);
    add((opens * 100) / sum < SMALL ? "other" : platform, opens);
  }
  return [...all].map(([platform, opens]) => ({ platform, percent: Math.round((opens * 100) / sum) })).sort((a, b) => Number(a.platform === "other") - Number(b.platform === "other") || b.percent - a.percent || (a.platform < b.platform ? -1 : 1));
}

/** `country` is two capital letters, or "unknown", which is no place to tell anything about. */
export function platformsFor(opens: Opens[], country: string): Platforms {
  const known = country !== "unknown";
  return { days: DAYS, everywhere: shares(opens), country: known ? country : null, in_country: known ? shares(opens.filter((one) => one.country === country)) : null };
}
