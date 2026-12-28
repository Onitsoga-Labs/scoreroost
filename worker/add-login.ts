import { randomUUID } from "node:crypto";
import { UNUSED_DAYS } from "./app-object/day";
import { barredHash, isBarred, sealed } from "./auth";
import { midnight, takeOne } from "./limit";
import { canMail, isOwner, sendMail } from "./mail";
import type { Reason } from "./reasons";
import { isEnding } from "./settings";

/*
 * Nobody signs up. Whoever runs a studio or the copy types an address, and the login is there: the person signs in and is done.
 * The row has `emailVerified` 0 until the first sign-in proved the address. One that nobody uses goes after UNUSED_DAYS: worker/quiet-logins.ts.
 */

type By = { user: string; email: string };
/* We must not become a way to mail strangers, nor a way to try which addresses have a login. */
const ADDS_A_DAY = 50; // By one person, also of addresses that are known.
const MAILS_A_DAY = 20; // By one person. Past these they tell the person themself.
const MAILS_TO_ONE = 3; // To one address, whoever adds it.
const addedMails = (email: string) => `added ${sealed(email)}`;

/** The login of an address: the one that is there, or a new one that waits for its first sign-in. */
export async function loginFor(env: Env, by: By, email: string): Promise<{ user: string; made: boolean } | Reason> {
  const db = env.DB;
  if (!(await takeOne(`people added by ${by.user}`, ADDS_A_DAY, midnight()))) return "too_many_people";
  const known = () => db.prepare('SELECT id FROM "user" WHERE email = ?').bind(email).first<string>("id");
  const there = await known();
  if (there) return { user: there, made: false };
  if (await isEnding(db)) return "service_ending";
  if (await isBarred(email)) {
    if (!isOwner(by.email, env)) return "barred_address";
    await db.prepare("DELETE FROM barred WHERE hash = ?").bind(barredHash(email)).run(); // Whoever runs the copy barred them, and lets them in again.
  }
  const now = new Date().toISOString();
  // Two people can add one address at the same moment. Then both get the one row.
  await db.prepare(`INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?1, '', ?2, 0, ?3, ?3) ON CONFLICT DO NOTHING`).bind(randomUUID().replaceAll("-", ""), email, now).run();
  return { user: (await known())!, made: true };
}

/** Tells them that they can sign in. False when no mail went out: then whoever added them says it. Without the name of a studio, because a person can type anything there, and we would mail it to a stranger. */
export async function tellAdded(env: Env, by: By, email: string, what: "studio" | "copy"): Promise<boolean> {
  return (
    (await canMail(env)) &&
    (await takeOne(`mails to people added by ${by.user}`, MAILS_A_DAY, midnight())) &&
    (await takeOne(addedMails(email), MAILS_TO_ONE, midnight())) &&
    sendMail(env, {
      to: email,
      rank: "last",
      subject: what === "studio" ? "You were added to a studio on ScoreRoost" : "You can sign in to ScoreRoost",
      text: `${by.email} added you to ${what === "studio" ? "a studio on " : ""}ScoreRoost, which runs leaderboards, rewards and matches for games.\n\nOpen this page and sign in with this email address. There is nothing to register:\n${env.AUTH_ORIGIN}/app\n\nIf you do not know who added you, do nothing. A login that nobody uses is deleted after ${UNUSED_DAYS} days.\n`,
    })
  );
}
