import { createECDH } from "node:crypto";
import { z } from "zod";
import { googleToken, keyBytes } from "./google-token";
import { markOutsideKey, useOutsideKeys } from "./outside-keys";
import { isDown } from "./provider-token";
import { openOutside, sealOutside } from "./public-keys";
import type { PushDevice } from "./schemas";
import { WAIT, bodyOf } from "./steam";

/**
 * What rings on a device: the calls to Apple, to Google and to the makers of browsers. What rings for whom and when is in app-object/push.ts.
 * No address of a device, key, token or text is logged here or part of an error.
 */
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const LONGEST = 28 * 24 * 60 * 60; // Seconds that Google and browser makers keep a push for a device that is off.
const MOST_BYTES = 4096; // Of an answer, and what Apple and Google take.
const MOST_WEB = 3993; // What fits into the 4,096 bytes of a browser's push once it is encrypted.

export type Channel = PushDevice["channel"];
export type Device = { player: number; id: string; channel: Channel; app: string; sandbox: number; address: string; keys_json: string | null };
/** A key of the studio, as push needs it. */
export type PushKey = { id: string; workspace: string; channel: Channel; ids: { key_id?: string; team?: string; bundles?: string[]; project?: string; email?: string; public_key?: string }; secret: string; state: string | null; wrong: string | null };
/** What one device gets. `tag`: a newer one with it takes its place. `ends`: when it is worth nothing any more. `calm`: it need not wake a phone that saves its battery. `about`: what the game gets with it. */
export type Ring = { title: string; text: string; picture: string | null; icon: string | null; group: string | null; sound: boolean; badge: number | null; tag: string; ends: number; calm: boolean; about: { kind: string; line?: number; news?: number }; data: object | null; opens: string | null };
export type Call = { device: Device; key: PushKey; ring: Ring };
/**
 * What became of a call. `gone`: the device is no more. `refused`: this device can't get it with this key, so it goes and counts as failed. `key`: Apple or Google does not take the key. `wait`: try later. `unsent`: we never asked.
 * `after`: how long to wait, in milliseconds. `reason` is a word of theirs from the lists below, or the status.
 */
export type Said = { is: "sent" | "gone" | "refused" | "failed" | "wait" | "key" | "unsent"; reason: string; status: number; after?: number; ms: number };

/* ---- Addresses and keys ---- */

const WEB_HOSTS = /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+(\.[a-z0-9-]+)*\.push\.apple\.com|[a-z0-9-]+(\.[a-z0-9-]+)*\.notify\.windows\.com)$/;
/** These take the push of apps, and never that of a browser. */
const APP_HOSTS = ["api.push.apple.com", "api.sandbox.push.apple.com"];
/** A browser's push address at one of the four makers, or null. Anything else would let a player send our calls to a server of their own. */
export function webAddress(text: string): URL | null {
  const url = URL.parse(text);
  return url && url.protocol === "https:" && !url.port && !url.username && !url.password && WEB_HOSTS.test(url.hostname) && !APP_HOSTS.includes(url.hostname) ? url : null;
}
const bytes = (text: string) => Buffer.from(text, "base64url");
/** Whether this can be a device: what Apple, Google or the browser gave, in its form. */
export async function isDevice({ channel, address, keys }: Pick<PushDevice, "channel" | "address" | "keys">): Promise<boolean> {
  if (channel === "apns") return /^([0-9a-fA-F]{2}){32,100}$/.test(address);
  if (channel === "fcm") return /^[\w:-]{20,4096}$/.test(address);
  if (!keys || !webAddress(address)) return false;
  const [point, auth] = [bytes(keys.p256dh), bytes(keys.auth)];
  if (point.length !== 65 || point[0] !== 4 || auth.length !== 16) return false;
  return crypto.subtle.importKey("raw", point, { name: "ECDH", namedCurve: "P-256" }, false, []).then(
    () => true,
    () => false,
  );
}

const KINDS = { web: "web_push", fcm: "fcm", apns: "apns" } as const;
/** All keys with which this app can send. */
export const pushKeys = async (db: D1Database, app: string): Promise<PushKey[]> =>
  (await Promise.all((Object.keys(KINDS) as Channel[]).map(async (channel) => (await useOutsideKeys(db, app, KINDS[channel])).map((key) => ({ ...key, channel }))))).flat();

/* ---- Signing in ---- */

const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
/** A short text signed with a key on the curve P-256. */
export async function signed(secret: string, head: object, claims: object) {
  const key = await crypto.subtle.importKey("pkcs8", keyBytes(secret), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const said = `${part({ alg: "ES256", ...head })}.${part(claims)}`;
  return `${said}.${Buffer.from(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, Buffer.from(said))).toString("base64url")}`;
}

const APPLE_EVERY = 40 * MINUTE; // Apple refuses a token after an hour, and more than one in 20 minutes.
const kept = z.object({ token: z.string(), at: z.number() });
/** Apple's token for a key. All apps of the studio share it, so it stands sealed beside the key. */
async function appleToken(db: D1Database, app: string, key: PushKey, now: number): Promise<string> {
  const read = ({ state, workspace, id }: PushKey) => {
    const { data } = kept.safeParse(JSON.parse(state ?? "null"));
    return data && now >= data.at && now < data.at + APPLE_EVERY ? openOutside(workspace, id, "apns", data.token) : null;
  };
  const old = read(key);
  if (old) return old;
  const token = await signed(key.secret, { kid: key.ids.key_id }, { iss: key.ids.team, iat: Math.floor(now / 1000) });
  if (await markOutsideKey(db, key.id, { state: { token: sealOutside(key.workspace, key.id, "apns", token), at: now }, was: key.state })) return token;
  // Another app was first, and Apple wants one token only.
  const now_there = (await useOutsideKeys(db, app, "apns")).find(({ id }) => id === key.id);
  return (now_there && read({ ...now_there, channel: "apns" })) ?? token;
}

/* ---- The body ---- */

const size = (value: object) => Buffer.byteLength(JSON.stringify(value));
/** The body for one channel. When it is too long, first `data` goes, and then the text is cut. */
function fitted(ring: Ring, most: number, body: (ring: Ring) => object): object {
  if (size(body(ring)) <= most) return body(ring);
  let short = { ...ring, data: null };
  for (let letters = [...ring.text]; size(body(short)) > most && letters.length; short = { ...short, text: `${letters.join("").trimEnd()}…` }) letters = letters.slice(0, Math.floor(letters.length * 0.9));
  return body(short);
}
const some = (all: Record<string, unknown>) => Object.fromEntries(Object.entries(all).filter(([, value]) => value !== null && value !== undefined));
const secondsLeft = ({ ends }: Ring, now: number) => Math.min(LONGEST, Math.max(0, Math.floor((ends - now) / 1000)));

/** What Apple gets, straight or through Firebase. */
const applePart = ({ title, text, group, sound, badge, picture, about }: Ring, alert: boolean) =>
  some({ alert: alert ? { title, body: text } : null, badge, sound: sound ? "default" : null, "thread-id": group, category: about.kind, "mutable-content": picture ? 1 : null });
const appleHeaders = ({ calm, tag, ends }: Ring) => ({ "apns-push-type": "alert", "apns-priority": calm ? "5" : "10", "apns-expiration": String(Math.floor(ends / 1000)), "apns-collapse-id": tag });
const appleBody = (ring: Ring) => ({ aps: applePart(ring, true), ...ring.about, ...some({ data: ring.data, picture: ring.picture }) });

const googleBody = (ring: Ring, token: string, now: number) => ({
  message: {
    token,
    notification: some({ title: ring.title, body: ring.text, image: ring.picture }),
    // Google takes texts only.
    data: Object.fromEntries(Object.entries({ ...ring.about, ...some({ data: ring.data && JSON.stringify(ring.data), icon: ring.icon }) }).map(([name, value]) => [name, String(value)])),
    android: {
      priority: ring.calm ? "normal" : "high",
      ttl: `${secondsLeft(ring, now)}s`,
      collapse_key: ring.tag,
      notification: some({ tag: ring.tag, channel_id: ring.group, sound: ring.sound ? "default" : null, notification_count: ring.badge }),
    },
    apns: { headers: appleHeaders(ring), payload: { aps: applePart(ring, false) } },
  },
});

/** `web_push` tells new versions of Safari to show it by themselves, and that needs the page to open. Everywhere else the service worker of the game shows it: public/push-worker.js. */
const webBody = (ring: Ring) => ({
  ...(ring.opens && { web_push: 8030 }),
  notification: some({ title: ring.title, body: ring.text, navigate: ring.opens, icon: ring.icon, image: ring.picture, tag: ring.tag, silent: !ring.sound, app_badge: ring.badge, data: some({ ...ring.about, group: ring.group, data: ring.data }) }),
});

/**
 * Encrypts for one browser: RFC 8291, with the coding `aes128gcm` of RFC 8188, in one record. `own` and `salt` are new for each push, and only a test names them.
 */
export async function encrypted(text: Uint8Array, { p256dh, auth }: { p256dh: string; auth: string }, own = newPair(), salt: Uint8Array = crypto.getRandomValues(new Uint8Array(16))): Promise<Buffer> {
  const theirs = bytes(p256dh);
  const shared = own.computeSecret(theirs);
  const ours = own.getPublicKey();
  const hkdf = async (key: Uint8Array, salt: Uint8Array, info: Buffer, length: number) =>
    Buffer.from(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, await crypto.subtle.importKey("raw", key, "HKDF", false, ["deriveBits"]), length * 8));
  const secret = await hkdf(shared, bytes(auth), Buffer.concat([Buffer.from("WebPush: info\0"), theirs, ours]), 32);
  const [key, nonce] = await Promise.all([hkdf(secret, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16), hkdf(secret, salt, Buffer.from("Content-Encoding: nonce\0"), 12)]);
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, await crypto.subtle.importKey("raw", key, "AES-GCM", false, ["encrypt"]), Buffer.concat([text, Buffer.from([2])])); // 2 ends the last record.
  return Buffer.concat([salt, Buffer.from([0, 0, 16, 0, ours.length]), ours, Buffer.from(cipher)]); // Records of 4,096 bytes.
}
function newPair() {
  const pair = createECDH("prime256v1");
  pair.generateKeys();
  return pair;
}

/* ---- One call, and what its answer means ---- */

type Request = { url: string; headers: Record<string, string>; body: BodyInit };
async function requestOf({ device, ring }: Call, token: string, now: number): Promise<Request> {
  if (device.channel === "apns") {
    const host = APP_HOSTS[device.sandbox ? 1 : 0];
    return { url: `https://${host}/3/device/${device.address}`, headers: { authorization: `bearer ${token}`, "apns-topic": device.app, ...appleHeaders(ring) }, body: JSON.stringify(fitted(ring, MOST_BYTES, appleBody)) };
  }
  if (device.channel === "fcm") {
    // The token of the device is not in what Google counts.
    const extra = Buffer.byteLength(device.address);
    return { url: `https://fcm.googleapis.com/v1/projects/${device.app}/messages:send`, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(fitted(ring, MOST_BYTES + extra, (one) => googleBody(one, device.address, now))) };
  }
  const url = webAddress(device.address);
  if (!url) throw new Error("No push address."); // It was one when it came in.
  const sealed = await encrypted(Buffer.from(JSON.stringify(fitted(ring, MOST_WEB, webBody))), JSON.parse(device.keys_json!) as { p256dh: string; auth: string });
  return {
    url: url.href,
    headers: { authorization: token, "content-encoding": "aes128gcm", "content-type": "application/octet-stream", ttl: String(secondsLeft(ring, now)), urgency: ring.calm ? "low" : "high", topic: ring.tag },
    body: new Uint8Array(sealed),
  };
}

const APPLE = z.object({ reason: z.string() }).transform(({ reason }) => reason);
const GOOGLE = z.object({ error: z.object({ status: z.string().optional(), details: z.array(z.looseObject({ errorCode: z.string().optional() })).optional() }) }).transform(({ error }) => error.details?.find(({ errorCode }) => errorCode)?.errorCode ?? error.status ?? "");
/** What the answers of each channel mean. Only what speaks of the key itself stops it: anybody can register a false device. */
const MEANS: Record<string, { is: Said["is"]; after?: number }> = {
  "apns 410": { is: "gone" },
  "apns BadDeviceToken": { is: "refused" },
  "apns DeviceTokenNotForTopic": { is: "refused" },
  "apns InvalidProviderToken": { is: "key" },
  "apns ExpiredProviderToken": { is: "key" },
  "apns TooManyProviderTokenUpdates": { is: "key", after: 20 * MINUTE },
  "fcm UNREGISTERED": { is: "gone" },
  "fcm SENDER_ID_MISMATCH": { is: "refused" },
  "fcm THIRD_PARTY_AUTH_ERROR": { is: "failed" }, // It speaks of Apple's key inside Firebase, and one device can cause it.
  "fcm 401": { is: "key" },
  "fcm 403": { is: "key" },
  "web 403": { is: "gone" },
  "web 404": { is: "gone" },
  "web 410": { is: "gone" },
};
/** The reasons that we name. An answer can hold anything. */
const NAMED = Object.keys(MEANS).map((one) => one.split(" ")[1]!);
export function meaningOf(channel: Channel, status: number, body: unknown, retry: string | null): Omit<Said, "ms"> {
  const said = (channel === "apns" ? APPLE : GOOGLE).safeParse(body).data ?? "";
  const reason = NAMED.includes(said) ? said : String(status);
  if (status >= 200 && status < 300) return { is: "sent", reason: "sent", status };
  const means = MEANS[`${channel} ${reason}`] ?? MEANS[`${channel} ${status}`];
  if (means) return { ...means, reason, status };
  const seconds = Number(retry ?? NaN);
  return isDown(status) ? { is: "wait", reason, status, ...(seconds > 0 && { after: Math.min(HOUR, Math.max(MINUTE, seconds * 1000)) }) } : { is: "failed", reason, status };
}

/* ---- A round ---- */

const AT_ONCE = 6; // As many as a Worker may wait for.
const LAST_START = 5000; // So long after the first call no other one starts.

/**
 * Makes these calls: the first one of each key by itself, so that a wrong key costs one call, and then several at once. The answers are in the order of `calls`.
 * `take` says whether one more call to the outside may be made. `origin`: the address of this copy, which browser makers can write to.
 */
export async function sendAll(calls: Call[], { db, app, origin, take, gone }: { db: D1Database; app: string; origin: string; take: () => boolean; gone: () => boolean }): Promise<Said[]> {
  const began = Date.now();
  const none: Said = { is: "unsent", reason: "unsent", status: 0, ms: 0 };
  const said: Said[] = calls.map(() => none);
  const stopped = new Map<string, Said>();
  const tokens = new Map<string, Promise<string | Said>>();
  const signIn = async ({ key, device }: Call): Promise<string | Said> => {
    // When D1 does not take the new token, the round waits, as for Google.
    if (key.channel === "apns") return appleToken(db, app, key, Date.now()).catch(() => ({ is: "wait", reason: "silent", status: 0, ms: 0 }) as const);
    if (key.channel === "web") {
      const seconds = Math.floor(Date.now() / 1000);
      return `vapid t=${await signed(key.secret, { typ: "JWT" }, { aud: new URL(device.address).origin, exp: seconds + 12 * 3600, sub: origin })}, k=${key.ids.public_key}`;
    }
    if (!take()) return none;
    const got = await googleToken({ email: key.ids.email!, private_key: key.secret }, "https://www.googleapis.com/auth/firebase.messaging");
    return "token" in got ? got.token : { is: got.failed === "refused" ? "key" : "wait", reason: got.failed, status: 0, ms: 0 };
  };
  const tokenFor = (call: Call) => {
    const name = `${call.key.id} ${call.key.channel === "web" ? new URL(call.device.address).origin : ""}`;
    if (!tokens.has(name)) tokens.set(name, signIn(call));
    return tokens.get(name)!;
  };
  const one = async (at: number) => {
    const call = calls[at]!;
    const stop = stopped.get(call.key.id);
    if (stop) return void (said[at] = stop);
    if (gone() || Date.now() - began > LAST_START) return;
    let from = Date.now();
    try {
      const token = await tokenFor(call);
      if (typeof token !== "string") {
        said[at] = token;
        if (token.is === "key") stopped.set(call.key.id, token);
        return;
      }
      const { url, headers, body } = await requestOf(call, token, Date.now());
      if (gone() || !take()) return;
      from = Date.now();
      const res = await fetch(url, { method: "POST", headers, body, redirect: "manual", signal: AbortSignal.timeout(WAIT) }).catch(() => null);
      if (!res) return void (said[at] = { is: "wait", reason: "silent", status: 0, ms: Date.now() - from });
      const answer = res.ok || call.device.channel === "web" ? (await res.body?.cancel(), null) : await bodyOf(res, MOST_BYTES).catch(() => null);
      said[at] = { ...meaningOf(call.device.channel, res.status, answer, res.headers.get("retry-after")), ms: Date.now() - from };
      if (said[at].is === "key") stopped.set(call.key.id, said[at]);
    } catch {
      said[at] = { is: "failed", reason: "internal", status: 0, ms: Date.now() - from }; // An error of ours, for this device only.
    }
  };
  const heads = calls.map((_, at) => at).filter((at) => calls.findIndex(({ key }) => key.id === calls[at]!.key.id) === at);
  await Promise.all(heads.map(one));
  const rest = calls.map((_, at) => at).filter((at) => !heads.includes(at));
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let at; (at = rest.shift()) !== undefined; ) await one(at);
  }));
  return said;
}
