import type { Room } from "../guard";
import { MOST_JOINS } from "../numbers";
import { HAS_MORE_THAN_BLOCKS, hasAnything } from "./erase";
import { countCall } from "./log";
import { SIGN_IN_SHARES, gameCall, no } from "./made";
import { type MergeInput, type Merged, decide } from "./merge";
import { dropLinkCode, newCode, ofLinkCode } from "./move";
import { allNumbered, named } from "./player";
import { type Refusal, overBudget } from "./score";
import { NEW_DAYS, type Proof, type SignInLine, addSignIn, dropSignIns, notTogether, ownerNumbered, ownerOf, rowsOf, signInLines, signInsOf, spend, spent, whose } from "./sign-ins";
import { chooseSteam } from "./steam";
import { DAY, type Store } from "./store";

/**
 * One account across sign-ins. The edge checked each proof: worker/calls/sign-in.ts.
 * In a game, a join needs a proof on the device that has the account, which gives a code, and a proof on the other device with that code. A secret of ours is never enough.
 * A sign-in never takes away one that was joined before it, however long ago: a stranger who was let in could else lock the player out. The developer's server can take any away.
 * What of the two players stays is what a merge says: merge.ts. A game never adds two totals up.
 */

type Owner = NonNullable<ReturnType<typeof whose>>;
/** `label` is what a board shows, so that the player can tell the two apart. */
type Side = { label: string; last_day: string | null };
export type JoinRefusal = Refusal & { account?: Side; this?: Side; slots?: string[]; issues?: object[] };
/** What the secret of the player needs, and the list of sign-ins. `steam_sync`: whether their scores go to Steam, when the call said something about it. */
export type Opened = { player: string; handle: string; ended: number; sign_ins?: SignInLine[]; steam_sync?: boolean };
/** For the deleted list in D1. No part of an answer. */
type Gone = { gone?: { hash: string; at: number } };

const opened = (store: Store, number: number): Opened => {
  const { id: player, handle, ended } = ownerNumbered(store, number)!;
  return { player, handle, ended, ...signInLines(store, number) };
};
const sideOf = (store: Store, { number, last_day }: Owner): Side => {
  const [row] = store.all<Parameters<typeof named>[0]>("SELECT name, name_tag, name_late, handle FROM player WHERE number = ?", number);
  return { label: named(row!, allNumbered(store)).label, last_day };
};
/** A block goes along in any case, so it is no progress. */
const hasProgress = (store: Store, { number, last_day }: Owner) => last_day !== null || hasAnything(store, number, HAS_MORE_THAN_BLOCKS);

/** A code for the account of this sign-in. It makes no player. */
export function linkCode(store: Store, proof: Proof, budget: Room, now: number): Refusal | { player: string; code: string; expires_at: string } {
  const used = spent(store, proof);
  if (used) return used;
  const player = whose(store, proof.id);
  if (!player) return no(store, { refused: "no_player" });
  if (!player.device) return no(store, { refused: "sign_in_on_server" });
  if (player.restricted !== null) return no(store, { refused: "player_restricted" });
  const alone = notTogether(signInsOf(store, player), []);
  if (alone) return no(store, alone);
  return gameCall(
    store,
    budget,
    now,
    () => {
      spend(store, proof);
      const { code, expires_at } = newCode(store, player.number, "link", now);
      return { player: player.id, code, expires_at: expires_at! };
    },
    "open_calls",
    SIGN_IN_SHARES.calls,
  );
}

type Choice = Pick<MergeInput, "add" | "keep" | "saves">;
/**
 * Joins one sign-in to a player, inside a change, after the proof was used up. Everything that can refuse comes before the first write.
 * `fits` has the last word on a sign-in that has a player of its own.
 */
function join(store: Store, account: Owner, proof: Proof, choice: Choice, key: string, now: number, fits: (other: Owner, progress: boolean) => JoinRefusal | null): JoinRefusal | ({ merged: boolean } & Gone) {
  const other = whose(store, proof.id);
  if (other?.number === account.number) return { merged: false };
  // What the developer only keeps stays as it is, on either side.
  if (account.restricted !== null || (other && other.restricted !== null)) return { refused: "player_restricted" };
  // One with another way in stays whole, or its owner would lose it. So does a player with an id of the developer.
  if (other && (!other.device || rowsOf(store, other.number).length > 1)) return { refused: "sign_in_linked" };
  const never = notTogether(signInsOf(store, account), [proof]);
  if (never) return never;
  if (!other) {
    addSignIn(store, account, proof, now);
    return { merged: false };
  }
  const merged = hasProgress(store, other);
  const unfit = fits(other, merged);
  if (unfit) return unfit;
  const said: Merged = decide(store, account.id, { guest: other.id, any: true, ...choice }, key, now, account.number);
  if ("refused" in said) return said;
  return { merged, ...(said.hash !== undefined && { gone: { hash: said.hash, at: said.at! } }) };
}

/** The second device: its own sign-in, and the code of the first. The account of the code stays, with its id. */
export function link(store: Store, proof: Proof, code: string, keep: "account" | "this" | undefined, budget: Room, now: number): JoinRefusal | (Opened & { merged: boolean } & Gone) {
  const used = spent(store, proof);
  if (used) return used;
  const run = (): JoinRefusal | (Opened & { merged: boolean } & Gone) => {
    const key = spend(store, proof); // Before the code is looked at, so that each guess costs a sign-in.
    const number = ofLinkCode(store, code, now);
    const account = number === undefined ? undefined : ownerNumbered(store, number);
    if (!account) return no(store, { refused: "wrong_link_code" });
    const stands = keep === "this" ? "guest" : "player";
    const said = join(store, account, proof, { add: false, keep: stands, saves: stands }, key, now, (other, progress) => {
      if (!progress) return null;
      if (account.joins + other.joins >= MOST_JOINS) return { refused: "joined_too_often" };
      return keep ? null : { refused: "both_have_progress", account: sideOf(store, account), this: sideOf(store, other) };
    });
    // The code stays after a refusal, so that the player can sign in once more and choose.
    if ("refused" in said) return no(store, said);
    dropLinkCode(store, account.number);
    if (said.merged) store.all("UPDATE player SET joins = joins + 1 WHERE number = ?", account.number);
    return { ...said, ...opened(store, account.number), ...chooseSteam(store, account.number, proof, now) };
  };
  return gameCall(store, budget, now, run, "open_calls", SIGN_IN_SHARES.calls);
}

/** The developer's server says whose sign-in this is. The player can have an id of its own. */
export function serverJoin(store: Store, id: string, proof: Proof, choice: Choice, budget: Room, now: number): JoinRefusal | ({ player: string; merged: boolean } & Pick<Opened, "sign_ins" | "steam_sync"> & Gone) {
  const used = spent(store, proof);
  if (used) return used;
  const account = ownerOf(store, id);
  if (!account) return no(store, { refused: "no_player" });
  return (
    overBudget(store, budget, now) ??
    store.change(now, (): JoinRefusal | ({ player: string; merged: boolean } & Pick<Opened, "sign_ins" | "steam_sync"> & Gone) => {
      const said = join(store, account, proof, choice, spend(store, proof), now, () => null);
      countCall(store, { call: "join_sign_in", player: id }, now, said);
      return "refused" in said ? said : { player: id, ...said, ...signInLines(store, account.number), ...chooseSteam(store, account.number, proof, now) };
    })
  );
}

/**
 * The player takes a newer sign-in away with an older one, or with `newer` all of them at once: of two that a stranger has, the one that is left could join the other again.
 * With their own sign-in they leave the account, if it has another one. So whoever joined a stranger's account by mistake gets out of it. No secret comes back then.
 * With a code by email only one that was joined in the last 30 days goes: an address can belong to somebody else one day, and that person must not throw out a sign-in of long standing. `stayed` names those.
 * No share and no budget stops it. A refusal writes nothing.
 */
export function unlink(store: Store, proof: Proof, gone: string, now: number): Refusal | (Opened & { stayed?: string[] }) | { left: true } {
  const used = spent(store, proof);
  if (used) return used;
  const player = whose(store, proof.id);
  if (!player) return no(store, { refused: "unknown_sign_in" });
  if (!player.device) return no(store, { refused: "sign_in_on_server" });
  const rows = rowsOf(store, player.number);
  const leaves = gone === proof.id;
  if (leaves && rows.length < 2) return no(store, { refused: "only_sign_in" });
  const mine = rows.find(({ id }) => id === proof.id);
  const named = rows.filter(({ id, added }) => (gone === "newer" ? mine && added > mine.added : id === gone));
  const old = proof.provider === "email" && !leaves ? named.filter(({ added }) => added <= now - NEW_DAYS * DAY) : [];
  const others = named.filter((one) => !old.includes(one));
  if (!mine || !named.length) return no(store, { refused: "unknown_sign_in" });
  if (named[0]!.added < mine.added) return no(store, { refused: "sign_in_too_new" });
  if (!others.length) return no(store, { refused: "sign_in_too_old" });
  return store.change(
    now,
    () => {
      spend(store, proof);
      dropSignIns(store, player.number, others);
      return leaves ? { left: true as const } : { ...opened(store, player.number), ...(old.length && { stayed: old.map(({ id }) => id) }) };
    },
    "open_calls",
  );
}

/** The developer's server takes any away, with `newer` also all that were joined after it, but not the last way into an account that has no other. */
export function serverUnlink(store: Store, id: string, gone: string, newer: boolean, now: number): Refusal | { removed: number; sign_ins: SignInLine[] } {
  const player = ownerOf(store, id);
  if (!player) return no(store, { refused: "no_player" });
  const all = signInsOf(store, player);
  const named = all.find((one) => one.id === gone);
  const away = all.filter((one) => one === named || (newer && named && one.added > named.added));
  if (away.length && player.device && away.length === all.length) return no(store, { refused: "only_sign_in" });
  if (away.length) store.change(now, () => dropSignIns(store, player.number, away));
  return { removed: away.length, sign_ins: signInLines(store, player.number).sign_ins ?? [] };
}
