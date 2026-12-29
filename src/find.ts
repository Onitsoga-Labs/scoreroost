import { idForm } from "../worker/numbers";
import { REASONS, type Reason } from "../worker/reasons";
import { SIGN } from "./signs";
import type { Faced } from "./studios";

/* What the palette finds, and in which order. No screen here, so a test reads it too. */

/** `group`: where it stands while nothing is typed; without one it is not shown then. `logo`: of a studio or an app, in place of the icon. `also`: other words for it, which are not shown. `to` is an address of the app, `docs` one of the docs. `view`: one of several inside a page. */
export type Place = { id: string; label: string; icon: string; logo?: Faced; to?: string; docs?: string; kind?: string; also?: string; group?: string; about?: string; mono?: boolean; job?: boolean; view?: boolean };
/** The icon of the page at an address: that of the nearest place around it. */
export const iconAt = (places: Place[], path: string) =>
  places.reduce<Place | undefined>((best, place) => (place.to && !place.view && `${path}/`.startsWith(`${place.to}/`) && place.to.length > (best?.to?.length ?? 0) ? place : best), undefined)?.icon;
export type Hit = Place & { score: number; marks: [from: number, to: number][] };

/** What stands behind the first 12 characters of a key is a secret, and so are a webhook's secret, a player token, a player secret and a move code. The signing key of a game is in its code, and still has no place in an address. */
const SECRET = /sr_(sk|ck|ak|wh|pt|ps|rc|gk)_[A-Za-z0-9_-]{7,}/;
export const isSecret = (text: string) => SECRET.test(text);
/** What a field says after it was cleared for this. */
export const SECRET_REFUSED = "We cleared the field, because it held a whole secret.";

const PLAYER = idForm(128);

/** The refusals that an event, a name in one, or another call that counts as an event can have, so that the list of events can show them. */
export const OF_EVENTS = new Set<string>(["unknown_board", "version_missing", "tiebreak_missing", "bad_period", "too_old", "in_the_future", "deleted", "not_open_yet", "closed", "not_recent", "archived", "total_too_large", "out_of_range", "run_missing", "run_used", "too_fast", "not_signed_in", "creation_needed", "no_creation_here", "unknown_creation", "creation_changed", "creations_full", "names_off", "name_stopped", "bad_name", "player_name_taken", "player_restricted", "not_enough", "unknown_currency", "unknown_counter", "unknown_streak", "unknown_goal", "unknown_level", "goal_for_everyone", "unknown_item", "item_full", "not_enough_items", "not_for_sale", "price_changed", "not_a_guest", "both_have_totals", "both_have_saves", "in_another_team", "team_full", "teams_off", "too_many_teams", "newer_player", "webhook_off"] satisfies Reason[]);

/** The pages of the docs, by the words that people look for. A test holds them against the docs. */
export const DOCS: [path: string, name: string, also: string][] = [
  ["/docs", "Get started", "docs documentation help first event quickstart curl"],
  ["/docs/boards", "Boards", "leaderboard period season tiebreak order best latest total"],
  ["/docs/web-game", "A web game", "javascript browser html5 example recipe complete code"],
  ["/docs/unity", "A Unity game", "c# csharp unitywebrequest engine example recipe complete code"],
  ["/docs/godot", "A Godot game", "gdscript httprequest engine example recipe complete code"],
  ["/docs/claude-code-cursor", "Claude Code and Cursor", "coding agent mcp prompt leaderboard guide"],
  ["/docs/streaks-time-zones", "Streaks and time zones", "sql sqlite daylight saving dst travel flight offset"],
  ["/docs/firebase-supabase", "Firebase and Supabase", "gamification edge function cloud function uid how to"],
  ["/docs/multiplayer-web-game", "A multiplayer web game", "javascript tutorial phaser websocket html5 two players room code how to without a server"],
  ["/docs/results", "Send scores", "event score occurred_at idempotency key import duplicate"],
  ["/docs/no-server", "Scores without a server", "unchecked serverless client browser static public key faked signed signature signing hmac proof replay verify waiting live remote config values flags"],
  ["/docs/sign-in", "Google and Apple sign-in", "game center gamecenter play games gamekit pgs steam steamworks login oauth oidc account players sign in with id token nonce ios android unity godot"],
  ["/docs/player-accounts", "Player accounts", "sign-in page login email code google apple redirect uri return url services id delete account web page translate words"],
  ["/docs/steam", "Steam leaderboards", "steamworks sync scores achievements steam_sync steamid publisher key valve deleted accounts"],
  ["/docs/your-data", "Export your data", "export download backup export key ndjson json sqlite weekly passkeys studio"],
  ["/docs/your-own-copy", "Run your own copy", "install deploy self host cloudflare setup update code domain access zero trust login"],
  ["/docs/cost", "What it can cost", "price bill billing money spending limit cloudflare free plan paid r2 d1 workers charge"],
  ["/docs/reading", "Read boards", "public key cors origin website top"],
  ["/docs/player-tokens", "Player tokens", "jwt own place"],
  ["/docs/streaks", "Streaks", "freeze daily weekly run at_risk"],
  ["/docs/points", "Currencies and XP", "currency coins experience xp balance spend levels"],
  ["/docs/goals", "Achievements & quests", "goals badges challenges"],
  ["/docs/profile", "App profile", "screenshots categories platforms languages type store children"],
  ["/docs/looks", "Icons and banners", "drawing picture image description catalog menu"],
  ["/docs/items", "Items and gift codes", "shop store inventory buy sell bundle potion wear slot price promo coupon redeem"],
  ["/docs/rules", "Counters and rules", "energy lives condition player segments groups public totals everyone"],
  ["/docs/leagues", "Leagues", "tier promotion division group"],
  ["/docs/rooms", "Multiplayer rooms", "live match pvp turns websocket lobby code matchmaking strangers days find opponent rating ladder elo referee"],
  ["/docs/module-rooms", "Module rooms", "own room your module runs server decides websocket ticket timer result room.result near referee"],
  ["/docs/match-rules", "Judge moves on your server", "referee rules room.move webhook secret hidden cards word game validate cheat server state view stand-in left behind team deck base ghost away opponent loot"],
  ["/docs/tournaments", "Tournaments", "bracket knockout swiss cup contest competition sign up entry fee prizes rounds seed fix a result"],
  ["/docs/templates", "Templates", "ready setup example"],
  ["/docs/embed", "Embed and share", "iframe score card"],
  ["/docs/webhooks", "Webhooks", "callback signature period.closed"],
  ["/docs/stats", "Player analytics", "analytics opens countries active new returning actions funnel stop quit retention platform store source ios android steam"],
  ["/docs/health", "Crashes and A/B tests", "crash report error exception stack trace experiment variant split test live config game version update force minimum"],
  ["/docs/test-app", "Test app and clock", "sandbox staging time"],
  ["/docs/simulator", "Economy simulator", "simulate simulator balance"],
  ["/docs/setup-file", "Setup in your repo", "json config schema"],
  ["/docs/guests", "Guests and new devices", "anonymous move code passkey merge"],
  ["/docs/names", "Show player names", "nickname username display report characters punctuation hyphen country"],
  ["/docs/friends", "Friends", "friend code request follow follower block social"],
  ["/docs/social", "Invites, groups and cards", "invite link referral refer deep link join lobby room city school club local leaderboard player card recent players social"],
  ["/docs/online", "Online status", "presence websocket connected offline friends"],
  ["/docs/feedback", "Player feedback", "messages bug report idea form contact"],
  ["/docs/messages", "Messages and news", "inbox notification announcement gift template language answer remind"],
  ["/docs/push", "Push", "push notification notifications ring phone android ios iphone mac apns firebase fcm service worker web push quiet hours device token steam"],
  ["/docs/checks", "AI checks", "moderation model picture avatar text spam rude bad words wording prompt question"],
  ["/docs/saves", "Game saves", "cloud save progress sync device slot conflict"],
  ["/docs/purchases", "Purchases", "in-app purchase iap apple app store google play storekit billing receipt validation refund product subscription"],
  ["/docs/creations", "Shared levels", "creations ugc user generated content levels maps decks tracks publish share like report moderation level editor"],
  ["/docs/teams", "Teams", "guild clan group squad members"],
  ["/docs/studio", "One player, several games", "studio cross apps"],
  ["/docs/fair-play", "Anti-cheat", "cheat run code hide signature signed replay proof"],
  ["/docs/privacy", "Privacy and consent", "gdpr banner notice ask yes children visitors"],
  ["/docs/players", "Delete or export a player", "delete gdpr privacy"],
  ["/docs/mcp", "MCP server", "claude codex cursor gemini copilot"],
  ["/docs/reference", "API reference", "openapi endpoints calls"],
  ["/docs/errors", "Errors", "status code refused 422 429"],
  ["/docs/limits", "Limits", "quota rate budget spending"],
  ["/docs/license", "License", "price cost pay buy company commercial bsl source available free earn self host key name"],
];
const docs: Place[] = DOCS.map(([path, name, also]) => ({ id: path, label: name, also, docs: path, icon: SIGN.docs, kind: "Docs" }));

/** Where a word begins with it, or -1. */
function startOf(name: string, word: string) {
  let at = name.indexOf(word);
  while (at > 0 && /[\p{L}\p{N}]/u.test(name[at - 1]!)) at = name.indexOf(word, at + 1);
  return at;
}
/**
 * How well a thing fits: each word that was typed must be in its name or its other words. The start of the name counts most, then the start
 * of a word, then the inside of one. Null when a word is nowhere.
 */
function fit(place: Place, words: string[]): Hit | null {
  const name = place.label.toLowerCase();
  const also = ` ${place.also ?? ""} ${place.kind ?? ""}`.toLowerCase();
  const marks: Hit["marks"] = [];
  let score = name === words.join(" ") ? 50 : 0;
  for (const word of words) {
    const starts = startOf(name, word);
    const at = starts >= 0 ? starts : name.indexOf(word);
    if (at >= 0) {
      score += at === 0 ? 30 : starts >= 0 ? 20 : 10;
      marks.push([at, at + word.length]);
    } else if (also.includes(` ${word}`)) score += 8;
    else if (word.length > 2 && also.includes(word)) score += 3;
    else return null;
  }
  return { ...place, score: score / words.length - name.length / 100, marks: marks.sort(([a], [b]) => a - b) };
}

/** An app that keys and players are looked for in: its address and its name. `manage`: this person does support work there. `live`: it takes changes now. */
export type Home = { at: string; name: string; manage?: boolean; live?: boolean };
/** A refusal's code, as it can be typed. */
const codeOf = (asked: string) => asked.toLowerCase().replace(/[\s-]+/g, "_");
/** One line in each app. */
const each = (homes: Home[], id: string, label: string, icon: string, end: string, score: number) => homes.map((home): Hit => ({ id: `${id} ${home.at}`, label, icon, to: home.at + end, kind: home.name, score, marks: [] }));

/** The support work that a member does on the page of one player, as [the line, other words for it, only while the app is live, its sign]. */
const JOBS: [label: string, also: string, live: boolean, icon: string][] = [
  ["Give or take points", "currency coins balance add remove refund undo", true, SIGN.currency],
  ["Repair a streak or give freezes", "restore lost broken run freeze", true, SIGN.streak],
  ["Hide or show a player", "unhide ban block cheater undo", true, SIGN.hidden],
  ["Take back an achievement", "remove reset goal quest badge undo", true, SIGN.achievement],
  ["Give or take an item", "inventory add remove refund shop", true, SIGN.item],
  ["Change a counter", "add take away energy lives undo", true, SIGN.counter],
  ["Move a player to a new device", "move recovery code lost phone guest", true, SIGN.player],
  ["Remove a score", "delete entry result cheat", false, SIGN.delete],
  ["Delete a player", "erase remove forget gdpr privacy", false, SIGN.delete],
  ["Download a player's data", "copy export gdpr privacy request", false, SIGN.export],
];
/** Only for who may manage, as worker/pages.ts has it. Each leads to Players, where the id of the player is typed. */
const jobs = (words: string[], homes: Home[]) =>
  homes.filter(({ manage }) => manage).flatMap((home) =>
    JOBS.flatMap(([label, also, live, icon], i) => {
      if (live && !home.live) return [];
      const hit = fit({ id: `job ${i} ${home.at}`, label, also, icon, to: `${home.at}/players`, about: "You do this on the player's page. Type their id on Players.", job: true }, words);
      return hit ? { ...hit, kind: home.name } : []; // After the fit, so that the name of an app does not bring all of them.
    }),
  );

/** The refusals about an end of the service and about the license of a copy. The docs do not have them, and the search must not make anybody think that an end is near. */
const UNSAID: Reason[] = ["service_ended", "service_ending", "bad_last_day", "ending_changed", "license_wrong", "license_unknown_key", "license_ends_earlier", "license_starts_later"];

/** What only the text itself tells: a refusal or the start of a key. With more than one app, each gets a line of its own. */
function read(asked: string, homes: Home[]): Hit[] {
  const at = homes.length === 1 ? homes[0]!.at : undefined;
  const code = codeOf(asked);
  const codes = code.length < 4 ? [] : (Object.keys(REASONS) as Reason[]).filter((one) => one.includes(code) && !UNSAID.includes(one)).sort((a, b) => Number(b === code) - Number(a === code) || a.indexOf(code) - b.indexOf(code) || a.length - b.length);
  const hits = codes.slice(0, 3).map((one, i): Hit => {
    const score = one === code ? 100 : (asked.includes("_") ? 40 : 6) - i; // Plain words, such as "test app", mean a page first.
    const from = one.indexOf(code);
    const seen = at && OF_EVENTS.has(one);
    return { id: `why ${one}`, label: one, mono: true, icon: "warning-circle", about: REASONS[one], score, marks: [[from, from + code.length]], ...(seen ? { to: `${at}/events?show=refused&why=${one}`, kind: "Refused events" } : { docs: `/docs/errors#${one}`, kind: "Docs" }) };
  });
  if (hits[0]?.label === code && hits[0].to) hits.splice(1, 0, { id: `docs ${code}`, label: `${code} in the docs`, icon: SIGN.docs, docs: `/docs/errors#${code}`, kind: "Docs", score: 99, marks: [] });
  if (/^sr_sk_/.test(asked)) return each(homes, "key", `Open the key ${asked}`, SIGN.key, `/keys#${asked}`, 100);
  if (/^sr_[ca]k_/.test(asked)) return []; // The key of a studio, or of an agent. No app has it.
  if (/^sr_gk_/.test(asked)) return each(homes, "signing keys", "Open the signing keys", SIGN.signingKey, "/keys/signing", 100);
  if (/^sr_pk_/.test(asked)) return each(homes, "public keys", "Open the public keys", SIGN.key, "/keys/public", 100);
  if (/^sr_/.test(asked)) return each(homes, "keys", "Open the keys", SIGN.key, "/keys", 100);
  return hits;
}

const MOST = 12;
/** The best fits, the best one first. Things that fit equally well stay in the order in which they came. */
export function search(places: Place[], text: string, homes: Home[] = []): Hit[] {
  const asked = text.trim();
  const words = asked.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const own = places.flatMap((place) => fit(place, words) ?? []);
  // The page of the app comes before the page of the docs with the same name.
  const fromDocs = docs.flatMap((place) => fit(place, words) ?? []).map((hit) => ({ ...hit, score: hit.score - 5 }));
  const best = [...own, ...jobs(words, homes), ...fromDocs, ...read(asked, homes)].sort((a, b) => b.score - a.score).slice(0, MOST);
  // Any word can be an id. A player is offered when the text looks like one, with a figure or a sign, or when nothing else fits. Always last.
  const id = PLAYER.test(asked) && !asked.startsWith("sr_") && !Object.hasOwn(REASONS, codeOf(asked)) && (/[\d_.:|-]/.test(asked) || !best.length);
  const players = id ? each(homes, "player", `Open the player ${asked}`, SIGN.player, `/players#${encodeURIComponent(asked)}`, 0) : [];
  return [...best.slice(0, players.length ? MOST - 1 : MOST), ...players].slice(0, MOST);
}

/** The text in parts, with those that fit marked. */
export function marked(text: string, marks: Hit["marks"]) {
  const parts: { text: string; on: boolean }[] = [];
  let from = 0;
  for (const [start, end] of marks) {
    if (end <= from) continue;
    parts.push({ text: text.slice(from, Math.max(from, start)), on: false }, { text: text.slice(Math.max(from, start), end), on: true });
    from = end;
  }
  return [...parts, { text: text.slice(from), on: false }].filter((part) => part.text);
}
