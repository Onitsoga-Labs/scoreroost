import { DAY, HOUR } from "./app-object/day";
import type { App } from "./apps";
import type { appObject } from "./app-object";
import { sealed } from "./auth";
import { inboxOf } from "./inbox";
import type { PlayerAccounts } from "./contract";
import { type MailPlace, playerMails, takeMail } from "./guard";
import { lettersOf } from "./letters";
import { giveBack, takeAll, takeOne } from "./limit";
import { isOwner, plainName, sendMail } from "./mail";
import { sendersOf } from "./mail-state";
import { report } from "./report";
import { publicKeysOf, signedInId } from "./public-keys";
import type { SignInNow } from "./schemas";
import { waysOf } from "./sign-in-ids";
import { MAIL_SAYS } from "./sign-in-words";

/*
 * Codes by email for players of a game: worker/calls/sign-in.ts asks for them. The address is here for one mail. No row, log or answer has it: a count that is about an inbox has a keyed hash as its name.
 * The counts are not those of worker/code.ts, so a flood of players never stops a developer from signing in, and the other way round.
 */

/** Who sends them: a sender of their own, so that a press on "spam" harms no code for a developer. Without it, the one of the copy. */
const senderOf = async (env: Env) => {
  const { from, players } = await sendersOf(env);
  return players || from;
};

export const playerMailRow = (db: D1Database, workspace: string) =>
  db
    .prepare(`SELECT w.player_mail, (SELECT u.email FROM member m JOIN "user" u ON u.id = m.user WHERE m.workspace = w.id AND m.role = 'owner') AS owner FROM workspace w WHERE w.id = ?`)
    .bind(workspace)
    .first<{ player_mail: number; owner: string | null }>();
/**
 * Whether the apps of this studio can send codes to players. Whoever may join a copy could send phishing from its real domain, so a studio of somebody else needs the yes of the copy's owner, on the desk.
 */
export async function playerMailOf(env: Env, workspace: string): Promise<"ready" | "no_sender" | "no_yes"> {
  if (!(await senderOf(env))) return "no_sender";
  const row = await playerMailRow(env.DB, workspace);
  return row && (row.player_mail || isOwner(row.owner ?? "", env)) ? "ready" : "no_yes";
}

/** What each way needs before a player can use it in this app, for its developer and for an agent. Never an id, a key or an address. */
export async function playerAccounts(env: Env, app: App, now: SignInNow): Promise<PlayerAccounts> {
  const [mail, ids, mails, keys] = await Promise.all([playerMailOf(env, app.workspace), waysOf(env.DB, app.workspace), playerMails(env.DB, app.id), publicKeysOf(env.DB, app)]);
  const key = keys.find(({ revoked }) => revoked === null)?.key;
  const at = (rest: string) => `${env.AUTH_ORIGIN}/play/${rest}`;
  const id = (has: unknown[], words: string) => (app.test_of || has.length ? "ready" : `off: ${words}`);
  const { page } = now;
  const missing = page?.ways!.flatMap((way) => (way === "email" ? (now.email ? [] : ["codes by email are off"]) : ids[way].includes(page[way]!) ? [] : [`its id for ${way === "google" ? "Google" : "Apple"} is not in the studio's settings any more`])) ?? [];
  if (!key) missing.push("the app has no public key");
  return {
    ways: {
      google: id(ids.google, "no client ID in the studio's settings"),
      apple: id(ids.apple, "no bundle ID or Services ID in the studio's settings"),
      game_center: id(ids.apple, "no bundle ID in the studio's settings"),
      play_games: id(ids.play_games, "no client ID with a secret in the studio's settings"),
      steam: id(ids.steam, "no App ID with a publisher key in the studio's settings"),
      email: !now.email ? "off" : app.test_of || mail === "ready" ? "ready" : mail === "no_sender" ? "The copy has no address that sends email." : "The owner of the copy has not allowed this studio to send codes to players.",
      page: !page ? "off" : missing.length ? `Not whole: ${missing.join(", ")}.` : "ready",
    },
    mail,
    mails: { a_month: mails.a_month, a_day: mails.a_day },
    clients: { google: ids.google, apple: ids.apple },
    addresses: { page: key ? at(key) : null, delete: key ? at(`${key}/delete`) : null, back: at("back") },
  };
}

/** What of the part for everybody is used up, from 0 to 1, and until when it is full, or null. It says nothing about any address, because every ask counts in it first. */
export function openPart(places: MailPlace[]) {
  const full = places.filter(({ used, most }) => used >= most);
  return { filled: Math.max(...places.map(({ used, most }) => (most ? used / most : 1))), until: full.length ? Math.max(...full.map(({ until }) => until)) : null };
}

const TO_ONE = 3; // Mails an hour to one inbox, for each app and each purpose.
/**
 * The count of an inbox. Somebody who has a player here has a count of their own, by the exact address. For everybody else all spellings of an inbox share one, so tags and dots cannot flood it,
 * and only the plain one has its own. So a stranger with a tag uses up nothing of the person. It ends no later than the newest code that it counts: the newest code in the inbox works until the next one can come.
 * A code to delete signs nobody in, so each purpose has its own count, or a stranger could keep a player out with the one kind.
 */
const inboxCount = (app: App, email: string, known: boolean, forDelete: boolean) => `player codes ${sealed(`${app.id} ${forDelete ? "delete " : ""}${known || email === inboxOf(email) ? email : `spellings of ${inboxOf(email)}`}`)}`;
/**
 * The part that is kept for players is for those who were here a day ago, and one of them gets one mail an hour from it. So a few new accounts of a stranger do not empty it.
 * It has no end for the day: a stranger can ask for somebody's address too, and would then keep that person out until midnight.
 */
const KEPT_FROM = DAY;

/** Runs after the answer has left, so whatever it finds out about the address stays here. `places`: as they were read for the answer. */
export async function sendPlayerCode(env: Env, app: App, object: ReturnType<typeof appObject>, key: string, email: string, forDelete: boolean, { open, kept }: { open: MailPlace[]; kept: MailPlace[] }) {
  try {
    const sender = await senderOf(env); // First, because it can fail, and then nothing is counted.
    const anybody = await takeAll(open); // Before a look at the address.
    const id = signedInId(app.workspace, "live", "email", email);
    const { since, words, page } = await object.forMail(id);
    const known = since !== null;
    // Nobody can be mailed about an account that they do not have.
    if (!known && (forDelete || !anybody)) return;
    if (!anybody && Date.now() - since! < KEPT_FROM) return;
    const inbox = inboxCount(app, email, known, forDelete);
    if (!(await takeOne(inbox, TO_ONE, Date.now() + HOUR))) return;
    const places = anybody ? [] : [...kept, { name: `${inbox} kept`, most: 1, until: Date.now() + HOUR }];
    if (places.length && !(await takeAll(places))) return void (await giveBack(inbox));
    const back = () => Promise.all([inbox, ...places.map(({ name }) => name)].map(giveBack));
    if (!(await takeMail(env.DB, "usual", Date.now(), app.workspace))) return void (await back());
    const code = lettersOf(10);
    await object.setMailCode(id, code, forDelete, true);
    if (await sendMail(env, { to: email, placed: true, ...mailWith(env, sender, app.name, key, code, forDelete, words, page) })) return;
    await Promise.all([back(), object.setMailCode(id, code, forDelete, false)]);
  } catch (error) {
    report({ event: "player_code_not_sent", app: app.id, name: (error as Error).name });
  }
}

/** The whole mail. `page`: whether the sign-in page at this public key is on, where the player can type the code too. The one that deletes is always on. The name of the app, who sends it, the code and the warning always stand there. The code is not in the subject: mail services keep subjects in their logs. */
export function mailWith(env: Pick<Env, "AUTH_ORIGIN">, sender: string, app: string, key: string, code: string, forDelete: boolean, { subject, hello, end }: NonNullable<SignInNow["mail"]>, page = false) {
  const bare = [...plainName(app).slice(1, -1)].slice(0, 60).join("").trim() || "A game";
  const name = `"${bare}"`;
  const usual = (word: keyof typeof MAIL_SAYS) => MAIL_SAYS[word].replace("{game}", () => name);
  const [first, last] = forDelete
    ? [`This code deletes your account in ${name}.`, "If you did not ask for it, do nothing. Your account stays."]
    : [hello ?? usual("hello"), end ?? usual("end")];
  return {
    from: { email: sender, name: bare },
    subject: forDelete ? `Delete your account in ${name}` : (subject ?? usual("subject")),
    text: `${first}\n\n${code.slice(0, 5)}-${code.slice(5)}\n\nIt works once, for one hour. Type it only in ${name}${forDelete || page ? ` or on its page:\n${env.AUTH_ORIGIN}/play/${key}${forDelete ? "/delete" : ""}` : "."}\nNever tell this code to anyone.\n\n${last}\n\n--\nSent by ${env.AUTH_ORIGIN} for this game, ${name}.\n`,
  };
}
