import { createHash } from "node:crypto";
import type { ModuleCan, ModuleLine } from "../contract";
import { MINUTE } from "./day";
import { type Store, iso } from "./store";

/**
 * The module that judges the matches of this app in place of the developer's server: worker/rules-module.ts runs it. One row, the newest. A match that began has a copy of its own, so a new one or none changes nothing for it.
 * Only a room and that file read the code. The developer reads which one it is, and what last went wrong with it.
 */

/** Which version of a module it is. Always worked out here, and never taken from a call or a copy. */
export const hashOfCode = (code: string) => createHash("sha256").update(code).digest("hex");
/** Which one judges now, or runs a module room, or undefined. One that can only do the other thing does not count. */
export const moduleHash = (store: Store, does: "judge" | "room" = "judge") => store.all<{ hash: string }>("SELECT hash FROM module WHERE can_json ->> ? = 1", does)[0]?.hash;
/** Its code. With `hash` only that version. */
export const moduleNow = (store: Store, hash?: string) => store.all<{ hash: string; code: string }>("SELECT hash, code FROM module WHERE ifnull(?1, hash) = hash", hash ?? null)[0];
export function moduleOf(store: Store): ModuleLine | null {
  const [row] = store.all<{ hash: string; at: number; can_json: string; fault_json: string | null; bytes: number }>("SELECT hash, at, can_json, fault_json, octet_length(code) AS bytes FROM module");
  return row ? { hash: row.hash, bytes: row.bytes, uploaded_at: iso(row.at), can: JSON.parse(row.can_json) as ModuleCan, fault: row.fault_json ? (JSON.parse(row.fault_json) as ModuleLine["fault"]) : null } : null;
}

const hashNow = (store: Store) => store.all<{ hash: string }>("SELECT hash FROM module")[0]?.hash;
/** The time is ours, also in a test app with a clock of its own. */
export const saveModule = (store: Store, code: string, can: ModuleCan) =>
  store.change(store.now(), () => {
    const hash = hashOfCode(code);
    if (hashNow(store) === hash) {
      store.all("UPDATE module SET can_json = ?1 WHERE can_json <> ?1", JSON.stringify(can));
      return { result: "same" as const, module: moduleOf(store)! };
    }
    store.all("INSERT OR REPLACE INTO module (one, hash, at, can_json, code) VALUES (1, ?, ?, ?, ?)", hash, Date.now(), JSON.stringify(can), code);
    return { result: "saved" as const, module: moduleOf(store)! };
  });
export const dropModule = (store: Store) => ({ removed: !!hashNow(store) && store.change(store.now(), () => store.all("DELETE FROM module RETURNING 1").length > 0) });

/** Once a minute, because each write takes the whole row, and only while this version is the one of now. */
export function moduleFailed(store: Store, hash: string, because: string) {
  const now = moduleOf(store);
  if (now?.hash !== hash || (now.fault && Date.now() < Date.parse(now.fault.at) + MINUTE)) return;
  store.change(store.now(), () => store.all("UPDATE module SET fault_json = ?", JSON.stringify({ at: iso(Date.now()), because } satisfies ModuleLine["fault"])));
}

/** For a copy of the app. A restore empties the app first, so without it no match would have a judge any more. */
export const moduleLines = (store: Store) => store.all<{ code: string; at: number; can_json: string }>("SELECT code, at, can_json FROM module").map(({ can_json, ...one }) => ({ rules_module: { ...one, can: JSON.parse(can_json) as ModuleCan } }));
export const restoreModule = (store: Store, { code, at, can }: { code: string; at: number; can: ModuleCan }) => void store.all("INSERT INTO module (one, hash, at, can_json, code) VALUES (1, ?, ?, ?, ?) ON CONFLICT DO NOTHING", hashOfCode(code), at, JSON.stringify(can), code);
