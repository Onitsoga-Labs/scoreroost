import { AGENT_PREFIX } from "./agent-keys";
import { MINUTE } from "./app-object/day";
import { type Actor, type App, US, trail } from "./apps";
import type { ChangeLine, Changes } from "./contract";
import { TIME_NAMES } from "./end-dates";
import { NEW_LISTS, NEW_SETTINGS } from "./schemas";

/** Who changed what in a studio: the lines of `trail`, for its owner and admins, and the lines of a saved setup. A line has ids only, and the names are looked up when somebody reads it. */

/** In the place of a person, for a change that a secret key made: the first characters of the key, as the page of the keys shows them. A copy key has no name, so its line says these characters. */
export const KEY = "key:";
/** A line for a change by the app's own server. One a minute for the same change, so that a loop does not fill the list. */
export const byKey = (db: D1Database, app: App, what: string) =>
  db
    .prepare("INSERT INTO trail (workspace, app, who, what, time) SELECT ?1, ?2, ?3, ?4, ?5 WHERE NOT EXISTS (SELECT 1 FROM trail WHERE workspace = ?1 AND time > ?5 - ?6 AND app = ?2 AND who = ?3 AND what = ?4)")
    .bind(app.workspace, app.id, KEY + app.key, what, Date.now(), MINUTE);

const KINDS = { boards: "board", streaks: "streak", currencies: "currency", goals: "goal", counters: "counter", rules: "rule", leagues: "league", segments: "segment", config: "value", check_config: "wording", ...NEW_LISTS, experiments: "experiment" };
const MOST = 30; // Things in one line. The line then says how many more there are.
type Saved = { saved?: boolean; turned_off?: { kind: string; key: string }[] } & { [list: string]: unknown };

/** What a save did, by the keys of the things: + is new, ~ changed, - turned off, or removed for a value of live config. Never the value itself. Null when it changed nothing. */
export function setupLine(said: object) {
  const { saved, turned_off = [], ...rest } = said as Saved;
  if (!saved) return null;
  const did = [
    ...Object.entries(KINDS).flatMap(([list, kind]) =>
      ((rest[list] ?? []) as { key: string; result: string }[]).filter(({ result }) => result !== "same").map(({ key, result }) => `${result === "created" ? "+" : result === "removed" ? "-" : "~"}${kind}:${key}`),
    ),
    ...["guest_days", "daily_draw_size", ...TIME_NAMES, "names", "checks", "show_platforms", "feedback", "friends", "online", "privacy_url", "unique_visitors", "sign_in", "saves", "teams", "studio_from", ...NEW_SETTINGS].filter((name) => (rest[name] as { result: string } | undefined)?.result === "changed").map((name) => `~${name}`),
    ...turned_off.map(({ kind, key }) => `-${kind}:${key}`),
  ];
  return did.length ? `setup.save ${did.slice(0, MOST).join(" ")}${did.length > MOST ? ` …${did.length - MOST}` : ""}` : null;
}

/**
 * Passes on what a save said, unless the app's object left out something of the new parts. For a moment after a deploy it can still run the version before, which saves the rest, ignores what it does not know and says that all is saved.
 * After `noteChange`, because the rest did change.
 */
export function savedAll<T extends object>(sent: object, said: T): T | { refused: "busy"; message: string } {
  if (!("saved" in said)) return said;
  const names: [string, unknown][] = [...Object.entries(sent), ...Object.entries((sent as { messages?: { templates?: object } | null }).messages ?? {}).filter(([name]) => name === "templates")];
  const lost = names.some(([name, value]) => value !== undefined && NEW_NAMES.includes(name) && !(name in said));
  return lost ? { refused: "busy", message: "This copy was just updated, and a part of this setup was not saved. Send the same request again in a minute." } : said;
}
const NEW_NAMES: string[] = [...Object.keys(NEW_LISTS), "experiments", ...NEW_SETTINGS];

/** Writes the line of a save, by a person, an agent or a key, and passes on the answer. */
export async function noteChange<T extends object>(db: D1Database, who: Omit<Actor, "role"> | "key", app: App, said: T, what = setupLine(said)): Promise<T> {
  if (what && !("refused" in said)) await (who === "key" ? byKey(db, app, what) : trail(db, who, what, app.id, true)).run();
  return said;
}

const PAGE = 50;
/** How our mails about a closing studio went is our own work, and no change to the studio. */
const OURS = ["studio.wait", "studio.warn"].map((what) => `what NOT GLOB '${what}*'`).join(" AND ");

/**
 * One page, newest first. Only a person who is in the studio now has an address: of one who left it says that they left.
 * With an app it reads the lines of the studio until the page is full. The studio's index has the order.
 */
export async function changesOf(db: D1Database, { user, workspace }: Actor, { app, before }: { app?: string; before?: { time: number; id: number } }): Promise<Changes> {
  const { results } = await db
    .prepare(
      `SELECT id, time, app, who, via, what FROM trail INDEXED BY trail_workspace WHERE workspace = ?1 AND time <= ?2 AND (time < ?2 OR id < ?3) AND (?4 IS NULL OR app = ?4) AND ${OURS}
       ORDER BY time DESC, id DESC LIMIT ?5`,
    )
    .bind(workspace, before?.time ?? Number.MAX_SAFE_INTEGER, before?.id ?? 0, app ?? null, PAGE + 1)
    .all<{ id: number; time: number; app: string | null; who: string; via: string | null; what: string }>();
  const lines = results.slice(0, PAGE);
  const agents = lines.flatMap(({ via, what }) => [...(via ? [via] : []), ...(/^agent\.(stop|key) /.test(what) ? [what.split(" ")[1]!] : [])]);
  const [people, apps, keys, clients] = await db.batch<Record<"id" | "name", string>>([
    db.prepare("SELECT u.id, u.email AS name FROM member m JOIN user u ON u.id = m.user WHERE m.workspace = ?").bind(workspace),
    db.prepare("SELECT id, name FROM app WHERE workspace = ? AND status <> 'deleting' ORDER BY created").bind(workspace),
    db.prepare("SELECT app || ' ' || prefix AS id, name FROM api_key WHERE app IN (SELECT id FROM app WHERE workspace = ?)").bind(workspace),
    db.prepare("SELECT clientId AS id, name FROM oauthClient WHERE clientId IN (SELECT value FROM json_each(?1)) UNION ALL SELECT prefix, name FROM agent_key WHERE workspace = ?2 AND prefix IN (SELECT value FROM json_each(?1))").bind(JSON.stringify([...new Set(agents)]), workspace),
  ]);
  const [person, appName, key, agent] = [people!, apps!, keys!, clients!].map(({ results }) => new Map(results.map(({ id, name }) => [id, name])));
  // The row of an agent key goes with its person. The trail still has its first characters, so they say which one it was.
  const agentName = (id: string) => agent!.get(id) ?? (AGENT_PREFIX.test(id) ? id : null);
  const last = lines.at(-1);
  return {
    lines: lines.map(({ id, time, app, who, via, what: all }): ChangeLine => {
      const [what, first] = all.split(" ", 2) as [string, string?];
      const rest = first === undefined ? null : all.slice(what.length + 1);
      const by = who === US ? "scoreroost" : who.startsWith(KEY) ? "key" : via ? "agent" : "person";
      return {
        id,
        time,
        app: app === null ? null : { id: app, name: appName!.get(app) ?? null },
        by,
        who: by === "scoreroost" ? null : by === "key" ? (key!.get(`${app} ${who.slice(KEY.length)}`) ?? (who.startsWith(`${KEY}sr_ck_`) ? who.slice(KEY.length) : null)) : (person!.get(who) ?? null),
        you: who === user,
        agent: via && agentName(via),
        what: what.replace("copy_key.", "copy.").replace("outside_key.", "outside."), // The first ones are names of tables of ours, and no page says one.
        on: rest === null ? null : what === "agent.stop" || what === "agent.key" ? agentName(first!) : what.startsWith("member.") && what !== "member.join" ? (person!.get(first!) ?? null) : rest,
      };
    }),
    apps: apps!.results,
    next: results.length > PAGE ? `${last!.time}.${last!.id}` : null,
  };
}
