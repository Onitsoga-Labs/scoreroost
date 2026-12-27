import { createHash, createPublicKey, randomBytes, timingSafeEqual, verify } from "node:crypto";
import type { z } from "zod";
import type { newPasskey, passkeyAnswer, passkeySite } from "../schemas";
import { type Refusal, overBudget } from "./score";
import type { Store } from "./store";
import type { Room } from "../guard";

/**
 * A passkey lets a player sign in without an email, a name or a password: WebAuthn level 3, sections 7.1 and 7.2.
 * The developer's page runs the browser's part on the developer's own domain, and the developer's server calls us with what came out.
 * We keep the public key, which opens nothing.
 * We do not store the signature counter: a synced passkey always sends 0, so it cannot show that there is a copy.
 */

export const MOST_PASSKEYS = 10;
const ASK_LASTS = 10 * 60_000;
/** What the browser waits for the player. Shorter than a challenge lasts, so that an answer in time still fits. */
const TIMEOUT = 5 * 60_000;
/** The flags of the authenticator's data: somebody was there, the device checked who (screen lock or PIN), the passkey can be copied, it was copied, a new key is in it. */
const UP = 0x01;
const UV = 0x04;
const BE = 0x08;
const BS = 0x10;
const AT = 0x40;

type Site = z.output<typeof passkeySite>;
type New = z.output<typeof newPasskey>["credential"];
type Answer = z.output<typeof passkeyAnswer>["credential"];

const bytes = (text: string) => Buffer.from(text, "base64url");
const sha256 = (data: string | Buffer) => createHash("sha256").update(data).digest();
/** No id of a player has a space, so a challenge never has the hash of one. */
const hashOf = (store: Store, challenge: string) => store.hash(`passkey ${challenge}`);
/** The proof in a challenge for signing in. We give this one out, so its text starts with a word that no hash that we store has. The app is in the hash. */
const proofOf = (store: Store, text: string) => Buffer.from(store.hash(`sign-in ${text}`), "hex");
const playerOf = (store: Store, id: string) => store.all<{ number: number; handle: string }>("SELECT number, handle FROM player WHERE external_id = ?", id)[0];

/** What waits for the browser to make a new passkey for this player, for their copy. Without the hash of the challenge. */
export const passkeyAsksOf = (store: Store, player: number) =>
  store
    .all<{ site: string; domain: string; ends: number }>("SELECT site, domain, ends FROM passkey_ask WHERE player = ? ORDER BY ends", player)
    .map(({ ends, ...ask }) => ({ ...ask, expires_at: new Date(ends).toISOString() }));

/** A player's passkeys, as an answer names them. Never the key. `handle` only on one that was made for another handle, before a merge. */
export const passkeysOf = (store: Store, player: number) =>
  store
    .all<{ id: string; domain: string; created: number; handle: string | null }>(
      "SELECT id, domain, passkey.created, nullif(passkey.handle, player.handle) AS handle FROM passkey JOIN player ON number = player WHERE player = ? ORDER BY passkey.created, id",
      player,
    )
    .map(({ created, handle, ...passkey }) => ({ ...passkey, created_at: new Date(created).toISOString(), ...(handle !== null && { handle }) }));

/** The one who is merged away leaves their passkeys to the player who stays. Each keeps the handle that it was made with, which the browser goes on to send. */
export function movePasskeys(store: Store, from: number, to: number) {
  store.all("UPDATE passkey SET player = ? WHERE player = ?", to, from);
}

/** The domain that a passkey belongs to: the one that was named, or the host of the site. */
const domainOf = ({ site, domain }: Site) => domain ?? new URL(site).hostname;

/** A new challenge for a passkey of this player, at the site that the developer's server named. We keep its hash until it is answered. */
function ask(store: Store, player: number, sent: Site, now: number) {
  const challenge = randomBytes(32).toString("base64url");
  store.all("INSERT INTO passkey_ask (hash, player, site, domain, ends) VALUES (?, ?, ?, ?, ?)", hashOf(store, challenge), player, sent.site, domainOf(sent), now + ASK_LASTS);
  return challenge;
}

/** The options of `navigator.credentials.create`, as the browser reads them from JSON. */
export function passkeyOptions(store: Store, id: string, site: Site, app: string, budget: Room, now: number) {
  return (
    overBudget(store, budget, now) ??
    store.change(now, () => {
      const player = playerOf(store, id);
      if (!player) return { refused: "no_player" as const };
      const saved = passkeysOf(store, player.number);
      if (saved.length >= MOST_PASSKEYS) return { refused: "too_many_passkeys" as const };
      // The handle is random, and the developer's own id stays out of the passkey. The page may put a nickname here.
      const name = `Player ${player.handle.slice(0, 4)}`;
      return {
        options: {
          rp: { id: domainOf(site), name: app },
          user: { id: player.handle, name, displayName: name },
          challenge: ask(store, player.number, site, now),
          pubKeyCredParams: [-7, -257].map((alg) => ({ type: "public-key", alg })),
          timeout: TIMEOUT,
          attestation: "none",
          authenticatorSelection: { residentKey: "required", requireResidentKey: true, userVerification: "required" },
          excludeCredentials: saved.map(({ id }) => ({ type: "public-key", id })),
        },
      };
    })
  );
}

/**
 * The options of `navigator.credentials.get`. No passkey is named, so the browser shows what it has for the domain.
 * Anybody can press a game's sign-in button, so this writes nothing: strangers must not use up the app's day.
 * The challenge carries what we would have stored: 32 bytes of proof, then random bytes, its end, the site and the domain. None of these has a space.
 */
export function signInOptions(store: Store, site: Site, now: number) {
  const text = [randomBytes(32).toString("base64url"), now + ASK_LASTS, site.site, domainOf(site)].join(" ");
  const challenge = Buffer.concat([proofOf(store, text), Buffer.from(text)]).toString("base64url");
  return { options: { challenge, rpId: domainOf(site), userVerification: "required", allowCredentials: [] as never[], timeout: TIMEOUT } };
}

/** What a challenge for signing in carries, or null when this app did not make it or it has ended. */
function carriedBy(store: Store, challenge: string, now: number) {
  const sent = bytes(challenge);
  if (sent.toString("base64url") !== challenge) return null; // Another way to write the same bytes would be a second try with it.
  const [proof, text] = [sent.subarray(0, 32), sent.subarray(32).toString("utf8")];
  if (proof.length !== 32 || !timingSafeEqual(proof, proofOf(store, text))) return null;
  const [, ends, site, domain] = text.split(" ") as [string, string, string, string];
  return Number(ends) > now ? { ends: Number(ends), site, domain } : null;
}

/** The challenge that the browser answers and the page that it ran on, or null when the answer is not of this type. A frame of another site has no origin that fits. */
function clientOf(clientDataJSON: string, type: "webauthn.create" | "webauthn.get") {
  let client: { type?: unknown; challenge?: unknown; origin?: unknown; crossOrigin?: unknown } | null;
  try {
    client = JSON.parse(bytes(clientDataJSON).toString("utf8"));
  } catch {
    return null;
  }
  if (client?.type !== type || typeof client.challenge !== "string") return null;
  return { challenge: client.challenge, origin: client.crossOrigin === true ? null : client.origin };
}

/**
 * The ask for a new passkey whose challenge the browser answers, or null when the answer does not fit one.
 * A found ask is gone at once, also when the rest of the check fails, so that each challenge is tried once.
 */
function useAsk(store: Store, clientDataJSON: string, player: number, now: number) {
  const client = clientOf(clientDataJSON, "webauthn.create");
  if (!client) return null;
  const hash = hashOf(store, client.challenge);
  const [found] = store.all<{ site: string; domain: string }>("SELECT site, domain FROM passkey_ask WHERE hash = ? AND player = ? AND ends > ?", hash, player, now);
  if (!found) return null;
  store.all("DELETE FROM passkey_ask WHERE hash = ?", hash);
  return client.origin === found.site ? found : null;
}

/** Whether the authenticator's data is for this domain and has these flags. It starts with the hash of the domain, the flags and a counter. */
function fromDomain(data: Buffer, domain: string, needed: number) {
  if (data.length < 37 || !data.subarray(0, 32).equals(sha256(domain))) return false;
  const flags = data[32]!;
  // A passkey that was copied must be one that can be copied.
  return (flags & needed) === needed && !(flags & BS && !(flags & BE));
}

/** Whether the data of a new passkey holds this id. After the 37 bytes above come 16 for the model, 2 for the length of the id, and the id. */
function holdsId(data: Buffer, id: string) {
  if (data.length < 55) return false;
  const end = 55 + data.readUInt16BE(53);
  return data.length >= end && data.subarray(55, end).toString("base64url") === id;
}

const loadKey = (key: string) => createPublicKey({ key: bytes(key), format: "der", type: "spki" });

/** ES256 is a P-256 key, and RS256 an RSA key of 2048 to 4096 bits. We take no other. */
function keyFits(key: string, algorithm: number) {
  try {
    const { asymmetricKeyType: type, asymmetricKeyDetails: details } = loadKey(key);
    if (algorithm === -7) return type === "ec" && details?.namedCurve === "prime256v1";
    return algorithm === -257 && type === "rsa" && details!.modulusLength! >= 2048 && details!.modulusLength! <= 4096;
  } catch {
    return false;
  }
}

/** A signature of an EC key is in DER, which is what `verify` reads. */
function signedBy(key: string, data: Buffer, signature: Buffer) {
  try {
    return verify("sha256", data, loadKey(key), signature);
  } catch {
    return false; // Broken bytes are one more way to be wrong.
  }
}

/** Saves the passkey that the browser made for this player. From then on they are no guest. */
export function savePasskey(store: Store, id: string, sent: New, now: number) {
  return store.change(now, () => {
    const player = playerOf(store, id);
    if (!player) return { refused: "no_player" as const };
    const wrong = { refused: "wrong_passkey" as const };
    const { clientDataJSON, authenticatorData, publicKey, publicKeyAlgorithm } = sent.response;
    const found = useAsk(store, clientDataJSON, player.number, now);
    if (!found) return wrong;
    const data = bytes(authenticatorData);
    if (!fromDomain(data, found.domain, UP | UV | AT) || !holdsId(data, sent.id) || !keyFits(publicKey, publicKeyAlgorithm)) return wrong;
    if (store.all("SELECT 1 FROM passkey WHERE id = ?", sent.id).length) return wrong;
    // Once more: two asks can be open at the same moment.
    if (passkeysOf(store, player.number).length >= MOST_PASSKEYS) return { refused: "too_many_passkeys" as const };
    store.all("INSERT INTO passkey (id, player, domain, key, created, handle) VALUES (?, ?, ?, ?, ?, ?)", sent.id, player.number, found.domain, publicKey, now, player.handle);
    store.all("UPDATE player SET guest = 0 WHERE number = ? AND guest = 1", player.number);
    return { passkeys: passkeysOf(store, player.number) };
  });
}

/**
 * Which player signed. A wrong passkey, an unknown one and an old or used challenge get the same answer.
 * Only a sign-in that succeeds writes: the hash of its challenge stays until the first cleanup after its end, so that the same answer never works twice.
 */
export function usePasskey(store: Store, sent: Answer, now: number): Refusal | { player: string } {
  return store.change(now, (): Refusal | { player: string } => {
    const wrong = { refused: "wrong_passkey" as const };
    const { clientDataJSON, authenticatorData, signature, userHandle } = sent.response;
    const client = clientOf(clientDataJSON, "webauthn.get");
    const asked = client && carriedBy(store, client.challenge, now);
    if (!asked || client.origin !== asked.site) return wrong;
    const hash = hashOf(store, client.challenge);
    if (store.all("SELECT 1 FROM passkey_ask WHERE hash = ?", hash).length) return wrong;
    const data = bytes(authenticatorData);
    if (!fromDomain(data, asked.domain, UP | UV)) return wrong;
    const [found] = store.all<{ external_id: string; handle: string; domain: string; key: string }>(
      // The handle that the passkey was made with, which is not the player's own after a merge.
      "SELECT external_id, passkey.handle, domain, key FROM passkey JOIN player ON number = player WHERE id = ?",
      sent.id,
    );
    if (!found || found.domain !== asked.domain || userHandle !== found.handle) return wrong;
    const signed = Buffer.concat([data, sha256(bytes(clientDataJSON))]);
    if (!signedBy(found.key, signed, bytes(signature))) return wrong;
    // No player in it: it says only that this challenge was used.
    store.all("INSERT INTO passkey_ask (hash, player, site, domain, ends) VALUES (?, NULL, ?, ?, ?)", hash, asked.site, asked.domain, asked.ends);
    return { player: found.external_id };
  });
}

/** Takes one passkey of a player away, such as that of a lost device. */
export function removePasskey(store: Store, id: string, passkey: string, now: number) {
  return store.change(now, () => ({
    removed: store.all("DELETE FROM passkey WHERE id = ? AND player = (SELECT number FROM player WHERE external_id = ?) RETURNING 1", passkey, id).length,
  }));
}
