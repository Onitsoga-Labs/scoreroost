import { randomBytes } from "node:crypto";
import type { WEBHOOK_EVENTS } from "../schemas";
import { MINUTE } from "./day";
import { type Store, DAY } from "./store";

/**
 * The developer's webhooks, and the messages that wait for them. A message can name players by the developer's own ids.
 * All times here are on our clock, also in a test app: a try after 5 minutes means 5 real minutes, and a line must not live longer because a clock moved.
 * Only `created_at` in a message is the app's time.
 *
 * One rule holds everything together: only a line of a webhook that is on has a next try (`due`).
 * The other lines with one are actions for another app of the same studio, at the end of this file.
 *
 * Each webhook has its own row of messages, so that a server that is down holds up no other. While nothing arrives there, it gets one message
 * a minute, and the others wait untried.
 */

export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

const WAITS = [1, 5, 30, 2 * 60, 6 * 60, 24 * 60].map((minutes) => minutes * MINUTE); // Before the next try. After the last one, the message failed.
const WAITS_DAYS = 30; // Nothing stays longer than this, whether it arrives or not.
const SENT_DAYS = 7;
const WARNING_DAYS = 1; // For a warning about streaks that arrived. It names up to 100 players and is of no use after their day, and each deletion reads all of them.
const OFF_AFTER = 3 * DAY; // Without one success.
export const MOST_WEBHOOKS = 3;
const AT_A_TIME = 48; // In one round, for all webhooks together. The free plan of Workers allows 50 calls to other servers in one wake, so there it is one round.
/** With the paid plan a wake sends more rounds. None starts later than `ms` after the wake began, because due timers wait for its end. The most rounds keep it far below the 10,000 calls that this plan allows. */
export const MORE_ROUNDS = { most: 100, ms: 20_000 };
const REST = MINUTE; // After a try that failed.
const PIECE = 500; // Messages in one piece of an export.

/**
 * Puts a message for the developer's server in the outbox: one line for each webhook that wants this kind. Without one, nothing is written.
 * Call it only inside `store.change`, so that the message and what it tells about are saved together. The object's alarm sends it.
 */
export function queue(store: Store, kind: WebhookEvent, data: object, now: number) {
  if (store.quiet) return;
  const body = JSON.stringify({ type: kind, created_at: new Date(now).toISOString(), data });
  const real = Date.now();
  // The number is the message's id at the developer's server. It comes from the clock, so that a line that is gone never gives its number to a new one.
  store.all(
    `INSERT INTO outbox (number, endpoint, kind, body, state, due, ends)
     SELECT max(?3, (SELECT ifnull(max(number), 0) FROM outbox)) + row_number() OVER (), id, ?1, ?2, 'waiting', ?3, ?4 FROM endpoint
     WHERE off IS NULL AND EXISTS (SELECT 1 FROM json_each(events_json) WHERE value = ?1)`,
    kind,
    body,
    real,
    real + WAITS_DAYS * DAY,
  );
}

/** Puts one line in. Its number is as in `queue`. */
const put = (store: Store, endpoint: string, kind: "test" | "studio", data: object, now: number, days: number) => {
  const real = Date.now();
  return store.all<{ number: number }>(
    `INSERT INTO outbox (number, endpoint, kind, body, state, due, ends)
     SELECT max(?4, ifnull(max(number), 0)) + 1, ?1, ?2, ?3, 'waiting', ?4, ?5 FROM outbox RETURNING number`,
    endpoint,
    kind,
    JSON.stringify({ type: kind, created_at: new Date(now).toISOString(), data }),
    real,
    real + days * DAY,
  )[0]!.number;
};

/**
 * A made-up message for one webhook, so that a developer can check the address and the signature. It names no player,
 * and no webhook can subscribe to it, so it goes around `queue`. Call it only inside `store.change`.
 */
export function queueTest(store: Store, id: string, now: number) {
  const webhook = endpoint(store, id);
  if (!webhook) return { refused: "no_webhook" as const };
  if (webhook.off !== null) return { refused: "webhook_off" as const };
  wake(store, id);
  return { queued: true as const, number: put(store, id, "test", { message: "A test from ScoreRoost. No player did anything." }, now, WAITS_DAYS) };
}

/* ---- The webhooks. ---- */

export type Endpoint = { id: string; url: string; events_json: string; version: number; changed: number | null; oldest: number | null; failing: number | null; off: number | null; created: number };
const COLUMNS = "id, url, events_json, version, changed, oldest, failing, off, created";

export const endpoints = (store: Store) => store.all<Endpoint>(`SELECT ${COLUMNS} FROM endpoint ORDER BY created, id`);
export const endpoint = (store: Store, id: string) => store.all<Endpoint>(`SELECT ${COLUMNS} FROM endpoint WHERE id = ?`, id)[0];

/** The one event that is a question: which moves a match takes. It never waits here. A room asks by itself: worker/ask-rules.ts. */
const RULES_EVENT: WebhookEvent = "room.move";
const RESULT_EVENT: WebhookEvent = "room.result"; // The room itself sends it, so it is never queued: worker/module-room.ts.
const has = ({ events_json }: Pick<Endpoint, "events_json">, event: WebhookEvent) => (JSON.parse(events_json) as string[]).includes(event);
/** The webhook that judges the matches of this app, when it is on. */
export const rulesHook = (store: Store) => endpoints(store).find((one) => one.off === null && has(one, RULES_EVENT));
/** The one that takes the results of module rooms, when it is on. */
export const resultHook = (store: Store) => endpoints(store).find((one) => one.off === null && has(one, RESULT_EVENT));
/** Writes down the last question that got no good answer. `because`: a field or a word of ask-rules.ts, and never what was in it. */
export type RulesFault = { at: string; status: number | null; because: string };
export const rulesFailed = (store: Store, id: string, fault: RulesFault) => void store.all("UPDATE endpoint SET fault_json = ? WHERE id = ?", JSON.stringify(fault), id);
export const rulesFault = (store: Store, id: string) => {
  const [row] = store.all<{ fault_json: string | null }>("SELECT fault_json FROM endpoint WHERE id = ?", id);
  return row?.fault_json ? (JSON.parse(row.fault_json) as RulesFault) : null;
};

/** Ends the rest of a webhook: somebody asks to try it now. */
const wake = (store: Store, id: string) => void store.all("UPDATE endpoint SET rest_until = NULL WHERE id = ? AND rest_until IS NOT NULL", id);

/** Nothing goes to any webhook before `until`, and no try counts: the app is stopped. The lines themselves stay as they are, because there can be many. */
export const restAll = (store: Store, until: number) => void store.all("UPDATE endpoint SET rest_until = ? WHERE off IS NULL", until);

/** Gives up on what waits for a webhook that is off. The developer can send each one again. */
const stop = (store: Store, id: string) =>
  void store.all("UPDATE outbox SET state = 'failed', due = NULL, ends = ? WHERE endpoint = ? AND state = 'waiting'", Date.now() + WAITS_DAYS * DAY, id);

/**
 * Makes a webhook, or changes one. Without an id, the one with this address is meant, so that the same call again makes no second one.
 * `moved`: messages go to an address that this webhook did not have before. The address was checked by the caller. Call it only inside `store.change`.
 */
export function saveEndpoint(store: Store, asked: { id?: string; url: string; events: WebhookEvent[]; off: boolean }) {
  const all = endpoints(store);
  const old = all.find(({ id, url }) => (asked.id ? id === asked.id : url === asked.url));
  if (asked.id && !old) return { refused: "no_webhook" as const };
  if (!old && all.length >= MOST_WEBHOOKS) return { refused: "too_many_webhooks" as const };
  // Two servers can't both judge one match.
  const taken = (event: WebhookEvent) => asked.events.includes(event) && all.some((one) => one.id !== old?.id && has(one, event));
  if (taken(RULES_EVENT)) return { refused: "one_rules_webhook" as const };
  if (taken(RESULT_EVENT)) return { refused: "one_result_webhook" as const };

  const events = JSON.stringify([...asked.events].sort());
  const id = old?.id ?? randomBytes(12).toString("base64url");
  if (old && old.url === asked.url && old.events_json === events && (old.off !== null) === asked.off) return { id, moved: false };
  const off = asked.off ? (old?.off ?? Date.now()) : null;
  // A new address, or one that is turned on again, starts without failures. One that the developer turns off keeps none either,
  // so that `failing` on a webhook that is off means that we turned it off: our page says so.
  const failing = old && old.url === asked.url && old.off === null && !asked.off ? old.failing : null;
  store.all(
    `INSERT INTO endpoint (id, url, events_json, failing, off, created) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT DO UPDATE SET url = excluded.url, events_json = excluded.events_json, failing = excluded.failing, off = excluded.off, rest_until = NULL, fault_json = iif(url = excluded.url, fault_json, NULL)`,
    id,
    asked.url,
    events,
    failing,
    off,
    Date.now(),
  );
  if (off !== null) stop(store, id);
  return { id, moved: old?.url !== asked.url };
}

/** Removes a webhook with its messages. False when there is none with this id. */
export function removeEndpoint(store: Store, id: string) {
  if (!store.all("DELETE FROM endpoint WHERE id = ? RETURNING 1", id).length) return false;
  store.all("DELETE FROM outbox WHERE endpoint = ?", id);
  return true;
}

/** A new version of the secret. The one before signs too for a day, and so does the one from before all changes of that day: the server may still have it. */
export const newVersion = (store: Store, id: string) =>
  store.all<{ version: number; changed: number }>(
    "UPDATE endpoint SET oldest = iif(changed > ?1 - ?2, oldest, version), version = version + 1, changed = ?1 WHERE id = ?3 RETURNING version, changed",
    Date.now(),
    DAY,
    id,
  )[0];

/* ---- The messages. ---- */

/** The last messages, newest first, without their bodies. */
export const lastMessages = (store: Store) =>
  store
    .all<{ number: number; webhook: string; type: WebhookEvent | "test"; created_at: string; state: "waiting" | "sent" | "failed"; tries: number; status: number | null; due: number | null }>(
      `SELECT number, outbox.endpoint AS webhook, kind AS type, json_extract(body, '$.created_at') AS created_at, state, tries, status, max(due, ifnull(rest_until, 0)) AS due
       FROM outbox LEFT JOIN endpoint ON endpoint.id = outbox.endpoint WHERE kind <> 'studio' ORDER BY number DESC LIMIT 50`,
    )
    .map(({ due, ...message }) => ({ ...message, next_try_at: due === null ? null : new Date(due).toISOString() }));

/** What one message says, as `deliver` sends it. An action for another app is no message of theirs. */
export function messageSent(store: Store, number: number) {
  const [line] = store.all<{ body: string }>("SELECT body FROM outbox WHERE number = ? AND kind <> 'studio'", number);
  return line && { id: number, ...(JSON.parse(line.body) as object) };
}

/** Sends one again, from the first try. Call it only inside `store.change`. */
export function sendAgain(store: Store, number: number) {
  const [line] = store.all<{ id: string; off: number | null }>("SELECT id, off FROM outbox JOIN endpoint ON endpoint.id = outbox.endpoint WHERE number = ?", number);
  if (!line) return { refused: "no_webhook" as const };
  if (line.off !== null) return { refused: "webhook_off" as const };
  const now = Date.now();
  store.all("UPDATE outbox SET state = 'waiting', tries = 0, status = NULL, due = ?, ends = ? WHERE number = ?", now, now + WAITS_DAYS * DAY, number);
  wake(store, line.id);
  return { queued: true };
}

/** The lines for another app: the end of this file. */
const AWAY = "kind = 'studio'";
/** The messages for webhooks that have a next try, in the words of their index. */
const NEXT = "due IS NOT NULL AND kind <> 'studio'";

/** When the next try is, or null when nothing waits. A webhook that rests has none before its rest is over. */
export const nextTry = (store: Store) =>
  store.all<{ due: number | null }>(
    `SELECT min(due) AS due FROM (
       SELECT max(ifnull(rest_until, 0), (SELECT min(due) FROM outbox WHERE endpoint = endpoint.id AND ${NEXT})) AS due FROM endpoint WHERE off IS NULL
       UNION ALL SELECT min(due) FROM outbox WHERE ${AWAY})`,
  )[0]!.due;

export type Line = { number: number; endpoint: string; body: string; tries: number; url: string; version: number; changed: number | null; oldest: number | null };

/** What is due to be sent now, and never more than `most`: of each webhook its own part, the longest waiting first. One to which nothing arrives gets a single try. */
export function dueLines(store: Store, now: number, most = Infinity): Line[] {
  const awake = store.all<Pick<Endpoint, "id" | "url" | "version" | "changed" | "oldest" | "failing">>("SELECT id, url, version, changed, oldest, failing FROM endpoint WHERE off IS NULL AND ifnull(rest_until, 0) <= ?", now);
  return awake.flatMap(({ id, failing, ...webhook }) =>
    store
      .all<Pick<Line, "number" | "body" | "tries">>(`SELECT number, body, tries FROM outbox WHERE endpoint = ? AND due <= ? AND ${NEXT} ORDER BY due, number LIMIT ?`, id, now, failing === null ? Math.floor(Math.min(AT_A_TIME, most) / awake.length) : 1)
      .map((line) => ({ ...line, ...webhook, endpoint: id })),
  );
}

/** Whether the developer's server took a message. */
export const arrived = (status: number | null) => status !== null && status >= 200 && status < 300;

/**
 * Writes down how a try went. `status` is what the server answered, or null when it did not. Requests ran while we waited, so it reads the line again:
 * the developer may have removed the webhook, turned it off or asked to send again. Says the address when this failure turned the webhook off.
 * Of several tries at once, write down those that failed first: when any arrived, the webhook works and does not rest.
 * Call it only inside `store.change`.
 */
export function tried(store: Store, sent: Line, status: number | null, now: number): string | null {
  const [line] = store.all<{ state: string; tries: number }>("SELECT state, tries FROM outbox WHERE number = ?", sent.number);
  if (!line) return null;
  const webhook = endpoint(store, sent.endpoint);
  if (arrived(status)) {
    store.all("UPDATE outbox SET state = 'sent', tries = ?, status = ?, due = NULL, ends = ? + iif(kind = 'streak.at_risk', ?, ?) WHERE number = ?", sent.tries + 1, status, now, WARNING_DAYS * DAY, SENT_DAYS * DAY, sent.number);
    if (webhook && webhook.failing !== null) store.all("UPDATE endpoint SET failing = NULL, rest_until = NULL WHERE id = ?", sent.endpoint);
    return null;
  }
  if (!webhook || webhook.off !== null || line.state !== "waiting" || line.tries !== sent.tries) return null;
  const wait = WAITS[line.tries];
  store.all(
    "UPDATE outbox SET tries = tries + 1, status = ?, state = ?, due = ?, ends = ifnull(?, ends) WHERE number = ?",
    status,
    wait === undefined ? "failed" : "waiting",
    wait === undefined ? null : now + wait,
    wait === undefined ? now + WAITS_DAYS * DAY : null,
    sent.number,
  );
  store.all("UPDATE endpoint SET failing = ifnull(failing, ?), rest_until = ? WHERE id = ?", now, now + REST, webhook.id);
  if (webhook.failing === null || now - webhook.failing < OFF_AFTER) return null;
  store.all("UPDATE endpoint SET off = ? WHERE id = ?", now, webhook.id);
  stop(store, webhook.id);
  return webhook.url;
}

/* ---- A player's messages. ---- */

/**
 * The messages about these players, a list of ids in ?1. A message about one player has them in the column `player`, which has an index: an outbox can be long.
 * The others can name players inside `top` or `matches`, or in the list `players`, and are read whole. A large app has thousands of those, so ask once in a change.
 */
const NAMED = `(player IN (SELECT value FROM json_each(?1)) OR (player IS NULL AND (
  EXISTS (SELECT 1 FROM json_each(body, '$.data.top') WHERE value ->> '$.player' IN (SELECT value FROM json_each(?1)))
  OR EXISTS (SELECT 1 FROM json_each(body, '$.data.players') WHERE value IN (SELECT value FROM json_each(?1)))
  OR body ->> '$.data.stand_in.player' IN (SELECT value FROM json_each(?1))
  OR EXISTS (SELECT 1 FROM json_each(body, '$.data.matches') WHERE value ->> '$.a.player' IN (SELECT value FROM json_each(?1)) OR value ->> '$.b.player' IN (SELECT value FROM json_each(?1))))))`;

type Body = { type: WebhookEvent | "studio" | "test"; created_at: string; data: { player?: string | null; players?: string[] | number; stand_in?: { player: string | null }; top?: { player: string }[]; matches?: { a: { player: string }; b: { player: string } }[] } };

/** The list `players`. For a tournament that ended it is a number. */
const listed = ({ players }: Body["data"]) => (Array.isArray(players) ? players : []);

/** A message without these players, or null when it says nothing without them. A round of a tournament loses only their matches, and the end of a match only their names: the server has to answer both, or they count for nobody. */
function without(body: string, gone: Set<unknown>): string | null {
  const message = JSON.parse(body) as Body;
  const { matches, players, stand_in } = message.data;
  const left = message.type === "room.finished" && Array.isArray(players) ? { players: players.filter((id) => !gone.has(id)), ...(stand_in && { stand_in: { ...stand_in, player: gone.has(stand_in.player) ? null : stand_in.player } }) } : { matches: matches?.filter(({ a, b }) => !gone.has(a.player) && !gone.has(b.player)) };
  return Object.values(left)[0]?.length ? JSON.stringify({ ...message, data: { ...message.data, ...left } }) : null;
}

/** The messages about these players go with them, except for what is left without them. */
export function removeMessages(store: Store, ids: string[]) {
  const gone = new Set<unknown>(ids);
  const drop: number[] = [];
  for (const { number, others } of store.all<{ number: number; others: string | null }>(`SELECT number, iif(kind IN ('tournament.round', 'room.finished'), body, NULL) AS others FROM outbox WHERE ${NAMED}`, JSON.stringify(ids))) {
    const left = others && without(others, gone);
    if (left) store.all("UPDATE outbox SET body = ? WHERE number = ?", left, number);
    else drop.push(number);
  }
  if (drop.length) store.all("DELETE FROM outbox WHERE number IN (SELECT value FROM json_each(?))", JSON.stringify(drop));
}

/** After a merge the messages about the guest are about the player. Removing them would take the news of others with them. */
export function renameInMessages(store: Store, from: string, to: string) {
  for (const { number, body } of store.all<{ number: number; body: string }>(`SELECT number, body FROM outbox WHERE ${NAMED}`, JSON.stringify([from]))) {
    const message = JSON.parse(body) as Body;
    const { data } = message;
    const name = (id: string) => (id === from ? to : id);
    if (data.player === from) data.player = to;
    if (Array.isArray(data.players)) data.players = [...new Set(data.players.map(name))];
    if (data.stand_in?.player === from) data.stand_in.player = to;
    for (const line of [...(data.top ?? []), ...(data.matches ?? []).flatMap(({ a, b }) => [a, b])]) line.player = name(line.player);
    store.all("UPDATE outbox SET body = ? WHERE number = ?", JSON.stringify(message), number);
  }
}

/** What the messages say about one player, for their copy. Other players are left out of each. */
export const messagesAbout = (store: Store, id: string) =>
  store.all<{ body: string }>(`SELECT body FROM outbox WHERE ${NAMED} ORDER BY number`, JSON.stringify([id])).map(({ body }) => {
    const message = JSON.parse(body) as Body;
    if (message.data.top) message.data.top = message.data.top.filter(({ player }) => player === id);
    if (Array.isArray(message.data.players)) message.data.players = message.data.players.filter((one) => one === id);
    if (message.data.stand_in) message.data.stand_in.player = message.data.stand_in.player === id ? id : null;
    const { matches } = message.data;
    const own = <Side extends { player: string }>(side: Side) => (side.player === id ? side : ({} as Side));
    if (matches) message.data.matches = matches.filter(({ a, b }) => a.player === id || b.player === id).map((match) => ({ ...match, a: own(match.a), b: own(match.b) }));
    return message;
  });

/* ---- For the export and the restore. No secret is in them: it is worked out. ---- */

export const webhookLines = (store: Store) =>
  endpoints(store).map(({ events_json, failing: _, ...webhook }) => ({ webhook: { ...webhook, events: JSON.parse(events_json) as WebhookEvent[] } }));

export function messageLines(store: Store, after: number) {
  const rows = store.all<{ number: number; endpoint: string; kind: WebhookEvent | "studio" | "test"; body: string; state: "waiting" | "sent" | "failed"; tries: number; due: number | null; status: number | null; ends: number }>(
    `SELECT number, endpoint, kind, body, state, tries, due, status, ends FROM outbox WHERE number > ? ORDER BY number LIMIT ${PIECE}`,
    after,
  );
  return { lines: rows.map((message) => ({ message })), next: rows.length === PIECE ? rows.at(-1)!.number : null };
}

export function restoreWebhook(store: Store, { id, url, events, version, changed, oldest, off, created }: Omit<Endpoint, "events_json" | "failing"> & { events: WebhookEvent[] }) {
  store.all(
    "INSERT INTO endpoint (id, url, events_json, version, changed, oldest, off, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING",
    id,
    url,
    JSON.stringify(events),
    version,
    changed,
    oldest,
    off,
    created,
  );
}

/** A message whose webhook is not there, or that names a player who is not, stays out, and a round of a tournament comes without their match. So nobody who was deleted comes back in one. The news of a deletion is about somebody who is gone, and it still has to arrive. */
export function restoreMessage(store: Store, { number, endpoint: id, kind, body, state, tries, due, status, ends }: ReturnType<typeof messageLines>["lines"][number]["message"]) {
  if (kind === "score.waiting") return; // No score waits after a restore, so nobody could answer it.
  // A line for another app of the studio has no webhook. It goes through the gate again when it is sent.
  const webhook = kind === "studio" ? null : endpoint(store, id);
  if (webhook === undefined) return;
  const { data } = JSON.parse(body) as Body;
  const named = [data.player, ...listed(data), ...(data.top ?? []).map(({ player }) => player), ...(data.matches ?? []).flatMap(({ a, b }) => [a.player, b.player])].filter((player) => typeof player === "string");
  const gone = kind === "player.deleted" ? [] : store.all<{ value: string }>("SELECT value FROM json_each(?) ids WHERE NOT EXISTS (SELECT 1 FROM player WHERE external_id = ids.value)", JSON.stringify(named)).map(({ value }) => value);
  const says = gone.length ? without(body, new Set(gone)) : body;
  if (says === null) return;
  const waits = state === "waiting" && !webhook?.off;
  store.all(
    "INSERT INTO outbox (number, endpoint, kind, body, state, tries, due, status, ends) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING",
    number,
    id,
    kind,
    says,
    state === "waiting" && !waits ? "failed" : state,
    tries,
    waits ? due : null,
    status,
    ends,
  );
}

/* ---- Actions for another app of the same studio. They go to an object and not to an address: worker/studio.ts. ---- */

// In such a line `endpoint` is the id of the app that it goes to, which no webhook has. A line goes as soon as the other app has it.
const AWAY_DAYS = 2; // Longer than all the tries take. Nothing waits longer.
const AWAY_AT_A_TIME = 10; // They go one after the other.

/** Call it only inside `store.change`, for a player who said yes here. */
export const queueAway = (store: Store, data: { app: string; player: string; action: string; amount: number }, now: number) => void put(store, data.app, "studio", data, now, AWAY_DAYS);

export type AwayLine = { number: number; app: string; tries: number };

/** What is due to go to another app, the longest waiting first. */
export const dueAway = (store: Store, now: number) =>
  store.all<AwayLine>(`SELECT number, endpoint AS app, tries FROM outbox WHERE due <= ? AND ${AWAY} ORDER BY due, number LIMIT ${AWAY_AT_A_TIME}`, now);

/** What a line still says, or null when it is gone, its player has no yes any more, or the developer only keeps them. Ask right before it is sent. */
export function awayNow(store: Store, number: number) {
  const [line] = store.all<{ body: string }>(
    `SELECT body FROM outbox JOIN player ON external_id = json_extract(body, '$.data.player') WHERE outbox.number = ? AND ${AWAY} AND studio = 1 AND restricted IS NULL`,
    number,
  );
  return line ? (JSON.parse(line.body) as { data: { app: string; player: string; action: string; amount: number } }).data : null;
}

/** A line that arrived, or that never may, goes. One that could not go now waits as a message does. Call it only inside `store.change`. */
export function triedAway(store: Store, { number, tries }: AwayLine, done: boolean, now: number) {
  const wait = done ? undefined : WAITS[tries];
  if (wait === undefined) store.all(`DELETE FROM outbox WHERE number = ? AND ${AWAY}`, number);
  else store.all(`UPDATE outbox SET tries = tries + 1, due = ? WHERE number = ? AND ${AWAY}`, now + wait, number);
}

/** A player's lines that wait for another app: after their no. */
export const dropAway = (store: Store, id: string) => void store.all(`DELETE FROM outbox WHERE ${AWAY} AND player = ?`, id);
