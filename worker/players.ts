import { appObject } from "./app-object";
import type { Holder } from "./app-object/made";
import { AHEAD } from "./app-object/score";
import type { SaveOf } from "./app-object/saves";
import type { Proof } from "./app-object/sign-ins";
import type { App } from "./apps";
import { strangersOut } from "./guard";
import { openReceipt, sealReceipt } from "./public-keys";

/**
 * Deletes a player for the developer. The app's object goes first. When the second list fails, the caller gets an error and sends the same call again.
 * The time may be as far ahead of our clock as an event's may. Cut to our clock, an event from before the deletion could look newer and bring the player back.
 * Without a time it is the latest one that an event can have now: what still waits in a queue stays out, and so does what the player does in the next minutes.
 * With `receipt` the answer also has a sealed text that says what we were told, and when.
 */
export async function erasePlayer(env: Env, app: App, id: string, occurred = Infinity, receipt = false) {
  // The object cuts the time, by the app's own clock, which is ahead of ours in a test app. It says what the time became.
  const object = appObject(env, app);
  const said = await object.erase(id, occurred, app.room);
  if (!("hash" in said)) return said;
  const { hash, at, in_rooms, ...answer } = { in_rooms: undefined, ...said };
  await recordDeletion(env, app, hash, at);
  // No yes before every match has heard it. What else there is to know stands in the answer too, because the next one has it no more.
  if (in_rooms && !(await object.leftRooms(id))) return { refused: "match_not_told" as const, retry_after: 30, ...answer };
  // Not on a refusal: then the player is still here.
  return receipt && !("refused" in answer) ? { ...answer, receipt: sealReceipt(app.id, Date.now(), hash) } : answer;
}

/**
 * A guest of a game without a server, or a player who signed in there, leaves, with their own secret.
 * D1's list comes first, with the latest moment that the deletion can have. Once the player is gone, their secret cannot ask again,
 * so a failure after that line must not leave a player whom a restore could bring back.
 * The first look keeps a secret of a guest who is gone from writing that line. What counts is decided in the object, in one call.
 */
export async function eraseGuest(env: Env, app: App, who: Holder) {
  const object = appObject(env, app);
  const extra = strangersOut(app.room);
  if (!(await object.hasGuest(who, extra))) return { refused: "bad_player_secret" as const };
  const early = Date.now() + AHEAD;
  await recordDeletion(env, app, await object.hashOf(typeof who === "string" ? who : who.id, extra), early);
  const said = await object.eraseGuest(who, app.room);
  if (!("hash" in said)) return said;
  // The clock of a test app can be ahead of ours.
  if (said.at > early) await recordDeletion(env, app, said.hash, said.at);
  if ("refused" in said) return { refused: said.refused };
  const waits = said.in_rooms && !(await object.leftRooms(typeof who === "string" ? who : who.id));
  return { deleted: true as const, ...(said.studio && { studio: true as const }), ...(said.sign_ins && { sign_ins: said.sign_ins }), ...(said.purchase_marks && { purchase_marks: said.purchase_marks }), ...(waits && { matches_pending: true as const }) }; // They can have data in other games of the studio too.
}

/** The same with a fresh proof of a sign-in. The answer never says whether there was a player: the developer's server hears that, as after every deletion. */
export async function eraseByProof(env: Env, app: App, proof: Proof) {
  const object = appObject(env, app);
  const who = await object.whoLeaves(proof, strangersOut(app.room));
  if ("refused" in who) return who;
  const early = Date.now() + AHEAD;
  if (who.hash) await recordDeletion(env, app, who.hash, early);
  const said = await object.leave(proof, app.room);
  if ("refused" in said) return said;
  if (said.hash && (said.hash !== who.hash || said.at > early)) await recordDeletion(env, app, said.hash, said.at);
  return { deleted: true as const };
}

/**
 * Empties one slot of a player's saves. D1's list comes first here too: when the second step fails, the caller sends the same call again, and it still finds the save.
 * A slot without a save writes nothing anywhere.
 */
export async function deleteSave(env: Env, app: App, who: SaveOf, slot: string) {
  const object = appObject(env, app);
  const extra = "holder" in who && strangersOut(app.room);
  const said = await object.saveToDelete(who, slot, extra);
  if ("refused" in said) return said;
  if (!said.line) return { deleted: false };
  await recordDeletion(env, app, said.line.hash, said.line.at);
  return object.deleteSave(who, slot, said.line.at, extra);
}

/** The list in D1. It outlives the app's object, so that not even a restore brings somebody back. A line that says as much already is not written again. */
export const recordDeletion = (env: Env, app: App, hash: string, at: number) =>
  env.DB.prepare("INSERT INTO deleted_player (app, hash, at, received) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET at = excluded.at, received = excluded.received WHERE excluded.at > at")
    .bind(app.id, hash, at, Date.now())
    .run();

/** For a player who stays after all: the line that was just written ends before they were first seen. A line that somebody else wrote since stays. */
export const takeBackDeletion = (env: Env, app: App, hash: string, at: number, to: number) => env.DB.prepare("UPDATE deleted_player SET at = ? WHERE app = ? AND hash = ? AND at = ?").bind(to, app.id, hash, at).run();

/**
 * A player who was deleted signed in again. Their line here must end before that moment too, or a restore would remove them.
 * `at` is just before they came back, so a line that we got later, for a new deletion, stays as it is.
 */
export const cameBack = (env: Env, app: App, hash: string, at: number) =>
  env.DB.prepare("UPDATE deleted_player SET at = ?1 WHERE app = ?2 AND hash = ?3 AND at > ?1 AND received <= ?1").bind(at, app.id, hash).run();

/** Whether a receipt of this app is for this player, and when we were told. */
export async function checkReceipt(env: Env, app: App, receipt: string, id: string) {
  const said = openReceipt(app.id, receipt);
  const fits = said !== null && said.hash === (await appObject(env, app).hashOf(id));
  return { fits, deleted_at: fits ? new Date(said.at).toISOString() : null };
}
