import { byCloudflare } from "./cloudflare-login";
import { CODE_LASTS, mayJoin, placeHash, sealed } from "./auth";
import { isThrowaway } from "./inbox";
import { alone, trail } from "./apps";
import { ownedBy } from "./gate";
import { lettersOf } from "./letters";
import { midnight, takeOne } from "./limit";
import { isOwner, mailPlace, notify, sendMail } from "./mail";
import type { Reason } from "./reasons";
import { report } from "./report";

/*
 * Another email address for an account. A code goes to the new address, and the old one hears of the change.
 * Nobody learns here whether an address has an account: the answer is the same, the look at the address comes after it, and that inbox hears it instead.
 */

/** The counts of a day that go by the inbox: apps.ts and studios.ts. */
const MADE_TODAY = ["apps:", "test-apps:", "studios:"];
const ASKS_A_DAY = 5; // For one person.
const CODES_A_DAY = 5; // To one address, from everybody together.
/** The count of an address, which goes with its account: worker/deletion.ts. */
export const codesToNew = (email: string) => `codes to a new address:${sealed(email)}`;

/** ?1 is the person. Somebody whom we stopped, or whose studio we stopped, must not leave under an address that nobody barred. */
const STOPPED = `(EXISTS (SELECT 1 FROM frozen_person WHERE user = ?1) OR EXISTS (SELECT 1 FROM workspace WHERE frozen IS NOT NULL AND id IN (${ownedBy("?1")})))`;

/** Not in a copy with Cloudflare's login, which decides about the address. Nor for the owner of the copy: their address is a setting of the copy, and it opens the desk. */
export const mayChangeEmail = async (env: Env, user: string, email: string) => !byCloudflare(env) && !isOwner(email) && !(await env.DB.prepare(`SELECT 1 WHERE ${STOPPED}`).bind(user).first());

// The person's id is in the name, so an open code goes with the account: worker/deletion.ts. The address is in it only under a keyed hash.
const codeOf = (user: string) => `new email:${user}`;
const valueOf = (user: string, email: string, code: string) => sealed(`new email ${user} ${email} ${code}`);

/** Takes one of the person's tries of the day. `work` runs after the answer, so that nothing in the answer depends on the address. */
export async function askNewEmail(env: Env, user: string, email: string): Promise<Reason | { work: () => Promise<void> }> {
  if (!(await takeOne(`new emails of ${user}`, ASKS_A_DAY, midnight()))) return "too_many_email_changes";
  const work = async () => {
    try {
      if (isThrowaway(email) || !(await mayJoin(email)) || !(await takeOne(codesToNew(email), CODES_A_DAY, midnight()))) return;
      if (await env.DB.prepare('SELECT 1 FROM "user" WHERE email = ?').bind(email).first()) {
        await sendMail(env, { to: email, rank: "last", subject: "This address already has a ScoreRoost account", text: "Somebody who is signed in to ScoreRoost asked to use this address for their account. It already has an account of its own, so nothing changed.\n\nIf this was you, sign in the way you always do with this address. If not, there is nothing to do.\n" });
        return;
      }
      // `last`, because it goes to an address that nobody has proved. Before the row: without a mail the code from before still works.
      if (!(await mailPlace(env, email, "last"))) return;
      const code = lettersOf(8); // As long as a sign-in code, so tries need no count: worker/auth.ts.
      const now = new Date();
      // A new code takes the place of the one before.
      await env.DB.prepare("INSERT OR REPLACE INTO verification (id, identifier, value, expiresAt, createdAt, updatedAt) VALUES (?1, ?1, ?2, ?3, ?4, ?4)")
        .bind(codeOf(user), valueOf(user, email, code), new Date(+now + CODE_LASTS).toISOString(), now.toISOString())
        .run();
      await sendMail(env, { to: email, placed: true, subject: "Your code for a new address at ScoreRoost", text: `${code}\n\nThis is your code to use this address for your ScoreRoost account. It works once, for 10 minutes. Type it on the page where you asked for it.\n\nIf you did not ask for it, there is nothing to do.\n` });
    } catch (error) {
      report({ event: "code_not_sent", name: (error as Error).name });
    }
  };
  return { work };
}

/** Changes the address when the code is right. One batch checks and changes, so a code counts once, and two people cannot get one address. `session` is the one that stays. */
export async function useNewEmail(env: Env, { user, email: old, session }: { user: string; email: string; session: string }, email: string, code: string): Promise<Reason | null> {
  const db = env.DB;
  // One answer for a wrong code, an old one, and an address that was taken or barred since.
  if (!(await mayJoin(email))) return "wrong_code";
  const [id, value, now] = [codeOf(user), valueOf(user, email, code), new Date().toISOString()];
  const [changed] = await db.batch([
    db
      .prepare(
        `UPDATE "user" SET email = ?2, emailVerified = 1, updatedAt = ?3 WHERE id = ?1 AND NOT ${STOPPED}
           AND EXISTS (SELECT 1 FROM verification WHERE id = ?4 AND value = ?5 AND expiresAt > ?3) AND NOT EXISTS (SELECT 1 FROM "user" WHERE email = ?2)`,
      )
      .bind(user, email, now, id, value),
    trail(db, alone(user), "session.new_email"),
    // Whoever was signed in with the old address has to prove the new one.
    db.prepare("DELETE FROM session WHERE userId = ? AND id <> ? AND changes() > 0").bind(user, session),
    db.prepare("DELETE FROM verification WHERE id = ? AND value = ?").bind(id, value),
  ]);
  if (!changed!.meta.changes) return "wrong_code";
  // What the old inbox made today counts for the new one, or each change would give a fresh day.
  await db
    .prepare(
      `INSERT INTO verification (id, identifier, value, expiresAt, createdAt, updatedAt)
       SELECT kind.value || ?2, kind.value || ?2, v.value, v.expiresAt, ?3, ?3 FROM json_each(?4) kind JOIN verification v ON v.id = kind.value || ?1 WHERE v.expiresAt > ?3
       ON CONFLICT (id) DO UPDATE SET value = iif(expiresAt > ?3, max(value + 0, excluded.value + 0), excluded.value), expiresAt = excluded.expiresAt, updatedAt = ?3`,
    )
    .bind(placeHash(old), placeHash(email), now, JSON.stringify(MADE_TODAY))
    .run();
  await notify(env, { email: old }, "new_email");
  return null;
}
