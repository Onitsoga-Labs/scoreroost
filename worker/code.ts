import { randomUUID, timingSafeEqual } from "node:crypto";
import { env } from "cloudflare:workers";
import { z } from "zod";
import { DAY, HOUR, dateOf } from "./app-object/day";
import { CODE_LASTS, FOR_INVITER, auth, countAsk, inviterOf, mayAsk, newPeople, sealed } from "./auth";
import type { CodeSent, Puzzle } from "./contract";
import { isThrowaway, withoutTag } from "./inbox";
import { giveBack, midnight, takeOne } from "./limit";
import { isOwner, mailPlace, sendMail } from "./mail";
import { PARTS, bitsFor, fits } from "./puzzle";
import { REASONS, type Reason } from "./reasons";
import { alert } from "./alerts";
import { report } from "./report";
import { emailAddress as address, typedCode } from "./schemas";

/* Sign-in with a code by email. A copy can have Cloudflare's login in its place: worker/cloudflare-login.ts. Then only a code from `bun run code` works here. Better Auth's emailOTP makes the code and opens the session. Here are the puzzle, who gets a code, and how many. */

export { address };
export const askBody = z.strictObject({ email: address, puzzle: z.string().max(120), guesses: z.array(z.int().min(0).max(1e9)).length(PARTS) });
export const checkBody = typedCode.extend({ email: address, oauth_query: z.string().max(3000).optional() });

const PUZZLE_LASTS = 5 * 60_000;
/** A puzzle that only we can make: its end, its size and a number of its own. Nothing is stored until somebody solves it. `of`: the app whose players it is for, so that it opens nothing elsewhere. */
export function puzzleOf(bits: number, until = Date.now() + PUZZLE_LASTS, of = ""): Puzzle {
  const puzzle = `${until}.${bits}.${randomUUID()}`;
  return { puzzle: `${puzzle}.${sealed(`puzzle${of} ${puzzle}`)}`, bits };
}
/** About half a second of work for a computer and three for a phone. It grows up to four times as the hour's asks run out. It slows a script down. It does not stop somebody with a graphics card, and the hourly count does the rest. */
export const nextPuzzle = async (db: D1Database) => puzzleOf(bitsFor((await newPeople(db)).asked));

/** The name and the end of a puzzle of ours that is solved for this address, or null. Whoever asks then counts it as used. */
export async function solved({ email, puzzle, guesses }: z.infer<typeof askBody>, of = "") {
  const end = puzzle.lastIndexOf(".");
  const [ours, theirs] = [sealed(`puzzle${of} ${puzzle.slice(0, end)}`), puzzle.slice(end + 1)].map((text) => Buffer.from(text));
  if (ours!.length !== theirs!.length || !timingSafeEqual(ours!, theirs!)) return null;
  const [until, bits] = puzzle.split(".").map(Number);
  return until! > Date.now() && (await fits(puzzle, email, bits!, guesses)) ? { name: puzzle.slice(0, end), until: until! } : null;
}
/** Whether this is a puzzle of ours, solved for this address, and not used before. */
export async function isSolved(sent: z.infer<typeof askBody>) {
  const right = await solved(sent);
  if (!right) return false;
  // When nobody new gets a code any more, a flood must write nothing. The puzzle then works again until its end, for this address only, and the counts of the address below still stand.
  const { places, asked } = await newPeople(env.DB);
  return !places || asked >= 1 || takeOne(right.name, 1, right.until);
}

const CODES = 3; // For one address, in the 10 minutes that a code lasts.
/** The count of an address, which goes with its account: worker/deletion.ts. */
export const codesTo = (email: string) => `codes:${sealed(email)}`;
const CODES_A_DAY = 20;
/** The same for a whole day, so that a stranger cannot fill somebody's inbox. A sign-in does not start it again, or somebody who signs in again and again would use up the mails of everybody. */
export const codesOfDay = (email: string) => `codes of the day:${sealed(email)}`;
/**
 * After those, or when strangers have used up their part of the mails, an address with an account gets one an hour, and so does the owner of the copy. No limit for mails stops it, and this count is its only one: 24 a day at most.
 * That code works for the whole hour. So whoever asked for it, the newest code in the inbox works until the next one can be sent, and nobody is locked out.
 */
export const codeOfHour = (email: string) => `code of the hour:${sealed(email)}`;
/** The count that this code goes on, or null when there is none left. It also takes the place of the mail. */
async function placeOf(env: Env, email: string, known: boolean) {
  const day = codesOfDay(email);
  if (await takeOne(day, CODES_A_DAY, midnight())) {
    if (await mailPlace(env, email, "last")) return day; // `last`, because a stranger can ask for it.
    await giveBack(day);
  }
  return known && (await takeOne(codeOfHour(email), 1, Date.now() + HOUR)) ? codeOfHour(email) : null;
}
/** A new code in the place of the old one, and for how many minutes it works. It never ends before the hour in which no other can come. */
async function newCode(email: string) {
  const code = await auth.api.createVerificationOTP({ body: { email, type: "sign-in" } });
  const ends = await env.DB.prepare("UPDATE verification SET expiresAt = max(expiresAt, ifnull((SELECT expiresAt FROM verification WHERE id = ?2), '')) WHERE identifier = ?1 RETURNING expiresAt")
    .bind(sealed(`sign-in-otp-${email}`), codeOfHour(email))
    .first<string>("expiresAt");
  return { code, minutes: Math.round((Date.parse(ends!) - Date.now()) / 60_000) };
}
/**
 * bob+1@ and bob+2@ are one inbox, so for strangers all tags of it share a count too. Bob's own address is not in that count: else a stranger could use it up and leave him without a code.
 * Somebody with an account keeps their own count, whatever their address looks like.
 */
export const tagsOf = (email: string) => `tags:${sealed(withoutTag(email))}`;
const mayTag = async (email: string) => email === withoutTag(email) || takeOne(tagsOf(email), CODES, Date.now() + CODE_LASTS);

/*
 * While sign-up is closed, an invite still brings a code. Without a count of its own, somebody could invite one stranger after the other, or ask again and again for one of them.
 * Each invite has its maker, so that a person who does this uses up their own count and nobody else's.
 */
const TO_INVITED = 5; // To one address a day.
/** The count of an invited address, which goes with its account: worker/deletion.ts. */
export const codesToInvited = (email: string) => `codes to invited ${sealed(email)}`;
const mayInvited = async (email: string, inviter: string) => (await takeOne(codesToInvited(email), TO_INVITED, midnight())) && takeOne(FOR_INVITER.name + inviter, FOR_INVITER.most, midnight());

/** What the page hears, whoever asks. It depends on the text of the address only, and never on what we know about it. */
export const sentTo = (email: string): CodeSent => ({ sent: true, throwaway: isThrowaway(email) });

/** Runs after the answer has left, so whatever it finds out about the address stays here. */
export async function sendCode(env: Env, email: string) {
  try {
    // The page has already said that a temporary address opens no account, so those do not count.
    const room = isThrowaway(email) || (await countAsk());
    const user = await env.DB.prepare('SELECT 1 FROM "user" WHERE email = ?').bind(email).first();
    const known = !!user || isOwner(email);
    const joins = known || (room && (await mayAsk(email)));
    const inviter = joins ? null : await inviterOf(email);
    if (!joins && !inviter) return room ? undefined : void (await usedUp(env)); // It has cost some reads: no row, no mail.
    // This count ends no later than the newest code that it counts. So when a stranger used it up, the newest code in the person's inbox still works, and nobody is locked out.
    if (!(await takeOne(codesTo(email), CODES, Date.now() + CODE_LASTS)) || (!known && !(await mayTag(email))) || (inviter && !(await mayInvited(email, inviter)))) return;
    // Before a new code is made: that ends the old one, so without a mail the person would have none.
    const place = await placeOf(env, email, known);
    // An ask without a mail must not count, or it would hold up the next one that can have a mail.
    if (!place) return void (await giveBack(codesTo(email)));
    const { code, minutes } = await newCode(email);
    // The code is not in the subject: mail services keep subjects in their logs.
    const sent = await sendMail(env, { to: email, placed: true, subject: "Your ScoreRoost sign-in code", text: `${code}\n\nThis is your code to sign in. It works once, for ${minutes} minutes. Type it only on the page where you asked for it. Never give it to anyone, not even to a coding agent.\n\nIf you did not ask for it, there is nothing to do.\n` });
    if (!sent) await Promise.all([codesTo(email), place].map(giveBack)); // The new code took the place of the old one, so they must be able to ask again.
  } catch (error) {
    report({ event: "code_not_sent", name: (error as Error).name });
  }
}

/** Tells the owner once a day. Many people came, or one program keeps new people out. */
async function usedUp(env: Env) {
  const { places, left } = await newPeople(env.DB);
  if (!places) return; // Sign-up is closed.
  await alert("people", `asks ${dateOf(Date.now())}`, DAY, "new people cannot join right now", `This hour's codes for new people are used up. The next hour has new ones.\nPlaces left today: ${left} of ${places}\nMany asks and few new people: a program may be asking.\nChange the number on the desk: ${env.AUTH_ORIGIN}/ops/settings`);
}

/** One read, whether the address waits for a code or not. So a wrong guess says nothing about the address, not even by the time it takes, and it uses up nothing. */
async function isRight(db: D1Database, email: string, code: string) {
  const value = await db.prepare("SELECT value FROM verification WHERE identifier = ?").bind(sealed(`sign-in-otp-${email}`)).first<string>("value");
  const [theirs, ours] = [sealed(code), (value ?? "").split(":")[0]!].map((text) => Buffer.from(text));
  return theirs!.length === ours!.length && timingSafeEqual(theirs!, ours!);
}

/** What Better Auth says about a sign-in, in ours. An old code is a wrong one. */
const WHY: Record<string, Reason> = { INVALID_OTP: "wrong_code", OTP_EXPIRED: "wrong_code", SIGN_UP_CLOSED: "sign_up_closed", invalid_signature: "sign_in_expired" };
const STATUS: Partial<Record<Reason, number>> = { internal: 500, sign_up_closed: 403, setup_tries: 429 };
export const whyOf = (said?: { code?: string; error?: string } | null) => WHY[said?.code ?? said?.error ?? ""];
export const no = (why: Reason) => Response.json({ error: why, message: REASONS[why] }, { status: STATUS[why] ?? 400 });

/**
 * Uses a right code through Better Auth's own route, which is closed from outside. With `oauth_query` it goes on to the approval of an agent.
 * Only the address to go to and the cookie leave here.
 */
export async function signInWithCode(env: Env, request: Request, { email, code, oauth_query }: z.infer<typeof checkBody>) {
  if (!(await isRight(env.DB, email, code))) return no("wrong_code");
  const headers = new Headers(request.headers);
  headers.delete("Content-Length");
  const res = await auth.handler(new Request(`${env.AUTH_ORIGIN}/auth/sign-in/email-otp`, { method: "POST", headers, body: JSON.stringify({ email, otp: code, oauth_query }) }));
  const said = await res.json<{ url?: string; code?: string; error?: string }>().catch(() => null);
  if (!res.ok || !said) return no(whyOf(said) ?? "internal");
  await env.DB.prepare("DELETE FROM verification WHERE id = ?").bind(codesTo(email)).run(); // The next sign-in can start at once. The counts of the day and of the hour stay: they are what stops mails without end.
  const answer = Response.json({ url: said.url ?? `${env.AUTH_ORIGIN}/app` });
  for (const cookie of res.headers.getSetCookie()) answer.headers.append("Set-Cookie", cookie);
  return answer;
}
