import type { SignInNow, SignInSettings } from "../schemas";
import type { Store } from "./store";

/**
 * Sign-in with a code by email, and the sign-in page: the part `sign_in` of the setup. It is one text in `meta`, and NULL when there is nothing in it.
 * What needs D1, such as whether this app may send mail, is asked by `saveSetup` in worker/app-object.ts.
 */

const there = <Value extends object>(value: Value) => Object.fromEntries(Object.entries(value).filter(([, one]) => one !== null && one !== undefined && one !== false)) as Value;

export const signInNow = (store: Store): SignInNow => JSON.parse(store.all<{ sign_in_json: string | null }>("SELECT sign_in_json FROM meta")[0]!.sign_in_json ?? "{}") as SignInNow;

/**
 * What a save makes of it. What it leaves out stays, also inside `page`.
 * A page that goes off leaves its ids in `delete_with`: its players still prove with them who they are, on the page that deletes.
 */
export function signInAfter(now: SignInNow = {}, sent: SignInSettings = {}): SignInNow {
  const page = sent.page === undefined ? now.page : sent.page && there({ ...now.page, ...sent.page });
  const { apple, google } = now.page ?? {};
  const left = there((sent.delete_with === undefined ? (now.page ? { apple, google } : now.delete_with) : sent.delete_with) ?? {});
  return there({ ...now, ...sent, page, delete_with: page || !Object.keys(left).length ? null : left }) as SignInNow;
}
/** Whether a save changes any of it, by value. */
export const signInChanges = (now: SignInNow | undefined, sent: SignInSettings | undefined) => sent !== undefined && JSON.stringify(signInAfter(now, sent)) !== JSON.stringify(signInAfter(now));

/** What the page still needs before it can be on, by the names of the fields. */
export const pageMisses = ({ contact, page }: SignInNow) =>
  page ? [...(contact ? [] : ["contact"]), ...(page.ways ? [] : ["page.ways"]), ...(["apple", "google"] as const).filter((way) => page.ways?.includes(way) && !page[way]).map((way) => `page.${way}`)] : [];

export const saveSignIn = (store: Store, now: SignInNow) => void store.all("UPDATE meta SET sign_in_json = ?", Object.keys(now).length ? JSON.stringify(now) : null);

export const signInInWords = ({ email, page }: SignInNow) =>
  [
    email ? "Players can sign in with a code by email." : "Players cannot sign in with a code by email. Those who did stay signed in until their secret ends, and can still delete their account.",
    page ? `The sign-in page is on, for ${page.ways!.join(", ") || "a code from the game only"}${page.returns?.length ? `, and sends players back to ${page.returns.join(", ")}` : ", without an address to send players back to"}.${page.ways!.includes("email") && !email ? " It has no field for an email address while codes by email are off." : ""}` : "The sign-in page is off.",
  ].join(" ");
