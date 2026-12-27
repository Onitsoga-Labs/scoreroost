import type { Refusal } from "./score";
import { signInNow } from "./sign-in-setup";
import { whose } from "./sign-ins";
import { HOUR } from "./day";
import type { Store } from "./store";

/**
 * The codes that players get by email. A row of `sign_in_nonce` is a keyed hash of the sign-in and the code together, and when it ends.
 * So the table says neither who asked nor for which address, and a code opens nothing in another app, for another address or for another purpose.
 * worker/player-mail.ts sends them, and `spend` in sign-ins.ts takes the row away.
 */

/** As long as the count of mails to one inbox, so the newest code in an inbox works until the next one can come. */
const LASTS = HOUR;
/** `id`: what signedInId makes from the address. A code to delete an account is another text, so it cannot sign in, and the other way round. */
export const mailText = (id: string, code: string, forDelete: boolean) => `mail${forDelete ? " delete" : ""} ${id} ${code}`;

export const isWaiting = (store: Store, text: string) => store.all("SELECT 1 FROM sign_in_nonce WHERE hash = ? AND ends > ?", store.hash(text), Date.now()).length > 0;
export const dropCode = (store: Store, text: string) => void store.all("DELETE FROM sign_in_nonce WHERE hash = ?", store.hash(text));
/** With `waits` the code is on its way, and without it goes again, because the mail did not go out. */
export const setCode = (store: Store, text: string, waits: boolean, now: number) =>
  store.change(now, () => (waits ? void store.all("INSERT INTO sign_in_nonce (hash, ends) VALUES (?, ?)", store.hash(text), Date.now() + LASTS) : dropCode(store, text)));

/**
 * The look at a code before anything is counted. It writes nothing, so junk uses up nothing.
 * The answer is the same for a wrong code, an old one, a used one, and one that nobody was sent.
 */
export function codeFits(store: Store, text: string, forDelete: boolean): Refusal | { fits: true } {
  if (!forDelete && !signInNow(store).email) return { refused: "sign_in_not_set_up" };
  return isWaiting(store, text) ? { fits: true } : { refused: "wrong_code" };
}

/** For a mail: since when the player whom this sign-in opens is here, or null when it opens none, the developer's own words, and whether the sign-in page is on. Only our own code hears it, after the answer has left. */
export function forMail(store: Store, id: string) {
  const { mail, page } = signInNow(store);
  return { since: whose(store, id)?.created ?? null, words: mail ?? {}, page: !!page };
}
