import type { SteamAccount } from "../steam-deleted";
import { listDeleted, remove, tellDeleted } from "./erase";
import { endAll } from "./made";
import { markDead, ownerOf, rowsOf, signInsOf, whose } from "./sign-ins";
import { dropSteam } from "./steam";
import type { Store } from "./store";

/** Accounts that were deleted at Steam: worker/steam-deleted.ts. No id of the list is written here. */

/** A player who goes with their Steam account: by the hash that the deleted list has, and when they were first seen. */
export type Leaves = { hash: string; created: number };
type Owner = NonNullable<ReturnType<typeof ownerOf>>;

/** Only who has no other way in, and no id of the developer's own. A passkey and a recovery code are ways in. One whom the developer only keeps stays. */
const goes = (store: Store, player: Owner) =>
  player.device > 0 && player.restricted === null && signInsOf(store, player).length < 2 && !store.all("SELECT 1 FROM passkey WHERE player = ?1 UNION ALL SELECT 1 FROM move_code WHERE player = ?1 AND kind = 'recovery' LIMIT 1", player.number).length;
const leaves = (store: Store, { id, created }: Owner): Leaves => ({ hash: store.hash(id), created });

/** Those of these accounts that the app has anything of, with the player who goes along. It writes nothing. Most of a list is of people who never came here. */
export function knownAccounts(store: Store, accounts: SteamAccount[]): (SteamAccount & { leaves?: Leaves })[] {
  return store
    .all<SteamAccount>(
      `SELECT id, steam FROM (SELECT value ->> 'id' AS id, value ->> 'steam' AS steam FROM json_each(?)) AS one
       WHERE EXISTS (SELECT 1 FROM joined_sign_in WHERE joined_sign_in.id = one.id) OR EXISTS (SELECT 1 FROM player WHERE external_id = one.id)
         OR EXISTS (SELECT 1 FROM steam_player WHERE steam_player.steam = one.steam) OR EXISTS (SELECT 1 FROM steam_gone WHERE steam_gone.steam = one.steam)`,
      JSON.stringify(accounts),
    )
    .map((one) => {
      const player = whose(store, one.id);
      return { ...one, ...(player && goes(store, player) && { leaves: leaves(store, player) }) };
    });
}

/**
 * Deletes the players whose one way in was such an account. Of every other player only the Steam sign-in and the SteamID go, but a last sign-in stays as a mark that opens nothing, and nobody is signed out who has another way in.
 * We do not ask Steam to take their scores off: that would keep the SteamID here for longer, for an account that is no more. Looked at again here, because a player can join another sign-in after `knownAccounts`.
 */
export function forgetAccounts(store: Store, accounts: SteamAccount[], at: number, now: number): { gone: Leaves[]; stay: Leaves[] } {
  const [gone, stay]: Leaves[][] = [[], []];
  store.change(now, () =>
    store.taking(() => {
      for (const { id, steam } of accounts) {
        // Before `remove`, which would have the scores wait to come off.
        dropSteam(store, steam);
        const player = whose(store, id);
        if (!player) continue;
        const signIns = rowsOf(store, player.number).map((one) => one.id);
        if (goes(store, player)) {
          gone!.push(leaves(store, player));
          listDeleted(store, store.hash(player.id), at, now);
          const [row] = store.all<{ studio: number }>("SELECT studio FROM player WHERE number = ?", player.number);
          remove(store, [player]);
          tellDeleted(store, player.id, "steam", row!.studio === 1, now, signIns);
          continue;
        }
        stay!.push(leaves(store, player));
        const [only, more] = signInsOf(store, player);
        // Without a row `whose` would open them again to the sign-in that their id came from, which may have been taken away. Steam gives no ticket for a deleted account. The next sign-in takes the place of the mark.
        if (player.device && only && !more) {
          markDead(store, player.number, only);
          continue;
        }
        store.all("DELETE FROM joined_sign_in WHERE id = ?", id);
        // Without a sign-in only this mark tells a restore that one was taken away: worker/restore-rules.ts.
        if (signIns.length === 1) endAll(store, player.number);
      }
    }),
  );
  return { gone: gone!, stay: stay! };
}
