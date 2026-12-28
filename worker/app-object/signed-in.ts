import { HAS_MORE_THAN_BLOCKS, erase, hasAnything } from "./erase";
import { joinBonds } from "./friends";
import type { Opened } from "./join";
import { countCall } from "./log";
import { type Holder, SIGN_IN_SHARES, gameCall, no, noRoom } from "./made";
import { setSelfHidden } from "./hidden";
import { decide, moveName } from "./merge";
import { codeFor, takeCode } from "./move";
import { hasOwnName, playerFor } from "./player";
import { AHEAD, type Refusal, overBudget } from "./score";
import { setChoice } from "./segment";
import { joinNoes } from "./parts";
import { type Proof, otherId, ownerOf, putSignIn, signInLines, spend, spent, whose } from "./sign-ins";
import { chooseSteam } from "./steam";
import { type Store, numberOf } from "./store";
import type { Room } from "../guard";

/**
 * Players who sign in with Google, Apple, Game Center, Play Games or Steam inside the game. The edge checked the token and made the id from it: worker/calls/sign-in.ts.
 * Here the nonce is used up, the player comes to exist, and a guest of this device can go into the account. All of it is one change.
 */

export type SignIn = Proof & { guest?: Holder; server: boolean };
/** The deleted list in D1 needs these. They are not part of an answer. */
type ForLists = { back?: { hash: string; at: number }; gone?: { hash: string; at: number } };
/** `own`: the player has an id of the developer, who joined this sign-in to it. Such a player gets no secret. */
export type SignedIn = Opened & { own?: true } & ForLists;

const goneLine = (store: Store, id: string) => store.all<{ hash: string; at: number }>("SELECT hash, at FROM deleted WHERE hash = ?", store.hash(id))[0];

export function signIn(store: Store, { guest, server, ...proof }: SignIn, budget: Room, now: number): Refusal | SignedIn {
  // Before any count: the same token sent again is no sign-in, and must not use up the day. Nothing else runs between this look and the change below.
  const used = spent(store, proof);
  if (used) return used;
  const known = whose(store, proof.id);
  // The developer's id never reaches a device.
  if (known && !known.device && !server) return no(store, { refused: "sign_in_on_server" });
  // This sign-in was taken away from the player whose id came from it. That player keeps the id, so the new one gets another.
  const other = !known && numberOf(store, proof.id) !== undefined;
  const run = (): SignedIn => {
    const key = spend(store, proof);
    const id = known?.id ?? (other ? otherId() : proof.id);
    if (!known) {
      // Who was deleted and comes back starts from nothing. The line then ends just before this moment, so that what is older still stays away.
      if (!other) store.all("UPDATE deleted SET at = ? WHERE hash = ? AND at >= ?", now - 1, store.hash(id), now);
      const number = playerFor(store, id, now, "signed in", proof.provider)!;
      if (other) putSignIn(store, number, proof.id, proof.provider, now);
      if (!server) store.use("open_players");
    }
    const { number, device, handle, ended } = ownerOf(store, id)!;
    const back = goneLine(store, id);
    // Who went into this account at a join: the line for D1 goes out again, in case it did not arrive.
    const gone = bring(store, id, number, guest, key, now) ?? (known && id !== proof.id ? goneLine(store, proof.id) : undefined);
    const sync = chooseSteam(store, number, proof, now); // After the guest went in, who may have hidden themself.
    return { player: id, handle, ended, ...sync, ...(!device && { own: true as const }), ...signInLines(store, number), ...(back && { back }), ...(gone && { gone }) };
  };
  if (!server) return (known ? null : noRoom(store, budget, now, SIGN_IN_SHARES.players)) ?? gameCall(store, budget, now, run, "open_calls", SIGN_IN_SHARES.calls);
  // The developer's server has the whole budget, as for an event. A flood of games never stops it.
  return (
    overBudget(store, budget, now) ??
    store.change(now, () => {
      const said = run();
      countCall(store, { call: "sign_in", player: said.player }, now);
      return said;
    })
  );
}

/**
 * The player of a code that somebody typed, or that came back from the browser with the verifier. It opens no player of the developer's server.
 * A wrong code writes nothing and uses nothing, so guesses never keep a guest from playing. The edge counts them: worker/calls/guests.ts. One that needs a verifier and has none, or the other way round, is a wrong code too, and stays good.
 * The guest of this device goes along only after the sign-in that this game started, so never with a typed code: else a code that a stranger hands out would take the progress of whoever types it. The schema refuses that, and so does this.
 */
export function guestMove(store: Store, { code, verifier, guest }: { code: string; verifier?: string; guest?: Holder }, budget: Room, now: number): ReturnType<typeof takeCode> | (Exclude<ReturnType<typeof takeCode>, Refusal> & ForLists) {
  const use = { made: true, verifier };
  const found = codeFor(store, code, now, use);
  if (!found) return no(store, { refused: "wrong_move_code" });
  const back = verifier !== undefined && found.signed;
  const run = () => {
    const said = takeCode(store, code, now, use);
    if ("refused" in said || !back) return said;
    const gone = bring(store, said.player, numberOf(store, said.player)!, guest, `move ${store.hash(`move ${code}`).slice(0, 32)}`, now);
    return { ...said, ...(gone && { gone }) };
  };
  return gameCall(store, budget, now, run, "open_calls", back ? SIGN_IN_SHARES.calls : undefined);
}

/* A player leaves with a fresh proof, for one whose secret has ended or is on no device. It never makes a player. Whether there was one, only this file and the two lists know: no answer says it. */

/** The hash of the player whom this proof opens, or why it is no proof. `hash` is missing when it opens nobody. It writes nothing. */
export function whoLeaves(store: Store, proof: Proof): Refusal | { hash?: string } {
  const used = spent(store, proof);
  if (used) return used;
  const player = whose(store, proof.id);
  return player ? { hash: store.hash(player.id) } : {};
}
/** As `eraseGuest`: no share and no budget stops it, and the developer's server hears the ids of the joined sign-ins. Also a player with an id of the developer, who joined this sign-in. */
export function leave(store: Store, proof: Proof, budget: Room, now: number): Refusal | { hash?: string; at: number } {
  const used = spent(store, proof);
  if (used) return used;
  const [player, at] = [whose(store, proof.id), now + AHEAD];
  const said = player && erase(store, player.id, at, budget, now, "open_calls");
  if (said && "refused" in said) return said;
  store.change(now, () => void spend(store, proof), "open_calls");
  return { ...(player && { hash: store.hash(player.id) }), at };
}

/**
 * Puts the guest of this device into an account that has nothing here yet. In every other case only their choices and their name go along, and the answer does not say so:
 * a guest whom the developer hid must not hear that they are hidden. One whom the developer only keeps stays where they are too. An account that took one in has a `last_day` for good, so it takes no second one.
 */
function bring(store: Store, id: string, player: number, holder: Holder | undefined, key: string, now: number) {
  if (holder === undefined || (typeof holder !== "string" && "handle" in holder)) return; // None, or the secret of somebody who signed in before.
  const [guest, ended] = typeof holder === "string" ? [holder, 0] : [holder.id, holder.ended];
  // They went into an account already. The line for D1 goes out again, in case it did not arrive.
  const gone = goneLine(store, guest);
  if (gone) return gone;
  const [from] = store.all<{ number: number; guest: number; last_day: string | null; no_segments: number; no_name: number; no_feedback: number; hidden_self: number; hidden_dev: number; restricted: number | null }>(
    "SELECT number, guest, last_day, no_segments, no_name, no_feedback, hidden_self, hidden_dev, restricted FROM player WHERE external_id = ? AND device = 1 AND secrets_ended = ?",
    guest,
    ended,
  );
  if (!from) return;
  // Their no to player segments and to public lists goes along, and a stop of names or messages, and blocks on both sides, also when nothing else does: it is the same person.
  if (from.no_segments) setChoice(store, player, false, now);
  if (from.hidden_self) setSelfHidden(store, player, true);
  if (from.no_name) moveName(store, from.number, player);
  if (from.no_feedback) store.all("UPDATE player SET no_feedback = 1 WHERE number = ? AND no_feedback = 0", player);
  joinNoes(store, from.number, player); // To invites, to lists of recent players and to groups, and the stop of a maker.
  joinBonds(store, from.number, player, true); // Whom they blocked, and who blocked them.
  if (!from.guest || from.hidden_dev || from.restricted !== null) return;
  const [account] = store.all<{ last_day: string | null; hidden_dev: number; restricted: number | null }>("SELECT last_day, hidden_dev, restricted FROM player WHERE number = ?", player);
  if (account!.restricted !== null) return;
  // Without a day the guest never sent a score. They can still have something, such as points that the developer gave them, or a name that they chose.
  if (from.last_day === null && !hasAnything(store, from.number) && !hasOwnName(store, from.number)) return;
  // The guest stays behind where the account has something. Blocks are not something: those of the guest were just copied into it. The developer's server can give points and the rest to a player who never played.
  // Their name leaves them all the same, or the player would meet their own old guest on a board as a second Ann.
  if (account!.hidden_dev || account!.last_day !== null || hasAnything(store, player, HAS_MORE_THAN_BLOCKS)) return void moveName(store, from.number, player);
  const said = decide(store, id, { guest, add: true }, key, now, player);
  return "hash" in said ? { hash: said.hash!, at: said.at! } : undefined;
}
