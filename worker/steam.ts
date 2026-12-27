import { createHash } from "node:crypto";
import { z } from "zod";
import { isDown } from "./provider-token";
import type { Reason } from "./reasons";
import { report } from "./report";

/**
 * Every call to Steam, at one fixed host. The studio's publisher key goes in a header, so it stands in no address. Neither the key, a ticket nor a SteamID is stored here,
 * logged or part of an error. Valve's pages do not show what these calls answer, so every answer that we do not know counts as none.
 */
const HOST = "https://partner.steam-api.com";
const MOST_BYTES = 4096;
const MOST_BYTES_OF_LIST = 2 * 1024 * 1024; // Valve allows 10,000 leaderboards.
const MOST_BYTES_OF_PAGE = 8 * 1024 * 1024; // Nobody knows how many accounts one page has. This holds about 400,000.
const PAUSE = 60_000;

/**
 * Valve slows down an address that asks with a wrong key, and Workers share theirs. So after a 401 or 403 this isolate does not ask again with that key for a minute.
 * By the hash of the key: a new key is asked at once.
 */
const refused = new Map<string, number>();
/** For the tests. */
export const forgetRefusals = () => refused.clear();
const nameOf = (app: number, key: string) => createHash("sha256").update(`${app} ${key}`).digest("base64");
/** Whether Steam refused this key for this app a moment ago. */
export const isPaused = (app: number, key: string) => (refused.get(nameOf(app, key)) ?? 0) > Date.now();

/** At most so many bytes of an answer as JSON, or null when it is longer or no JSON. */
export async function bodyOf(res: Response, most: number): Promise<unknown> {
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of res.body ?? []) {
    size += part.length;
    if (size > most) return null; // Leaving the loop ends the stream.
    parts.push(part);
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString());
  } catch {
    return null;
  }
}

export const WAIT = 4000; // For one answer.
const DELETED = "ISteamUser/GetDeletedSteamIDs/v1"; // The only call that is about the key and not about one app.
/** The status, and the answer when it is wanted, up to `reads` bytes. Null when Steam did not answer in time. What a POST sends goes in its body, so that no SteamID stands in an address. */
async function ask(path: string, app: number, key: string, more: Record<string, string> = {}, reads = 0, method: "GET" | "POST" = "GET") {
  try {
    const sent = new URLSearchParams({ ...(path !== DELETED && { appid: String(app) }), ...more });
    const post = method === "POST";
    const res = await fetch(`${HOST}/${path}/${post ? "" : `?${sent}`}`, { method, headers: { "x-webapi-key": key }, ...(post && { body: sent }), redirect: "manual", signal: AbortSignal.timeout(WAIT) });
    const { status } = res;
    if (status === 401 || status === 403) {
      if (refused.size >= 500) refused.clear();
      refused.set(nameOf(app, key), Date.now() + PAUSE);
    }
    if (reads && status === 200) return { status, body: await bodyOf(res, reads) };
    await res.body?.cancel();
    return { status, body: null };
  } catch {
    return null; // The error can hold the address, and the ticket is in it.
  }
}
const LIST = "ISteamLeaderboards/GetLeaderboardsForGame/v2";

/** The answers that we expect, from what is known of this call and not from Valve's page. Of the first one only these two are read: the owner of a borrowed game and the bans are dropped here. */
const passed = z.object({ response: z.object({ params: z.object({ result: z.literal("OK"), steamid: z.string().regex(/^765611\d{11}$/) }) }) });
const failed = z.object({ response: z.object({ error: z.object({ errorcode: z.int() }) }) });

/** The SteamID of the player who got this ticket for this `identity`, or why not. */
export async function whoIsOnSteam(app: number, key: string, ticket: string, identity: string): Promise<{ who: string } | { no: Reason }> {
  const said = await ask("ISteamUserAuth/AuthenticateUserTicket/v1", app, key, { ticket, identity }, MOST_BYTES);
  if (!said || isDown(said.status)) return { no: "sign_in_unavailable" };
  const { status, body } = said;
  if (status === 401 || status === 403) return { no: "steam_refused" };
  if (status === 400) return { no: "wrong_sign_in" };
  const { data } = passed.safeParse(body);
  if (data) return { who: data.response.params.steamid };
  if (failed.safeParse(body).success) return { no: "wrong_sign_in" };
  unknownAnswer(status);
  return { no: "sign_in_unavailable" };
}
/** The desk hears of it with the status only: an answer can hold a SteamID. */
const unknownAnswer = (status: number) => report({ event: "steam_answer_unknown", name: "SteamAnswer", message: `Status ${status}` });

/** A guess too. Valve's page names what it takes, and not what it answers. */
const listed = z.object({ response: z.object({ leaderboards: z.array(z.object({ id: z.int().min(1).max(2 ** 32 - 1), name: z.string().max(1000) })) }) });

/** The leaderboards of a Steam app, or why there are none to show. An app without one answers with an empty list. */
export async function leaderboardsOf(app: number, key: string): Promise<{ leaderboards: { id: number; name: string }[] } | { no: Reason }> {
  if (isPaused(app, key)) return { no: "steam_refused" };
  const said = await ask(LIST, app, key, {}, MOST_BYTES_OF_LIST);
  if (!said || isDown(said.status)) return { no: "steam_unavailable" };
  if (said.status !== 200) return { no: "steam_refused" };
  const { data } = listed.safeParse(said.body);
  if (data) return { leaderboards: data.response.leaderboards };
  unknownAnswer(said.status);
  return { no: "steam_unavailable" };
}

/** Whether Steam takes this key for this app, before it is saved. The list of leaderboards needs no player and no permission but General. Only its status is read. Null: it did. */
export async function keyRefused(app: number, key: string): Promise<Reason | null> {
  const said = await ask(LIST, app, key);
  if (said?.status === 200) return null;
  return !said || isDown(said.status) ? "steam_unavailable" : "steam_refused";
}

/**
 * The one form that we take, and a guess: Valve's page names what the call takes, and not what it answers. Players are deleted by it, so nothing else passes, not even one field more.
 * The place is a uint64, which JSON has as text. A number could have lost its last digits.
 */
const deleted = z.strictObject({ response: z.strictObject({ steamids: z.array(z.string().regex(/^765611\d{11}$/)), rowversion: z.string().regex(/^\d{1,20}$/) }) });

/** The accounts that were deleted at Steam since this place, and where the next call starts. Null when there is no answer that we know, and then nobody is deleted. */
export async function deletedAccounts(app: number, key: string, from: string): Promise<{ accounts: string[]; next: string } | null> {
  if (isPaused(app, key)) return null;
  const said = await ask(DELETED, app, key, { rowversion: from }, MOST_BYTES_OF_PAGE);
  if (!said || isDown(said.status) || said.status === 401 || said.status === 403) return null;
  const { data } = deleted.safeParse(said.body);
  // A place before the last one would go round for ever.
  if (data && BigInt(data.response.rowversion) >= BigInt(from)) return { accounts: data.response.steamids, next: data.response.rowversion };
  unknownAnswer(said.status);
  return null;
}

/* ---- What goes to Steam for a player: app-object/steam.ts. Each says how it went. ---- */

/** "later": no answer, or a fault at Steam, and the call may have arrived all the same. "slow": too many calls. "refused": the key. `failed`: Steam said no to this one, with its status or the number of its result. */
export type Said = "ok" | "later" | "slow" | "refused" | { failed: number };

/**
 * Valve's page shows no answer of these three. So this is a guess: a `result` that is not 1 or "OK", or an `error`, is a failure, also with status 200. A 200 without any of that counts as sent.
 * Its other answers put these into `response`, `params` or a `result` of its own, so we look there too, and no deeper.
 */
const part = z.record(z.string(), z.unknown());
function saysNo(body: unknown, deep = 3): { failed: number } | null {
  const { data } = part.safeParse(body);
  if (!data || !deep) return null;
  const { result, error } = data;
  if (error !== undefined && error !== null) return { failed: 200 };
  if (result !== undefined && typeof result !== "object" && result !== 1 && result !== "1" && result !== "OK") return { failed: typeof result === "number" && Number.isSafeInteger(result) ? result : 200 };
  return saysNo(data.response, deep - 1) ?? saysNo(data.params, deep - 1) ?? saysNo(result, deep - 1);
}

async function tell(path: string, app: number, key: string, sent: Record<string, string>): Promise<Said> {
  const said = await ask(path, app, key, sent, MOST_BYTES, "POST");
  if (said?.status === 429) return "slow";
  if (!said || isDown(said.status)) return "later";
  if (said.status === 401 || said.status === 403) return "refused";
  return said.status === 200 ? (saysNo(said.body) ?? "ok") : { failed: said.status };
}
/** Always the score that stands, also when it is a lower one: our board has already chosen. */
export const setScore = (app: number, key: string, steam: string, board: number, score: number) =>
  tell("ISteamLeaderboards/SetLeaderboardScore/v1", app, key, { leaderboardid: String(board), steamid: steam, score: String(score), scoremethod: "ForceUpdate" });
export const removeScore = (app: number, key: string, steam: string, board: number) => tell("ISteamLeaderboards/DeleteLeaderboardScore/v1", app, key, { leaderboardid: String(board), steamid: steam });
/** Only ever 1: no page says what a 0 does to an achievement. */
export const unlock = (app: number, key: string, steam: string, names: string[]) =>
  tell("ISteamUserStats/SetUserStatsForGame/v1", app, key, { steamid: steam, count: String(names.length), ...Object.fromEntries(names.flatMap((name, i) => [[`name[${i}]`, name], [`value[${i}]`, "1"]])) });
