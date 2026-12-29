import { createHmac } from "node:crypto";
import { DAY } from "./app-object/day";
import { type Endpoint, type Line, arrived } from "./app-object/outbox";
import type { Rank } from "./guard";
import { canMail, sendMail } from "./mail";

/*
 * Webhooks: a stranger makes our Worker call something, here and in proof.ts. So the address has rules, checked when it is saved and again before
 * each send. We follow no redirect, we wait 10 seconds at most, and we read the status of an answer and never its body. One question has an answer
 * that we read: `room.move`, in ask-rules.ts.
 */

const NAMES_OF_A_LAN = /\.(local|internal|localhost)$/;

const THIS_COMPUTER = ["localhost", "127.0.0.1"];

/** Whether we may call this address. Our own hosts are out, so that nobody makes us call ourselves. A copy that a developer runs on their own computer also calls a server there, and no other copy does. */
export function allowed(env: Env, address: string) {
  if (!URL.canParse(address)) return false;
  const [there, here] = [new URL(address), new URL(env.AUTH_ORIGIN)];
  if (THIS_COMPUTER.includes(here.hostname) && THIS_COMPUTER.includes(there.hostname)) return there.protocol === "http:" && !there.username && !there.password && there.port !== here.port;
  // The parser writes every form of an IPv4 address as four numbers, and puts an IPv6 address in brackets.
  const { protocol, port, username, password, hostname } = new URL(address);
  return (
    protocol === "https:" &&
    !port && // The parser drops 443, the only port that we take.
    !username &&
    !password &&
    hostname.includes(".") &&
    !hostname.endsWith(".") &&
    !hostname.startsWith("[") &&
    !/^[0-9.]+$/.test(hostname) &&
    !NAMES_OF_A_LAN.test(hostname) &&
    ![env.AUTH_ORIGIN, env.MCP_URL].map((ours) => new URL(ours).hostname).some((ours) => hostname === ours || hostname.endsWith(`.${ours}`))
  );
}

/** Worked out, so that we store none. The label keeps this key apart from every other use of the secret. */
export function secretOf(env: Env, app: string, webhook: string, version: number) {
  const key = createHmac("sha256", env.BETTER_AUTH_SECRET).update("webhook secret 1").digest();
  return `sr_wh_${createHmac("sha256", key).update(`${app}\n${webhook}\n${version}`).digest("base64url")}`;
}

/** What the deleted list and `merged` keep of a player's id. The app is in it, so the same id in two apps has two. */
export const playerHash = (env: Env, app: string, id: string) => createHmac("sha256", env.PLAYER_HASH_KEY).update(`${app}\n${id}`).digest("hex");

/** The key that a game signs its scores with, worked out in the same way. From the secret that never changes: a new one would stop every build of a game that is out. */
export function signingKey(env: Env, app: string, version: number) {
  const key = createHmac("sha256", env.PLAYER_HASH_KEY).update("game signing key 1").digest();
  return `sr_gk_${createHmac("sha256", key).update(`${app}\n${version}`).digest("base64url")}`;
}

/** The value of `ScoreRoost-Signature`: the moment, and one signature for each secret that counts now. */
export function signature(secrets: string[], body: string, now: number) {
  const t = Math.floor(now / 1000);
  return [`t=${t}`, ...secrets.map((secret) => `v1=${createHmac("sha256", secret).update(`${t}.${body}`).digest("hex")}`)].join(",");
}

const AT_ONCE = 6; // Calls that wait for an answer. Cloudflare holds back a seventh, and its time limit would run out before it leaves.
const STARTS = 5000; // No call starts later than this after the first, so that one wake ends in 15 seconds.

/**
 * Sends messages, 6 at the same moment at most. Each webhook has its own share of these, so a slow server takes none from another.
 * When a try fails and none arrived there before, the rest for that webhook stays untried. Says how each try went, those that failed first.
 */
export async function deliverAll(env: Env, app: string, lines: Line[]) {
  const from = Date.now();
  const said: { line: Line; status: number | null }[] = [];
  const webhooks = Map.groupBy(lines, ({ endpoint }) => endpoint);
  const send = async (left: Line[], works: { any?: boolean }) => {
    while (works.any !== false && Date.now() < from + STARTS) {
      const line = left.shift();
      if (!line) return;
      const status = await deliver(env, app, line);
      said.push({ line, status });
      works.any ||= arrived(status);
    }
  };
  await Promise.all(
    [...webhooks.values()].flatMap((left) => {
      const works = {};
      return Array.from({ length: Math.floor(AT_ONCE / webhooks.size) }, () => send(left, works));
    }),
  );
  return said.sort((a, b) => Number(arrived(a.status)) - Number(arrived(b.status)));
}

/** Sends one message. Says the status of the answer, or null when there was none. It never throws, and writes nothing into a log. */
export async function deliver(env: Env, app: string, { number, body, ...line }: Line): Promise<number | null> {
  const res = await post(env, app, { ...line, id: line.endpoint }, JSON.stringify({ id: number, ...(JSON.parse(body) as object) }), 10);
  await res?.body?.cancel().catch(() => {});
  return res?.status ?? null;
}

/** A webhook as a call needs it. */
export type Hook = Pick<Endpoint, "id" | "url" | "version" | "changed" | "oldest">;
/** One signed call to the developer's server, or null when it did not answer in so many seconds. It never throws. */
export async function post(env: Env, app: string, { id, url, version, changed, oldest }: Hook, text: string, seconds: number): Promise<Response | null> {
  if (!allowed(env, url)) return null;
  const now = Date.now();
  // For a day after a new secret the older ones of that day sign too, so that the developer can change theirs without losing a message.
  const versions = changed !== null && now - changed < DAY ? [...new Set([version, version - 1, oldest ?? version - 1])] : [version];
  try {
    return await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "ScoreRoost-Webhooks",
        "ScoreRoost-Signature": signature(versions.map((one) => secretOf(env, app, id, one)), text, now),
      },
      body: text,
      redirect: "manual", // A redirect is a failure: it could lead anywhere.
      signal: AbortSignal.timeout(seconds * 1000),
    });
  } catch {
    return null;
  }
}

/** Mails the owners of the app's workspace. False when nothing could go out. */
export async function mailOwners(env: Env, app: string, subject: string, text: (name: string) => string, rank?: Rank) {
  if (!(await canMail(env))) return false;
  const { results } = await env.DB.prepare(
    `SELECT app.name, u.email FROM app JOIN workspace w ON w.id = app.workspace AND w.frozen IS NULL AND w.state <> 'deleting' JOIN member m ON m.workspace = w.id AND m.role = 'owner' JOIN user u ON u.id = m.user
     WHERE app.id = ? AND app.status <> 'deleting'`,
  )
    .bind(app)
    .all<{ name: string; email: string }>();
  let sent = false;
  for (const { name, email } of results) if (await sendMail(env, { to: email, subject, text: text(name), rank })) sent = true;
  return sent;
}

/** A webhook was turned off. The mail names the host only: the rest of an address can hold a key. */
export const tellOff = (env: Env, app: string, url: string) =>
  mailOwners(
    env,
    app,
    "We turned off a webhook of your app",
    (name) =>
      `Nothing that your app ${name} sent to ${new URL(url).hostname} arrived for 3 days, so we turned that webhook off.\n\nWe keep the messages that did not arrive for 30 days. When your server is well again, turn the webhook on with POST /v1/webhooks and "off": false, and send them again.\n`,
  );

const ROOMS = {
  saves: { name: "game saves", then: "At 100% new and larger saves are refused. Scores go on, and so do saves that do not grow. You can give saves more room in the setup of the app, or remove guests that games created in a span of time." },
  creations: { name: "what players share", then: "At 100% new and larger creations are refused. Those that are there stay open. You can give creations more room in the settings on the page Creations, or delete some there." },
};
/** The room for game saves or for creations is nearly full: app-object/saves.ts and creations.ts. */
export const tellFull = (env: Env, app: string, percent: number, kind: keyof typeof ROOMS) =>
  mailOwners(
    env,
    app,
    `The room for ${ROOMS[kind].name} in your app is nearly full`,
    (name) =>
      `${kind === "saves" ? `The game saves of your app ${name} use` : `What players share in your app ${name} uses`} ${percent}% of the room that ${kind === "saves" ? "they have" : "it has"}. Guests who play without a server can use half of the room, and this counts whichever is fuller.\n\n${ROOMS[kind].then}\n`,
  );

/** Steam refuses the key, so nothing goes there. Once, until something arrives again: app-object/steam.ts. */
export const tellSteamRefused = (env: Env, app: string) =>
  mailOwners(
    env,
    app,
    "Steam refuses the key of your app",
    (name) =>
      `Your app ${name} sends scores and achievements to Steam, and Steam refused the publisher key. So nothing goes there now, and no score comes off either.\n\nCheck that the group of the key in Steamworks still has this app, and that the key has no list of allowed IP addresses. If you made a new key, replace the old one in the settings of your studio. Your copy asks Steam again once a day, and at once after you replaced the key.\n`,
  );

/** Scores that Steam did not remove in time. How many, and never whose. */
export const tellNotRemoved = (env: Env, app: string, n: number) =>
  mailOwners(
    env,
    app,
    "Some scores may still be on Steam",
    (name) =>
      `Your app ${name} asked Steam for 2 days to remove ${n === 1 ? "a score" : `${n} scores`}, and Steam did not confirm it. The players said no, were hidden or were deleted, or you removed their entry. Your copy has stopped asking.\n\nYou can look at the leaderboards of your game in Steamworks, and remove scores or clear a leaderboard there.\n`,
  );
