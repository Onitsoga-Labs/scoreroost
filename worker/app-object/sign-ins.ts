import { randomBytes } from "node:crypto";
import type { Provider } from "../schemas";
import { MOST_SIGN_INS } from "../numbers";
import { dropCode, isWaiting } from "./mail-code";
import { endAll } from "./made";
import { SIGNED_IN } from "./player";
import { dropDevices } from "./push";
import { leaveGuestRoom } from "./creations";
import { leaveGuests } from "./saves";
import type { Refusal } from "./score";
import { forgetSteam, moveSteam } from "./steam";
import { DAY, type Store, iso } from "./store";

/**
 * Which sign-ins open which player. A player who never joined a second one has no row: their `external_id` is the id of their sign-in.
 * From the first join on, every sign-in of the player has a row, also the one that the id came from. That one can then be taken away, and the id stays.
 * `addSignIn` is the only way in. join.ts has the calls.
 */

/** Apple's agreement on Game Center data has to be read by a lawyer first. Empty this list to let Game Center join. */
const NOT_JOINED: readonly string[] = ["game_center"];
export const NEW_DAYS = 30; // For so long the game hears that a sign-in is new, and a code by email can take it away.
const UNUSED_MONTHS = 24;

/** A proof that the edge has checked. `id` is made from it. `once`: a signature that had no nonce in it, and until when it would pass again. `mail`: the text of a code by email, which must still wait. `steam`: the SteamID when the player said yes to the sync, null for a no, and undefined when nothing was said. */
export type Proof = { id: string; provider: Provider; nonce: string; ends: number; once?: { text: string; ends: number }; mail?: string; steam?: string | null };
export type SignInLine = { id: string; provider: Provider; added_at: string; used_at?: string };
/** What the game shows its player: without the id. `new`: it was joined in the last 30 days, after the first one. */
export type JoinedSignIn = { provider: Provider; added_at: string; new?: true };

/* ---- A proof works once, for a sign-in, a code, a join and a removal together ---- */

const nonceOf = (store: Store, { nonce }: Proof) => store.hash(`nonce ${nonce}`);
/** Why this proof can't be used, or null. It writes nothing. Nothing else may run between this look and `spend`. */
export function spent(store: Store, proof: Proof): Refusal | null {
  const used = (hash: string) => store.all("SELECT 1 FROM sign_in_nonce WHERE hash = ?", hash).length > 0;
  const refused = used(nonceOf(store, proof)) ? "wrong_nonce" : proof.once && used(store.hash(proof.once.text)) ? "wrong_sign_in" : proof.mail && !isWaiting(store, proof.mail) ? "wrong_code" : null;
  if (!refused) return null;
  store.refuse(refused);
  return { refused };
}
/** Uses it up. Kept until it would have ended by itself. The answer names this proof in the keys of an event. */
export function spend(store: Store, proof: Proof) {
  const hash = nonceOf(store, proof);
  store.all("INSERT INTO sign_in_nonce (hash, ends) VALUES (?, ?)", hash, proof.ends);
  if (proof.once) store.all("INSERT INTO sign_in_nonce (hash, ends) VALUES (?, ?)", store.hash(proof.once.text), proof.once.ends);
  if (proof.mail) dropCode(store, proof.mail);
  // Once a month at most. An email sign-in that nobody uses ends one day: clean.ts.
  if (proof.provider === "email") store.all("UPDATE joined_sign_in SET used = ?1 WHERE id = ?2 AND ifnull(used, added) <= ?1 - ?3", store.now(), proof.id, NEW_DAYS * DAY);
  return `sign-in ${hash.slice(0, 32)}`;
}

/* ---- Who a sign-in opens ---- */

type Owner = { number: number; id: string; handle: string; created: number; device: number; provider: Provider | null; ended: number; joins: number; restricted: number | null; last_day: string | null };
const OWNER = "SELECT number, external_id AS id, handle, created, device, provider, secrets_ended AS ended, joins, restricted, last_day FROM player";
export const ownerOf = (store: Store, id: string) => store.all<Owner>(`${OWNER} WHERE external_id = ?`, id)[0];
export const ownerNumbered = (store: Store, number: number) => store.all<Owner>(`${OWNER} WHERE number = ?`, number)[0];

type Row = { id: string; provider: Provider; added: number; used: number | null };
/** The oldest first. */
export const rowsOf = (store: Store, player: number) => store.all<Row>("SELECT id, provider, added, used FROM joined_sign_in WHERE player = ? ORDER BY added", player);
/** The sign-ins that open this player, with or without rows. */
export const signInsOf = (store: Store, { number, id, device, provider, created }: Pick<Owner, "number" | "id" | "device" | "provider" | "created">): Row[] => {
  const rows = rowsOf(store, number);
  return rows.length || device !== 2 || !provider ? rows : [{ id, provider, added: created, used: provider === "email" ? store.now() : null }]; // We do not know when it was last used, so it counts from now.
};

/**
 * The player whom this sign-in opens, or undefined. Everything that has a proof asks here, and never by `external_id`:
 * the sign-in that an id came from may be gone from that player.
 */
export function whose(store: Store, id: string): Owner | undefined {
  const [row] = store.all<{ player: number }>("SELECT player FROM joined_sign_in WHERE id = ?", id);
  if (row) return ownerNumbered(store, row.player);
  const player = ownerOf(store, id);
  return player && !rowsOf(store, player.number).length ? player : undefined;
}

/** The id of a new player for a sign-in whose own id still names the player that it was taken from. Its row must be written with it. */
export const otherId = () => `${SIGNED_IN}${randomBytes(24).toString("base64url")}`;
export const putSignIn = (store: Store, player: number, id: string, provider: Provider, added: number, used: number | null = null) =>
  void store.all("INSERT INTO joined_sign_in (id, player, provider, added, used) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET player = excluded.player, provider = excluded.provider, added = excluded.added, used = excluded.used", id, player, provider, added, used);

/** Why these sign-ins can't open one player, or null. The one place that asks. */
export function notTogether(one: Row[], more: { provider: Provider }[]): Refusal | null {
  if ([...one, ...more].some(({ provider }) => NOT_JOINED.includes(provider))) return { refused: "game_center_not_joined" };
  return one.length + more.length > MOST_SIGN_INS ? { refused: "too_many_sign_ins" } : null;
}

/** The Steam sign-in of an account that was deleted at Steam: steam-deleted.ts. It opens nothing. It stands until another sign-in is there, so that `whose` does not open the player to one that was taken away. */
const isDead = ({ provider, used }: Row) => provider === "steam" && used !== null;
export const markDead = (store: Store, player: number, { id, provider, added }: Row) => putSignIn(store, player, id, provider, added, added);

/** Lets a sign-in open this player, inside a change and after `notTogether`. A guest that the game made is one no more, so their old secret, which has no end, stops. */
export function addSignIn(store: Store, player: Owner, { id, provider, used }: { id: string; provider: Provider; used?: number | null }, now: number) {
  const had = signInsOf(store, player);
  if (had.length && !rowsOf(store, player.number).length) putSignIn(store, player.number, had[0]!.id, had[0]!.provider, had[0]!.added, had[0]!.used); // Or the first one would open nobody.
  putSignIn(store, player.number, id, provider, Math.max(now, (had.at(-1)?.added ?? 0) + 1), used);
  for (const one of had.filter(isDead)) store.all("DELETE FROM joined_sign_in WHERE id = ?", one.id); // Or the player could take their one real sign-in away.
  store.all("UPDATE player SET guest = 0 WHERE number = ? AND guest = 1", player.number);
  if (player.device !== 1) return;
  leaveGuests(store, player.number);
  leaveGuestRoom(store, player.number);
  store.all("UPDATE player SET device = 2 WHERE number = ?", player.number);
  store.all("UPDATE name_check SET who = min(who, 1) WHERE team = 0 AND number = ? AND state <> 'refused'", player.number);
  endAll(store, player.number);
}

/** Why the sign-ins of these two players can't open one, or null. */
export const signInsApart = (store: Store, one: string, other: string) => notTogether(signInsOf(store, ownerOf(store, one)!), signInsOf(store, ownerOf(store, other)!));
/** For a merge: the sign-ins of the one who goes open the other. Where they can't be together, they stay behind, and the person starts a new player with them. */
export function moveSignIns(store: Store, from: string, to: string, now: number) {
  const gone = ownerOf(store, from)!;
  if (gone.joins) store.all("UPDATE player SET joins = joins + ? WHERE external_id = ?", gone.joins, to);
  if (signInsApart(store, from, to)) return;
  moveSteam(store, gone.number, ownerOf(store, to)!.number);
  for (const one of signInsOf(store, gone)) if (!isDead(one)) addSignIn(store, ownerOf(store, to)!, { ...one, used: one.provider === "email" ? (one.used ?? one.added) : null }, now); // `added` starts anew, and the last use does not.
}

/**
 * Takes these away, and with them every way in that was made while they were there. Inside a change.
 * Also the recovery code, and the passkeys that were made since the first of them or came with a merged player: the developer's server gave those to whoever was in the account.
 */
export function dropSignIns(store: Store, player: number, gone: Row[]) {
  for (const { id, provider } of gone) {
    store.all("DELETE FROM joined_sign_in WHERE id = ? AND player = ?", id, player);
    if (provider === "steam") forgetSteam(store, player, id);
  }
  endAll(store, player);
  dropDevices(store, player);
  store.all("DELETE FROM move_code WHERE player = ?", player);
  store.all("DELETE FROM passkey_ask WHERE player = ?", player);
  store.all("DELETE FROM passkey WHERE player = ?1 AND (created >= ?2 OR handle <> (SELECT handle FROM player WHERE number = ?1))", player, Math.min(...gone.map(({ added }) => added)));
}

/**
 * Ends the email sign-ins that nobody used for 24 months, when the player has another one: an address can belong to somebody else by then. So also for a player who plays every day.
 * Nobody came in with it for so long, so nobody has to be thrown out: secrets, passkeys and codes stay. How many were ended, `most` at a time.
 */
export function dropUnused(store: Store, now: number, most: number) {
  const before = new Date(now).setUTCMonth(new Date(now).getUTCMonth() - UNUSED_MONTHS);
  const old = store.all<Row & { player: number }>(
    `SELECT id, provider, added, used, player FROM joined_sign_in one WHERE provider = 'email' AND ifnull(used, added) < ?
     AND EXISTS (SELECT 1 FROM joined_sign_in other WHERE other.player = one.player AND other.id <> one.id) LIMIT ?`,
    before,
    most,
  );
  for (const one of old) if (rowsOf(store, one.player).length > 1) store.all("DELETE FROM joined_sign_in WHERE id = ?", one.id); // Asked again: of two old ones, one stays.
  return old.length;
}

/* ---- What an answer says of them ---- */

const said = ({ id, provider, added, used }: Row): SignInLine => ({ id, provider, added_at: iso(added), ...(used !== null && { used_at: iso(used) }) });
/** Only for a player who has or had more than one. */
export function signInLines(store: Store, player: number): { sign_ins?: SignInLine[] } {
  const rows = rowsOf(store, player);
  return rows.length ? { sign_ins: rows.map(said) } : {};
}
export function joinedOf(store: Store, player: number): { sign_ins?: JoinedSignIn[] } {
  const rows = rowsOf(store, player);
  if (!rows.length) return {};
  // Of a player whose id came from no sign-in, the first one was joined too.
  const [first, since] = [ownerNumbered(store, player)!.provider === null ? -1 : 0, store.now() - NEW_DAYS * DAY];
  return { sign_ins: rows.map(({ provider, added }, at) => ({ provider, added_at: iso(added), ...(at > first && added > since && { new: true as const }) })) };
}
