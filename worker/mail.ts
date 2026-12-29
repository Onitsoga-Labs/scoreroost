import { env as ours } from "cloudflare:workers";
import { type Rank, takeMail } from "./guard";
import { takeOne } from "./limit";
import { alertTo, noteAlertTo, noteSend, sendersOf, usualSender } from "./mail-state";
import { report } from "./report";
import { runBy } from "./settings";

/** The one person who may open the desk. They always get in, also when nobody added them. */
export const isOwner = (email: string, { OPS_ROOT_EMAIL }: Pick<Env, "OPS_ROOT_EMAIL"> = ours) => !!OPS_ROOT_EMAIL && email.toLowerCase() === OPS_ROOT_EMAIL.trim().toLowerCase();

/** Whether we can send an email at all. Without a sender address everything that needs an email stays off, and that includes sign-in. It throws when D1 does not answer, so that nothing takes that for "no sender". */
export const canMail = async (env: Env) => !!(await sendersOf(env)).from;

/** Who runs this copy, at the foot of each mail. A mail goes out without it when D1 does not answer. */
async function foot(db: D1Database) {
  const by = await runBy(db).catch(() => undefined);
  return by ? `\n--\n${by.name} runs this ScoreRoost.${by.contact && `\nContact: ${by.contact}`}${by.notice && `\nPrivacy notice: ${by.notice}`}\n` : "";
}

/**
 * Takes the place of one mail to this address, or says that the limit leaves none.
 * A mail to the owner of the copy always goes, also when D1 is down. It is not in the count, or a stranger who asks for the owner's codes would use up the mails of everybody else. What causes such a mail has a count of its own.
 */
export const mailPlace = async (env: Env, to: string, rank: Rank) => isOwner(to, env) || takeMail(env.DB, rank);

/** Sends one plain email. False when it did not go out, also when the limit for mail leaves none for this `rank`. The caller decides what that means. `from`: a mail to a player, which names its game and not who runs the copy. `placed`: the caller has asked for the place, or has a count that stands for it. */
export async function sendMail(env: Env, { to, subject, text, rank = "usual", placed = false, from }: { to: string; subject: string; text: string; rank?: Rank; placed?: boolean; from?: { email: string; name: string } }): Promise<boolean> {
  const usual = await usualSender(env);
  if (!from && !usual) return false;
  if (!placed && !(await mailPlace(env, to, rank).catch(() => false))) return false;
  return (await deliver(env, { to, subject, text, from }, undefined, usual)) === null;
}

/** Gives one mail to Cloudflare, without any count. Null when it was taken, else the code of the failure. What it learns about email in this copy goes to worker/mail-state.ts. `what`: an alert, to where the alerts go, or a test mail, whose failure is an answer on the page and no error of its own. */
export async function deliver(env: Env, { to, subject, text, from }: { to: string; subject: string; text: string; from?: { email: string; name: string } }, what?: "alert" | "test", usual?: string): Promise<string | null> {
  let failed: string | null = null;
  usual ??= await usualSender(env);
  try {
    await env.EMAIL.send({ from: from ?? { email: usual, name: "ScoreRoost" }, to, subject, text: from ? text : `${text}${await foot(env.DB)}` });
  } catch (error) {
    // The message can quote the address. The code says what went wrong.
    const { name, code } = error as { name?: string; code?: string };
    failed = code ?? name ?? "Error";
    if (what !== "test") report({ event: "mail_failed", name: failed }, !(what || isOwner(to, env)));
  }
  // Mail to players can have a sender of its own, which says nothing about this one.
  if (!from || from.email === usual) await noteSend(env, usual, { code: failed, ours: what === "alert" || isOwner(to, env) });
  return failed;
}

/**
 * Sends one alert of the copy: to the address that the owner proved for it, else to their sign-in address. When it fails there, the sign-in address gets it.
 * It takes no place in the limit for mail, or a full limit would hide itself. Each kind of alert has a count of its own.
 */
export async function sendAlert(env: Env, subject: string, text: string): Promise<boolean> {
  const chosen = await alertTo(env).catch(() => null);
  if (chosen) {
    const failed = await deliver(env, { to: chosen.to, subject, text }, "alert");
    if (failed !== chosen.failed) await noteAlertTo(env, chosen.to, failed).catch(() => {});
    if (failed === null) return true;
  }
  return (await deliver(env, { to: env.OPS_ROOT_EMAIL, subject, text: chosen ? `${text}\n\nThis mail could not go to the address that you chose for alerts. Test that address again on the desk.` : text })) === null;
}

/* What a person hears about their account. No link: a mail that asks for a sign-in teaches people to trust the next one that does. */
const UNDO = "If this was you, there is nothing to do. If it was not,";
const NOTICES = {
  key: ["A new secret key for your app", `A new secret key was added to one of your apps.\n\n${UNDO} sign in the way you always do and stop the key.`],
  key_rotated: ["A secret key of your app was changed", `A secret key of one of your apps got a new secret, and the old one stops.\n\n${UNDO} sign in the way you always do and stop the key.`],
  key_revoked: ["A secret key of your app was stopped", `A secret key of one of your apps was stopped. A server that still has it is refused.\n\n${UNDO} sign in the way you always do and look at the keys and the people of your studio.`],
  key_down: ["We stopped a secret key of your app", "We stopped a secret key of one of your apps, because the person who runs this copy decided so. A server that still has it is refused.\n\nThe app and its other keys go on as they were."],
  webhook: ["A webhook of your app has a new address", `A webhook was added to one of your apps, or it got another address. The messages that go there name players.\n\n${UNDO} sign in the way you always do, open Keys and webhooks in the app and remove it.`],
  copy_key: ["A new export key for your studio", "The owner of the studio {studio} made an export key. Whoever has it can fetch everything in the studio, with all its players.\n\nIf the owner meant to do this, there is nothing to do. If not, sign in the way you always do and stop the key in the settings of the studio."],
  agent: ["An agent can now change your apps", `An agent was allowed to set up and change your apps.\n\n${UNDO} sign in the way you always do and stop it under Agents.`],
  agent_manage: ["An agent can now manage everything", `An agent was allowed to manage everything in one of your studios: its apps, its settings, the spending limits, news and push, and your keys at Apple, Google and Steam. It can never do more than your role there.\n\n${UNDO} sign in the way you always do and stop it under Agents.`],
  agent_key: ["A new agent key for your studio", `An agent key was made for you in the studio {studio}. An agent that has it works there without a sign-in.\n\n${UNDO} sign in the way you always do and stop it under Agents.`],
  agent_ended: ["An agent lost its access", "An agent sent an old sign-in that was used before. Somebody may have copied it, so we ended the access of this agent. It can also happen when the same agent is open in two windows, or goes back to old data.\n\nIf you still use the agent, let it in again. If you do not know what happened, sign in the way you always do and stop it under Agents."],
  joined: ["Somebody was added to your studio", `An admin of your studio added a person to it.\n\nIf you did not expect this, sign in the way you always do and remove them under People.`],
  removed: ["You were removed from a studio", "You were removed from a studio that somebody shared with you. You can no longer open its apps, and an agent that you let into it has stopped.\n\nYour other studios stay as they were."],
  offer: ["You can become the owner of a studio", "The owner of the studio {studio} wants to make you its owner.\n\nTo answer, sign in the way you always do and open the studio. The offer ends on {until}."],
  offer_desk: ["You can become the owner of a studio", "The owner of the studio {studio} does not answer us, so we offer the studio to you.\n\nYou can say yes from {from} until {until}: sign in the way you always do and open the studio. Until you have said yes, the owner can still stop this."],
  offer_owner: ["Do you still want your studio?", "We hear nothing from you about the studio {studio}, so we offered it to one of its admins.\n\nIf you want to stay its owner, sign in the way you always do, open the studio and stop the offer. From {from} on, the admin can say yes. You would then be an admin of it."],
  handed_over: ["Your studio has a new owner", "The studio {studio} has a new owner now, and you are an admin of it. Its apps, secret keys and agents stay as they were. The export keys that you made have stopped.\n\nIf you did not expect this, sign in the way you always do and look at it under People."],
  studio_deleted: ["A studio that you were in was deleted", "The studio {studio} was deleted, with its apps, their players and their keys.\n\nYour other studios stay as they were."],
  no_owner: ["A studio of yours needs a new owner", "The owner of the studio {studio} deleted their account. Its games go on for now. We delete the studio on {until}, with its apps and players, unless one of its admins becomes its owner before.\n\nTo become its owner, sign in the way you always do and open the studio."],
  made_owner: ["You are the owner of a studio now", "The studio {studio} had no owner, so we made you its owner. Its apps, players and keys stay as they were.\n\nIf you do not want it, sign in the way you always do and hand it over or delete it."],
  picture_down: ["We took a picture of your studio down", "We took a picture in an app of the studio {studio} down, because the person who runs this copy decided so. What showed it stays, without the picture or with our own drawing."],
  logo_down: ["We took a logo of your studio down", "We took a logo in the studio {studio} down, because the person who runs this copy decided so. The studio and its apps go on as they were."],
  new_email: ["Your ScoreRoost account has another address", "Your ScoreRoost account uses another email address now. This address does not open it any more.\n\nIf this was you, there is nothing to do. If it was not, somebody could sign in as you. Tell the person who runs this ScoreRoost, and change the password of your email."],
  quiet_deleted: ["Your ScoreRoost account was deleted", "Nobody signed in to your ScoreRoost account for a long time, so we deleted it. We wrote to you about it 30 days ago or more.\n\nThere is nothing to do."],
  deleted: ["Your ScoreRoost account was deleted", "Your ScoreRoost account was deleted.\n\nIf you did not do this, somebody can sign in as you. Change the password of your email, and turn on a second step for it."],
} as const;

/** What opens a studio to a key, or takes one away. Such a notice goes on when strangers have used up their part of the mails, or a stranger could keep it from arriving. So whatever a stranger can cause has the rank `last`, the codes of worker/code.ts too. */
const LASTING = new Set<keyof typeof NOTICES>(["key", "key_rotated", "key_revoked", "key_down", "webhook", "copy_key", "agent", "agent_manage", "agent_key", "agent_ended", "handed_over", "studio_deleted", "no_owner", "new_email", "deleted"]);
const NOTICES_AN_HOUR = 5; // For one person. An agent that makes and stops keys in a loop must not use up the mails that sign-in needs.

/** Each of these has a count of its own, so that no other notice uses up its place, and it takes none from the mails about new keys. */
const OWN_COUNT = new Set<keyof typeof NOTICES>(["webhook", "copy_key", "agent_key", "key_revoked", "key_down", "agent_ended"]);

/** What stands in a notice. The studio is named only to somebody who is in it, or was. A date is in milliseconds. */
type Words = { studio?: string; from?: number; until?: number };
export const dateInWords = (time: number) => new Date(time).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
/** A name that a person typed, for a mail. Without a dot, a slash, a colon or an @, no mail program makes a link of it. */
export const plainName = (name: string) => `"${name.replace(/[^\p{L}\p{M}\p{Nd}',&()-]+/gu, " ").trim()}"`;
const fill = (text: string, { studio = "", from = 0, until = 0 }: Words) => text.replaceAll("{from}", dateInWords(from)).replaceAll("{until}", dateInWords(until)).replaceAll("{studio}", () => plainName(studio));

/** Tells a person about a change that matters for their safety. A deleted account has no row, so give its address. An address has no limit an hour. Never throws. Says whether the mail went out. */
export async function notify(env: Env, user: string | { email: string }, what: keyof typeof NOTICES, words: Words = {}): Promise<boolean> {
  try {
    if (!(await canMail(env))) return false;
    if (typeof user === "string" && !(await takeOne(`notice:${OWN_COUNT.has(what) ? `${what}:` : ""}${user}`, NOTICES_AN_HOUR, Date.now() + 3_600_000))) return false;
    const to = typeof user === "string" ? await env.DB.prepare('SELECT email FROM "user" WHERE id = ?').bind(user).first<string>("email") : user.email;
    return !!to && (await sendMail(env, { to, subject: NOTICES[what][0], text: `${fill(NOTICES[what][1], words)}\n`, rank: LASTING.has(what) ? "usual" : "last" }));
  } catch (error) {
    report({ event: "notice_failed", what, name: (error as Error).name });
    return false;
  }
}
