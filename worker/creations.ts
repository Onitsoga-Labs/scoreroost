import { appObject } from "./app-object";
import type { Who } from "./app-object/creations";
import type { App } from "./apps";
import { strangersOut } from "./guard";
import { recordDeletion } from "./players";

/**
 * Deletes one of a player's creations. D1's list comes first, as for a game save: when the second step fails, the caller sends the same call again, and it still finds the creation.
 * One that is not theirs, or not there, writes nothing anywhere.
 */
export async function deleteCreation(env: Env, app: App, who: Who, code: string) {
  const object = appObject(env, app);
  const extra = "holder" in who && strangersOut(app.room); // Counted already: `guestOf`.
  const said = await object.creationToDelete(who, code, extra);
  if ("refused" in said) return said;
  if (!said.line) return { deleted: false };
  await recordDeletion(env, app, said.line.hash, said.line.at);
  return object.removeCreation(who, code, extra);
}
