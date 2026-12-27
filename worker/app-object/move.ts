import { createHash, timingSafeEqual } from "node:crypto";
import { lettersOf } from "../letters";
import { type Refusal, overBudget } from "./score";
import { type Store, numberOf } from "./store";
import type { Room } from "../guard";

/** Codes that a player types on a new device. The answer to a right one is the developer's own id, and it goes to their server. We keep the hash only. */

const KINDS = {
  move: { length: 8, lasts: 10 * 60_000 },
  link: { length: 10, lasts: 10 * 60_000 }, // To join a sign-in to this player: join.ts. No call for moving takes it.
  // In the address that opens the game again after a sign-in in the browser. Nobody types it, so it is as long as a recovery code: 130 bits can't be guessed, and a try needs no count of the app that a flood could fill.
  // It opens only with the verifier of the game that asked, because another program can read an address.
  back: { length: 26, lasts: 10 * 60_000 },
  recovery: { length: 26, lasts: null }, // No end. It stops when it is used, when a new one is made, and with its player.
};
export type CodeKind = keyof typeof KINDS;

const hashOf = (store: Store, code: string, kind: CodeKind = "move") => store.hash(`${kind === "recovery" ? "move" : kind} ${code}`);

/** A new code takes the place of the one of the same kind. */
export function makeCode(store: Store, id: string, kind: CodeKind, budget: Room, now: number): Refusal | { code: string; expires_at: string | null } {
  return (
    overBudget(store, budget, now) ??
    store.change(now, (): Refusal | { code: string; expires_at: string | null } => {
      const player = numberOf(store, id);
      return player ? newCode(store, player, kind, now) : { refused: "no_player" };
    })
  );
}

/** Makes a code for a player and keeps its hash. `until`: when the secret of a signed-in player ends, who asked for it in the game. `challenge`: for `back`, and for no other. */
export function newCode(store: Store, player: number, kind: CodeKind, now: number, until: number | null = null, challenge: string | null = null) {
  const { length, lasts } = KINDS[kind];
  const code = lettersOf(length);
  // One without an end has a moment so far away that the clean-up never meets it.
  const ends = lasts === null ? Number.MAX_SAFE_INTEGER : now + lasts;
  store.all(
    "INSERT INTO move_code (player, kind, hash, ends, until, challenge) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (player, kind) DO UPDATE SET hash = excluded.hash, ends = excluded.ends, until = excluded.until, challenge = excluded.challenge",
    player,
    kind,
    hashOf(store, code, kind),
    ends,
    until,
    challenge,
  );
  return { code, expires_at: lasts === null ? null : new Date(ends).toISOString() };
}

/** Once. A wrong code, a used one and an old one get the same answer, and write nothing. */
export function useCode(store: Store, code: string, budget: Room, now: number): Refusal | { player: string } {
  if (!codeFor(store, code, now)) return { refused: "wrong_move_code" };
  return overBudget(store, budget, now) ?? store.change(now, () => takeCode(store, code, now));
}

type Found = { external_id: string; device: number; handle: string; ended: number; until: number | null; challenge: string | null };
/** `made`: as in `takeCode`. `verifier`: what the game kept when it opened the browser. With one only a code for `back` is found, and without one never, so a code of the one kind passes for the other nowhere. */
type Use = { made?: boolean; verifier?: string };
const find = (store: Store, code: string, now: number, { made, verifier }: Use) =>
  store
    .all<Found>(
      `SELECT external_id, device, handle, secrets_ended AS ended, until, challenge FROM move_code JOIN player ON number = player WHERE hash = ? AND ends > ?${made ? " AND (device = 1 OR (device = 2 AND until IS NOT NULL))" : ""}`,
      hashOf(store, code, verifier === undefined ? "move" : "back"),
      now,
    )
    .find(({ challenge }) => verifier === undefined || fits(verifier, challenge ?? ""));
/** S256 of RFC 7636. */
function fits(verifier: string, challenge: string) {
  const [made, kept] = [createHash("sha256").update(verifier).digest(), Buffer.from(challenge, "base64url")];
  return made.length === kept.length && timingSafeEqual(made, kept);
}
/** Whether `takeCode` would take it, and then whether its player signed in. */
export function codeFor(store: Store, code: string, now: number, use: Use = {}) {
  const found = find(store, code, now, use);
  return found && { signed: found.device === 2 };
}

/**
 * Uses a code up and says whose it was. With `made`, only one of a guest made by the game, or one that a signed-in player got in the game:
 * a code of another player stays as it is. The answer then has what the secret of the new device needs.
 */
export function takeCode(store: Store, code: string, now: number, use: Use = {}): Refusal | { player: string; ended?: number; signed?: { handle: string; until: number } } {
  const found = find(store, code, now, use);
  if (!found) return { refused: "wrong_move_code" };
  store.all("DELETE FROM move_code WHERE hash = ?", hashOf(store, code, use.verifier === undefined ? "move" : "back"));
  const { external_id: player, handle, ended, until } = found;
  return { player, ...(use.made && { ended }), ...(use.made && found.device === 2 && { signed: { handle, until: until! } }) };
}

/** Our number of the player whose link code this is, or undefined. It stays until `dropLinkCode`. */
export const ofLinkCode = (store: Store, code: string, now: number) => store.all<{ player: number }>("SELECT player FROM move_code WHERE hash = ? AND ends > ?", hashOf(store, code, "link"), now)[0]?.player;
export const dropLinkCode = (store: Store, player: number) => void store.all("DELETE FROM move_code WHERE player = ? AND kind = 'link'", player);
