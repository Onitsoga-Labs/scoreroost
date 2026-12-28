import { createHmac } from "node:crypto";
import { DAY } from "./app-object/day";
import { settings } from "./settings";
import { allowed, mailOwners } from "./webhooks";

/*
 * That a site is the developer's: our code stands in a TXT record of its host, or in a file on it. The second place where a stranger makes our
 * Worker call something, so it follows the rules of webhooks.ts: the address is checked right before the call, no redirect is followed, we wait
 * 5 seconds, and we read 1 KB at most.
 */

const WAIT = 5000;
const MOST_BYTES = 1024;
const WEEK = 7 * DAY;
export const MOST_MISSES = 3;
// shortcut: 200 hosts a day is 1,400 listings a week. With more, ask them in parts over the day.
const A_RUN = 200;
const AT_ONCE = 6; // As many calls as a Worker can have open.
/** No new host after this long. The other jobs of the morning run after this one, in the same short life, so slow sites must not hold them up. */
const MOST_TIME = 60_000;

/** Worked out over the app and the host, so that we store none, and a proof of one app never counts for another. */
export function proofValue(env: Env, app: string, host: string) {
  const key = createHmac("sha256", env.BETTER_AUTH_SECRET).update("directory proof 1").digest();
  return `scoreroost=${createHmac("sha256", key).update(`${app}\n${host}`).digest("base64url")}`;
}

/** Where the developer puts the value. */
export const proofPlaces = (host: string) => ({ record: `_scoreroost.${host}`, file: `https://${host}/.well-known/scoreroost.txt` });

/** Whether a TXT record of the host is the value. Null when the resolver did not answer us, which says nothing about the site. */
async function inDns(name: string, value: string): Promise<boolean | null> {
  try {
    const res = await fetch(`https://cloudflare-dns.com/dns-query?${new URLSearchParams({ name, type: "TXT" })}`, {
      headers: { Accept: "application/dns-json" },
      redirect: "manual",
      signal: AbortSignal.timeout(WAIT),
    });
    if (!res.ok) {
      await res.body?.cancel();
      return null;
    }
    const { Answer = [] } = await res.json<{ Answer?: { type: number; data: string }[] }>();
    // 16 is TXT. A long record comes as several strings in quotes, one after the other.
    return Answer.some(({ type, data }) => type === 16 && (data.match(/"[^"]*"/g)?.map((part) => part.slice(1, -1)).join("") ?? data) === value);
  } catch {
    return null;
  }
}

/** Whether a line of the file is the value. */
async function inFile(env: Env, address: string, value: string) {
  if (!allowed(env, address)) return false;
  try {
    const res = await fetch(address, { headers: { "User-Agent": "ScoreRoost-Proof" }, redirect: "manual", signal: AbortSignal.timeout(WAIT) });
    const reader = res.body?.getReader();
    if (!reader) return false;
    const read = new Uint8Array(MOST_BYTES);
    let size = 0;
    while (res.status === 200 && size < MOST_BYTES) {
      const { done, value: part } = await reader.read();
      if (done) break;
      const fits = part.subarray(0, MOST_BYTES - size);
      read.set(fits, size);
      size += fits.length;
    }
    await reader.cancel();
    return new TextDecoder().decode(read.subarray(0, size)).split("\n").some((line) => line.trim() === value);
  } catch {
    return false;
  }
}

/** How the host shows our code now: "dns" or "file", false when it does not, and null when we could not tell. */
export async function lookUp(env: Env, app: string, host: string): Promise<"dns" | "file" | false | null> {
  const value = proofValue(env, app, host);
  const places = proofPlaces(host);
  const dns = await inDns(places.record, value);
  if (dns) return "dns";
  if (await inFile(env, places.file, value)) return "file";
  return dns === null ? null : false;
}

/** Tells the owners of the app's workspace. The mail names the host only. */
const tellLost = (env: Env, app: string, host: string) =>
  mailOwners(
    env,
    app,
    "We can no longer see that your site is yours",
    (name) => `Three weeks in a row we did not find our code at ${host}, so your app ${name} is not shown on the public game list now.\n\nPut the TXT record or the file back, check it in the settings of your app, and it waits for our yes again.\n`,
    "last",
  );

/**
 * Asks once a week for each listing that is shown or waits. It runs inside the daily cleanup. After 3 misses the listing is not shown any more,
 * and it waits for a new proof and a new yes. While the directory is off, nobody is called.
 */
export async function checkProofs(env: Env, now: number): Promise<string> {
  if ((await settings(env.DB)).directory !== "on") return "";
  const { results } = await env.DB.prepare(
    `SELECT app, url, shown_url FROM listing WHERE (shown_url IS NOT NULL OR (state = 'waiting' AND proved IS NOT NULL)) AND checked <= ? ORDER BY checked LIMIT ${A_RUN}`,
  )
    .bind(now - WEEK)
    .all<{ app: string; url: string; shown_url: string | null }>();
  let asked = 0;
  let lost = 0;
  const check = async ({ app, url, shown_url }: (typeof results)[number]) => {
    // The site that everybody is sent to counts. The one that waits for a yes can be another.
    const target = shown_url ?? url;
    const host = new URL(target).hostname;
    const same = new URL(url).hostname === host ? 1 : 0;
    const found = await lookUp(env, app, host);
    if (found === null) return;
    if (found) {
      await env.DB.prepare("UPDATE listing SET checked = ?1, misses = 0, proved = iif(?2, ?1, proved), how = iif(?2, ?3, how) WHERE app = ?4 AND ifnull(shown_url, url) = ?5")
        .bind(now, same, found, app, target)
        .run();
      return;
    }
    // Every value on the right is the one from before this statement, so `misses >= 2` is the third miss.
    const gone = `misses >= ${MOST_MISSES - 1}`;
    // 0: the old site was taken down, and the count of the next one starts.
    const misses = await env.DB.prepare(
      `UPDATE listing SET checked = ?1, misses = iif(${gone} AND NOT ?2, 0, misses + 1),
         shown_url = iif(${gone}, NULL, shown_url), shown_profile = iif(${gone}, NULL, shown_profile),
         state = iif(${gone} AND ?2 AND state = 'shown', 'waiting', state), proved = iif(${gone} AND ?2, NULL, proved), how = iif(${gone} AND ?2, NULL, how)
       WHERE app = ?3 AND ifnull(shown_url, url) = ?4 RETURNING misses`,
    )
      .bind(now, same, app, target)
      .first<number>("misses");
    if (misses !== null && (misses === 0 || misses >= MOST_MISSES)) {
      lost++;
      await tellLost(env, app, host);
    }
  };
  // Those that are left over have the oldest `checked`, so they come first tomorrow.
  for (const stop = Date.now() + MOST_TIME; asked < results.length && Date.now() < stop; asked += AT_ONCE) await Promise.all(results.slice(asked, asked + AT_ONCE).map(check));
  return results.length ? `${Math.min(asked, results.length)} proofs asked, ${lost} lost` : "";
}
