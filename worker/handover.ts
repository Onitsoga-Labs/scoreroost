import { Hono } from "hono";
import { z } from "zod";
import { freshSignIn, signedInNow } from "./account";
import type { Pages } from "./api";
import { DAY } from "./app-object/store";
import { trail } from "./apps";
import type { StudioGoes } from "./contract";
import { stopOldCopyKeys } from "./copies";
import { endStudio } from "./deletion";
import { CAN_OWN } from "./gate";
import { takeOne } from "./limit";
import { notify } from "./mail";
import { countJob } from "./meter";
import { offerOf } from "./member";
import { body, can } from "./pages";
import { inStudio } from "./people";
import { DESK_OFFER_DAYS, DESK_WAIT_DAYS, OFFER_DAYS } from "./plans";
import type { Reason } from "./reasons";
import { takeOff } from "./schemas";
import { steamWaits } from "./sign-in-ids";
import { refuse, small } from "./wire";

/** A studio that gets another owner, or that its owner deletes, under /api/studios/:workspace. */
export const handover = new Hono<Pages>();
handover.use(inStudio);

/* Which studios can change hands, for a query with `workspace w`: every one that we did not stop and that is not on its way out. */
const MOVES = "(w.frozen IS NULL AND w.state IN ('active', 'closing'))";

const OFFER_MAILS_A_DAY = 2; // From one owner to one admin. Somebody can make and stop offers in a loop.

/** Makes the studio ?1 open for its new owner. The desk said yes to codes for players to the old owner, and not to this one. It runs right after the statement that made them the owner. */
const SETTLE = "UPDATE workspace SET state = 'active', state_until = NULL, warned = NULL, player_mail = 0 WHERE id = ?1 AND changes() > 0";

/** The studio ?1, its owner `o`, who is the maker ?3 unless that is NULL, and an admin `r`, ?2, who may get it. */
const FITTING = `FROM workspace w JOIN member o ON o.workspace = w.id AND o.role = 'owner' AND o.user = ifnull(?3, o.user) JOIN member r ON r.workspace = w.id AND r.user = ?2 AND r.role = 'admin'
       WHERE w.id = ?1 AND ${MOVES} AND NOT EXISTS (SELECT 1 FROM frozen_person WHERE user = ?2)`;

/** Makes the one open offer of a studio. An old one that is over gives way. `maker` is NULL for our desk. */
const offer = (db: D1Database, workspace: string, receiver: string, maker: string | null, now: number, until: number) =>
  db
    .prepare(
      `INSERT INTO handover (workspace, receiver, maker, created, expires) SELECT w.id, r.user, ?3, ?4, ?5 ${FITTING}
       ON CONFLICT (workspace) DO UPDATE SET receiver = excluded.receiver, maker = excluded.maker, created = excluded.created, expires = excluded.expires WHERE handover.expires <= excluded.created`,
    )
    .bind(workspace, receiver, maker, now, until);

/** Why no offer was made. Read after the try, so it says how things are now. */
async function whyNoOffer(db: D1Database, workspace: string): Promise<Reason> {
  const now = await db
    .prepare(`SELECT w.frozen, ${MOVES} AS moves, EXISTS (SELECT 1 FROM handover WHERE workspace = w.id AND expires > ?2) AS open FROM workspace w WHERE id = ?1`)
    .bind(workspace, Date.now())
    .first<{ frozen: number | null; moves: number; open: number }>();
  return !now ? "no_workspace" : now.frozen !== null ? "studio_frozen" : !now.moves ? "studio_gone" : now.open ? "offer_open" : "no_receiver";
}

handover.post("/handover", can("own"), small, freshSignIn, async (c) => {
  const asked = await body(c, z.strictObject({ receiver: z.string().max(64), name: z.string().max(100) }));
  if ("no" in asked) return asked.no;
  const { actor, place } = c.var;
  if (asked.ok.name !== place.name) return refuse(c, "confirm_mismatch");
  const db = c.env.DB;
  const { receiver } = asked.ok;
  const from = Date.now();
  const until = from + OFFER_DAYS * DAY;
  const [made] = await db.batch([offer(db, place.id, receiver, actor.user, from, until), trail(db, actor, `member.offer ${receiver}`)]);
  if (!made!.meta.changes) return refuse(c, await whyNoOffer(db, place.id));
  // With a count of its own: these mails must not use up those about the safety of the receiver's account.
  const tell = async () => {
    if (!(await takeOne(`offers of ${actor.user} to ${receiver}`, OFFER_MAILS_A_DAY, from + DAY))) return;
    const email = await db.prepare('SELECT email FROM "user" WHERE id = ?').bind(receiver).first<string>("email");
    if (email) await notify(c.env, { email }, "offer", { studio: place.name, until });
  };
  c.executionCtx.waitUntil(tell());
  return c.json({ from, until });
});

/**
 * For the page of our desk: offers a studio to one of its admins, because the owner does not answer. Null when it is made, or why not.
 * The owner has 14 days to stop it, so their mail goes out first: a run that is cut off leaves a mail without an offer, and never an offer that the owner knows nothing of.
 * It writes its own line for the audit.
 */
export async function offerFromDesk(env: Env, workspace: string, receiver: string): Promise<Reason | null> {
  const db = env.DB;
  const now = Date.now();
  const [from, until] = [now + DESK_WAIT_DAYS * DAY, now + DESK_OFFER_DAYS * DAY];
  const fits = await db
    .prepare(`SELECT w.name AS studio, (SELECT email FROM "user" WHERE id = o.user) AS owner, (SELECT email FROM "user" WHERE id = r.user) AS admin ${FITTING} AND NOT EXISTS (SELECT 1 FROM handover WHERE workspace = w.id AND expires > ?4)`)
    .bind(workspace, receiver, null, now)
    .first<{ studio: string; owner: string; admin: string }>();
  if (!fits) return whyNoOffer(db, workspace);
  const { studio } = fits;
  if (!(await notify(env, { email: fits.owner }, "offer_owner", { studio, from }))) return "owner_not_told";
  const [made] = await db.batch([
    offer(db, workspace, receiver, null, now, until),
    db.prepare("INSERT INTO ops_audit (what, target, detail, time) SELECT 'workspace.offer', ?, 'offer none to ' || ?, ? WHERE changes() > 0").bind(workspace, receiver, now),
  ]);
  if (!made!.meta.changes) return whyNoOffer(db, workspace);
  await notify(env, { email: fits.admin }, "offer_desk", { studio, from, until });
  return null;
}

/** For the page of our desk: takes back the offer that the desk made. False when there is none. */
export async function takeOfferBack(db: D1Database, workspace: string): Promise<boolean> {
  const now = Date.now();
  const open = "FROM handover WHERE workspace = ?1 AND maker IS NULL AND expires > ?2";
  const [, gone] = await db.batch([
    db.prepare(`INSERT INTO ops_audit (what, target, detail, time) SELECT 'workspace.offer', workspace, 'offer ' || receiver || ' to none', ?2 ${open}`).bind(workspace, now),
    db.prepare(`DELETE ${open}`).bind(workspace, now),
  ]);
  return gone!.meta.changes > 0;
}

/**
 * For the page of our desk: gives a studio without an owner to a person, who can be in it or not. Null when it is done, or why not.
 * The rules are those of a handover. It writes its own line for the audit.
 */
export async function ownerFromDesk(env: Env, workspace: string, person: { user: string; email: string }): Promise<Reason | null> {
  const db = env.DB;
  const { user, email } = person;
  const now = Date.now();
  const [made] = await db.batch([
    db
      .prepare(
        `INSERT INTO member (workspace, user, role, created) SELECT w.id, ?1, 'owner', ?3 FROM workspace w
           WHERE w.id = ?2 AND ${MOVES} AND NOT EXISTS (SELECT 1 FROM member WHERE workspace = ?2 AND role = 'owner') AND ${CAN_OWN}
         ON CONFLICT (workspace, user) DO UPDATE SET role = 'owner'`,
      )
      .bind(user, workspace, now),
    db.prepare(SETTLE).bind(workspace),
    db.prepare("INSERT INTO ops_audit (what, target, detail, time) SELECT 'workspace.owner', ?, 'owner none to ' || ?, ? WHERE changes() > 0").bind(workspace, user, now),
  ]);
  if (made!.meta.changes) {
    const studio = await db.prepare("SELECT name FROM workspace WHERE id = ?").bind(workspace).first<string>("name");
    await notify(env, { email }, "made_owner", { studio: studio ?? "" });
    return null;
  }
  const is = await db.prepare("SELECT frozen, EXISTS (SELECT 1 FROM member WHERE workspace = w.id AND role = 'owner') AS owned FROM workspace w WHERE id = ?").bind(workspace).first<{ frozen: number | null; owned: number }>();
  if (is?.frozen != null) return "studio_frozen";
  if (is?.owned) return "has_owner";
  return (await whyNotMine(db, workspace)) ?? "cannot_own";
}

/** The owner takes it back, also one of our desk, or the receiver says no. Everybody else hears that there is none. */
handover.delete("/handover", can("read"), async (c) => {
  const db = c.env.DB;
  const { user, workspace } = c.var.actor;
  const [stopped] = await db.batch([
    db
      .prepare("DELETE FROM handover WHERE workspace = ?1 AND expires > ?3 AND (receiver = ?2 OR EXISTS (SELECT 1 FROM member WHERE workspace = ?1 AND user = ?2 AND role = 'owner'))")
      .bind(workspace, user, Date.now()),
    trail(db, c.var.actor, "handover.stop"),
  ]);
  return stopped!.meta.changes ? c.json({ stopped: true }) : refuse(c, "no_offer");
});

/** Why this person did not become the owner, when the studio is the reason. Read after the try, so it says how things are now. */
async function whyNotMine(db: D1Database, workspace: string): Promise<Reason | null> {
  const moves = await db.prepare(`SELECT ${MOVES} AS moves FROM workspace w WHERE id = ?`).bind(workspace).first<number>("moves");
  return moves === null ? "no_workspace" : moves ? null : "studio_gone";
}

handover.post("/handover/accept", can("clear"), freshSignIn, async (c) => {
  const db = c.env.DB;
  const { actor, place } = c.var;
  const seen = offerOf(place);
  const owner = await db.prepare("SELECT user FROM member WHERE workspace = ? AND role = 'owner'").bind(place.id).first<string>("user");
  if (!seen || !owner || owner === actor.user) return refuse(c, "no_offer");
  const now = Date.now();
  if (seen.from > now) return refuse(c, "offer_early");
  // ?1 the receiver, ?2 the studio, ?3 the owner, ?4 now, ?5 the newest moment of an offer of our desk that waited long enough.
  const FITS = `EXISTS (SELECT 1 FROM handover h JOIN workspace w ON w.id = h.workspace AND ${MOVES} JOIN member r ON r.workspace = w.id AND r.user = h.receiver AND r.role = 'admin'
    WHERE h.workspace = ?2 AND h.receiver = ?1 AND h.expires > ?4 AND (h.maker = ?3 OR (h.maker IS NULL AND h.created <= ?5)) AND ${CAN_OWN})`;
  const all = [actor.user, place.id, owner, now, now - DESK_WAIT_DAYS * DAY];
  const [, promoted] = await db.batch([
    // The old owner first: the index member_owner has room for one.
    db.prepare(`UPDATE member SET role = 'admin' WHERE workspace = ?2 AND user = ?3 AND role = 'owner' AND ${FITS}`).bind(...all),
    db.prepare(`UPDATE member SET role = 'owner' WHERE workspace = ?2 AND user = ?1 AND changes() > 0 AND ${FITS}`).bind(...all),
    db.prepare(SETTLE).bind(place.id),
    trail(db, actor, `member.owner ${actor.user}`),
    trail(db, actor, `member.admin ${owner}`),
    db.prepare("DELETE FROM handover WHERE workspace = ? AND changes() > 0").bind(place.id),
    ...stopOldCopyKeys(db, actor),
    // `state` cannot be NULL. So if the old owner stepped down and nobody took their place, this fails, and the whole batch with it.
    db
      .prepare("UPDATE workspace AS w SET state = NULL WHERE id = ?1 AND NOT EXISTS (SELECT 1 FROM member WHERE workspace = w.id AND role = 'owner') AND EXISTS (SELECT 1 FROM member WHERE workspace = w.id AND user = ?2)")
      .bind(place.id, owner),
  ]);
  if (!promoted!.meta.changes) return refuse(c, (await whyNotMine(db, place.id)) ?? "no_offer");
  c.executionCtx.waitUntil(notify(c.env, owner, "handed_over", { studio: place.name }));
  return c.json({ accepted: true });
});

/** A studio without an owner. Of two admins at once, the index member_owner lets one in, and the other one finds an owner. */
handover.post("/take", can("clear"), freshSignIn, async (c) => {
  const db = c.env.DB;
  const { actor, place } = c.var;
  const [taken] = await db.batch([
    db
      .prepare(
        `UPDATE member SET role = 'owner' WHERE workspace = ?2 AND user = ?1 AND role = 'admin' AND NOT EXISTS (SELECT 1 FROM member WHERE workspace = ?2 AND role = 'owner')
           AND EXISTS (SELECT 1 FROM workspace w WHERE w.id = ?2 AND ${MOVES}) AND ${CAN_OWN}`,
      )
      .bind(actor.user, place.id),
    db.prepare(SETTLE).bind(place.id),
    trail(db, actor, `member.owner ${actor.user}`),
  ]);
  if (taken!.meta.changes) return c.json({ taken: true });
  if (await db.prepare("SELECT 1 FROM member WHERE workspace = ? AND role = 'owner'").bind(place.id).first()) return refuse(c, "has_owner");
  return refuse(c, (await whyNotMine(db, place.id)) ?? "not_allowed");
});

handover.get("/", can("own"), async (c) => {
  const { place } = c.var;
  // D1 has no number of all players. The best month of each app is the most that it can say, and it wakes no app.
  const counts = await c.env.DB.prepare(
    `SELECT (SELECT count(*) FROM member WHERE workspace = ?1) AS people, (SELECT ifnull(sum(most), 0) FROM (SELECT max(n) AS most FROM (
       SELECT app, sum(month_players) AS n FROM usage_day WHERE app IN (SELECT id FROM app WHERE workspace = ?1 AND test_of IS NULL) GROUP BY app, substr(day, 1, 7)) GROUP BY app)) AS players`,
  )
    .bind(place.id)
    .first<{ people: number; players: number }>();
  return c.json({ apps: place.apps, ...counts!, fresh: signedInNow(c) } satisfies StudioGoes);
});

handover.delete("/", can("own"), small, freshSignIn, async (c) => {
  const asked = await body(c, takeOff.extend({ name: z.string().max(100) }));
  if ("no" in asked) return asked.no;
  const { actor, place } = c.var;
  if (asked.ok.name !== place.name) return refuse(c, "confirm_mismatch");
  if (asked.ok.take_off && (await steamWaits(c.env, place.id))) return refuse(c, "closed_for_now"); // Players of an app are not back yet, so nobody could ask Steam.
  return (await countJob(c.env, (env) => endStudio(env, place.id, actor.user, false, asked.ok.take_off))) ? c.json({ deleted: true }) : refuse(c, "not_allowed");
});
