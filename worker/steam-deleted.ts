import { appObject } from "./app-object";
import { MINUTE } from "./app-object/day";
import { AHEAD } from "./app-object/score";
import { APP, type App } from "./apps";
import { halfRestored } from "./backup";
import { recordDeletion, takeBackDeletion } from "./players";
import { openSteamKey, signedInId } from "./public-keys";
import { deletedAccounts } from "./steam";

/**
 * Accounts that were deleted at Steam: once a day we ask with each publisher key, and delete what we hold because of them.
 * The list is about every game that the key covers. Nothing of it is stored but the place where the next call starts, and nothing of it is in a log or in the line of the job.
 */

/** `id`: what a Steam sign-in of this person has in every live app of the studio. `steam`: the SteamID, which only the sync stores. */
export type SteamAccount = { id: string; steam: string };

const PAGES = 10; // For one Steam app in one run. The next day goes on.
const LONGEST = 5 * MINUTE; // For all studios together. By chance another one is first tomorrow.
const AT_ONCE = 5000; // Accounts in one question to an app.
const FEW = 25; // Players in one change, as many as the clean-up takes.

type Row = { workspace: string; steam_app: number; sealed: string; deleted_from: string };

/** The live apps of a studio, or null while the players of one are not all there. Its place then waits, because Steam lists an account once. A closed app is no reason to keep anybody. */
async function appsOf(env: Env, workspace: string): Promise<App[] | null> {
  const { results } = await env.DB.prepare(`SELECT ${APP} FROM app WHERE workspace = ? AND test_of IS NULL AND status <> 'deleting'`).bind(workspace).all<App>();
  for (const app of results) if (app.status === "restoring" || (app.status !== "live" && (await halfRestored(env, app)))) return null;
  return results;
}

/** How many players went. The list in D1 comes first, as when a player leaves by themself: once they are gone, the next try does not find them. */
async function forgetIn(env: Env, app: App, accounts: SteamAccount[]) {
  const object = appObject(env, app);
  const known = await object.knownSteamAccounts(accounts);
  let n = 0;
  for (let i = 0; i < known.length; i += FEW) {
    const some = known.slice(i, i + FEW);
    const at = Date.now() + AHEAD;
    const listed = new Set<string>();
    for (const { leaves } of some) {
      if (!leaves) continue;
      await recordDeletion(env, app, leaves.hash, at);
      listed.add(leaves.hash);
    }
    const { gone, stay } = await object.forgetSteamAccounts(some.map(({ id, steam }) => ({ id, steam })), at);
    for (const { hash } of gone) if (!listed.has(hash)) await recordDeletion(env, app, hash, at);
    // They joined another sign-in between the two calls. With this line a restore would delete them.
    for (const { hash, created } of stay) if (listed.has(hash)) await takeBackDeletion(env, app, hash, at, created - 1);
    n += gone.length;
  }
  return n;
}

/** The daily job. It says how much it did in numbers only. */
export async function forgetDeletedAccounts(env: Env): Promise<string> {
  const db = env.DB;
  const { results: rows } = await db.prepare("SELECT workspace, steam_app, sealed, deleted_from FROM steam_app WHERE closing IS NULL AND workspace IN (SELECT id FROM workspace WHERE state <> 'deleting') ORDER BY random()").all<Row>();
  const from = Date.now();
  const failed: unknown[] = [];
  let [pages, gone, skipped] = [0, 0, 0];
  for (const { workspace, steam_app, sealed, deleted_from } of rows) {
    const key = openSteamKey(workspace, steam_app, sealed);
    let place = deleted_from;
    try {
      for (let page = 0; page < PAGES; page++) {
        if (Date.now() > from + LONGEST) break;
        const apps = await appsOf(env, workspace);
        const said = key !== null && apps && (await deletedAccounts(steam_app, key, place));
        // The key is refused, Steam does not answer or says something that we do not know, or an app is being restored. The place stays.
        if (!said) {
          skipped++;
          break;
        }
        const accounts = [...new Set(said.accounts)].map((steam) => ({ id: signedInId(workspace, "live", "steam", steam), steam }));
        for (const app of apps) for (let i = 0; i < accounts.length; i += AT_ONCE) gone += await forgetIn(env, app, accounts.slice(i, i + AT_ONCE));
        pages++;
        if (said.next === place) break; // The end of the list.
        // A restore that began meanwhile can bring back what just went.
        if (accounts.length && !(await appsOf(env, workspace))) break;
        const { meta } = await db.prepare("UPDATE steam_app SET deleted_from = ? WHERE workspace = ? AND steam_app = ? AND deleted_from = ?").bind(said.next, workspace, steam_app, place).run();
        if (!meta.changes) break; // The key is gone, or another run is at work.
        place = said.next;
      }
    } catch (error) {
      failed.push(error); // One studio does not keep the others waiting. Its page comes again tomorrow.
    }
  }
  if (failed.length) throw failed[0];
  return `${pages} pages, ${gone} players deleted, ${skipped} skipped`;
}
