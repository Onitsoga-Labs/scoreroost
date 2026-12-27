import { z } from "zod";
import type { Refusal } from "./app-object/score";
import { type Actor, newId, trail } from "./apps";
import type { OutsideIds, OutsideKeyInfo, OutsideKind } from "./contract";
import { TAKES_NEW } from "./gate";
import { keyBytes } from "./google-token";
import { openOutside, sealOutside } from "./public-keys";
import type { NewOutsideKey } from "./schemas";

/*
 * The keys of a studio at Apple and Google, for push and for purchases, and the pair of keys with which a web game sends push to browsers.
 * A key goes in and is never shown again. No answer, line in the log or error has it.
 */
export type { OutsideIds, OutsideKeyInfo, OutsideKind };
export const MOST_OUTSIDE_KEYS = 10; // Of a studio, for all its apps. A key of one app does not count here.

const EC = { name: "ECDSA", namedCurve: "P-256" };
const RSA = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
/** Whether a text is a private key that we can sign with. It finds a key that was copied in part, too. */
const signs = (key: string, how: typeof EC | typeof RSA) =>
  crypto.subtle.importKey("pkcs8", keyBytes(key), how, false, ["sign"]).then(
    () => true,
    () => false,
  );

/** What we read of the file of a service account. The rest is dropped. */
const account = z.object({
  type: z.literal("service_account"),
  project_id: z.string().regex(/^[a-z0-9][a-z0-9.:-]{3,99}$/),
  client_email: z.string().regex(/^[a-z0-9-]{1,100}@[a-z0-9.-]{1,150}\.gserviceaccount\.com$/),
  private_key: z.string().max(5000),
});
async function accountIn(file: string) {
  try {
    const { data } = account.safeParse(JSON.parse(file));
    return data && (await signs(data.private_key, RSA)) ? data : null;
  } catch {
    return null; // The error can hold a part of the file.
  }
}

/** The two halves of what came in: what is no secret, and the key. Null when it is not a key of this kind. */
async function halvesOf(sent: NewOutsideKey): Promise<{ ids: OutsideIds; secret: string } | null> {
  if (sent.kind === "apns") return (await signs(sent.key, EC)) ? { ids: { key_id: sent.key_id, team: sent.team, bundles: sent.bundles }, secret: sent.key } : null;
  if (sent.kind === "web_push") {
    const pair = (await crypto.subtle.generateKey(EC, true, ["sign", "verify"])) as CryptoKeyPair;
    const [open, secret] = (await Promise.all([crypto.subtle.exportKey("raw", pair.publicKey), crypto.subtle.exportKey("pkcs8", pair.privateKey)])) as [ArrayBuffer, ArrayBuffer];
    return { ids: { public_key: Buffer.from(open).toString("base64url") }, secret: Buffer.from(secret).toString("base64") };
  }
  const file = await accountIn(sent.file);
  if (!file) return null;
  const email = file.client_email;
  return { ids: sent.kind === "fcm" ? { project: file.project_id, email } : { package: sent.package, email }, secret: file.private_key };
}

/** What a line of the change log names. */
const nameOf = (kind: OutsideKind, ids: OutsideIds) => [kind, ids.key_id ?? ids.project ?? ids.package].filter(Boolean).join(" ");

/** Saves a key. Every rule stands in the statement, so two at once cannot both be the last one. */
export async function addOutsideKey(db: D1Database, actor: Actor, sent: NewOutsideKey): Promise<Refusal | { id: string }> {
  const halves = await halvesOf(sent);
  if (!halves) return { refused: "bad_outside_key" };
  const { workspace } = actor;
  const app = "app" in sent ? sent.app : null;
  const id = newId();
  const ofStudio = "EXISTS (SELECT 1 FROM app WHERE id = ?3 AND workspace = ?2 AND status <> 'deleting')";
  const [added] = await db.batch([
    db
      .prepare(
        `INSERT INTO outside_key (id, workspace, app, kind, ids_json, sealed, created) SELECT ?1, w.id, ?3, ?4, ?5, ?6, ?7 FROM workspace w
         WHERE w.id = ?2 AND ${TAKES_NEW} AND iif(?3 IS NULL, (SELECT count(*) FROM outside_key WHERE workspace = ?2 AND app IS NULL) < ?8, ${ofStudio}) ON CONFLICT DO NOTHING`,
      )
      .bind(id, workspace, app, sent.kind, JSON.stringify(halves.ids), sealOutside(workspace, id, sent.kind, halves.secret), Date.now(), MOST_OUTSIDE_KEYS),
    trail(db, actor, `outside_key.add ${nameOf(sent.kind, halves.ids)}`, app),
  ]);
  if (added!.meta.changes) return { id };
  const there = app === null || (await db.prepare("SELECT 1 FROM app WHERE id = ? AND workspace = ? AND status <> 'deleting'").bind(app, workspace).first());
  return { refused: there ? "too_many_outside_keys" : "no_app" };
}

type Row = { id: string; app: string | null; kind: OutsideKind; ids_json: string; wrong: string | null; created: number };
/** All keys of a studio, or those that one of its apps can use. Never the key itself. */
export async function outsideKeys(db: D1Database, workspace: string, app: string | null = null): Promise<OutsideKeyInfo[]> {
  const { results } = await db.prepare("SELECT id, app, kind, ids_json, wrong, created FROM outside_key WHERE workspace = ?1 AND (?2 IS NULL OR app IS NULL OR app = ?2) ORDER BY created, id").bind(workspace, app).all<Row>();
  return results.map(({ ids_json, ...row }) => ({ ...row, ids: JSON.parse(ids_json) as OutsideIds }));
}

/** The keys of one kind that this app can use, with the secret. `state` is the text as it is stored: `was` below takes it. */
export async function useOutsideKeys(db: D1Database, app: string, kind: OutsideKind): Promise<{ id: string; workspace: string; ids: OutsideIds; secret: string; state: string | null; wrong: string | null }[]> {
  const { results } = await db
    .prepare("SELECT k.id, k.workspace, k.ids_json, k.sealed, k.state_json, k.wrong FROM app JOIN outside_key k ON k.workspace = app.workspace WHERE app.id = ?1 AND k.kind = ?2 AND (k.app IS NULL OR k.app = ?1) ORDER BY k.created, k.id")
    .bind(app, kind)
    .all<{ id: string; workspace: string; ids_json: string; sealed: string; state_json: string | null; wrong: string | null }>();
  return results.flatMap(({ id, workspace, ids_json, sealed, state_json, wrong }) => {
    const secret = openOutside(workspace, id, kind, sealed);
    return secret === null ? [] : [{ id, workspace, ids: JSON.parse(ids_json) as OutsideIds, secret, state: state_json, wrong }];
  });
}

/** Notes what became of a key. What is left out stays. With `was` it writes only while that state still stands: false means that somebody else was first, so read it again. */
export async function markOutsideKey(db: D1Database, id: string, change: { wrong?: string | null; state?: object; was?: string | null }): Promise<boolean> {
  const { wrong, state, was } = change;
  const { meta } = await db
    .prepare("UPDATE outside_key SET wrong = iif(?2, ?3, wrong), state_json = ifnull(?4, state_json) WHERE id = ?1 AND (?5 OR state_json IS ?6)")
    .bind(id, wrong === undefined ? 0 : 1, wrong ?? null, state === undefined ? null : JSON.stringify(state), was === undefined ? 1 : 0, was ?? null)
    .run();
  return meta.changes > 0;
}

/** Takes a key away. One that is gone already is fine. */
export async function dropOutsideKey(db: D1Database, actor: Actor, id: string): Promise<void> {
  const row = await db.prepare("SELECT app, kind, ids_json FROM outside_key WHERE id = ? AND workspace = ?").bind(id, actor.workspace).first<Row>();
  if (!row) return;
  await db.batch([
    db.prepare("DELETE FROM outside_key WHERE id = ? AND workspace = ?").bind(id, actor.workspace),
    trail(db, actor, `outside_key.remove ${nameOf(row.kind, JSON.parse(row.ids_json) as OutsideIds)}`, row.app),
  ]);
}
