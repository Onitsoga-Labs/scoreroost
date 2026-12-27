import { ownWords } from "./clef-words";
import type { RunBy } from "./contract";

/** What the owner can change on the ops desk without a deploy. A setting without a row has the value here. */
export const SETTINGS = {
  intake: "on", // "off" refuses every call to /v1 that writes.
  mcp: "on", // "off" closes /mcp for every agent.
  sign_ups_per_day: "0", // Above zero, anybody can join, up to this many a day. At zero only the owner and people with an invite get in, so a new copy starts closed.
  alerts: "on",
  studio_moves: "on", // "off" stops every move of a studio by the daily job: worker/studio-state.ts.
  directory: "off", // "on" opens /apps, and developers can ask to be listed.
  check_pictures: "off", // "on" has an AI model look at each picture that is uploaded: worker/pictures.ts.
  quiet_login_months: "24", // After how many months without a sign-in a login is deleted, or "off": worker/quiet-logins.ts.
  // Who runs this copy, shown at sign-in, on invites and in mails. Empty until the owner of the copy fills it in.
  run_by: "",
  run_by_contact: "", // An email address or an https page.
  run_by_notice: "", // The https address of their privacy notice.
  first_setup: "", // How far "Set up this copy" is: worker/alert-mail.ts.
  last_day: "", // The last day of the service. Only worker/ending.ts sets it, with its own questions.
};
export type Setting = keyof typeof SETTINGS;

/** For a query that reads something else anyway. It is as sure as `intake` beside it, and a text that is no day ends nothing: worker/last-day.ts. */
export const LAST_DAY = "(SELECT value FROM ops_setting WHERE name = 'last_day') AS last_day";
/** Whether something new can still be made, such as a studio or an app. */
export const GOES_ON = "NOT EXISTS (SELECT 1 FROM ops_setting WHERE name = 'last_day')";
export const isEnding = async (db: D1Database) => !(await db.prepare(`SELECT 1 WHERE ${GOES_ON}`).first());

/** Only the names above. The same table holds the license, the limits with what is used of them, the address for alerts and the state of email. No answer of these settings carries one. */
export async function settings(db: D1Database): Promise<Record<Setting, string>> {
  const { results } = await db.prepare("SELECT name, value FROM ops_setting WHERE name IN (SELECT value FROM json_each(?))").bind(JSON.stringify(Object.keys(SETTINGS))).all<{ name: string; value: string }>();
  return { ...SETTINGS, ...Object.fromEntries(results.map(({ name, value }) => [name, value])) };
}

/** What the owner changed in the wording of the check of uploads. Null: all of it is ours. */
export const uploadWords = async (db: D1Database) => ownWords("uploads", JSON.parse((await db.prepare("SELECT value FROM ops_setting WHERE name = 'upload_wording'").first<string>("value")) ?? "null"));

/** Who runs this copy, or undefined until the desk has a name. */
export async function runBy(db: D1Database): Promise<RunBy | undefined> {
  const { results } = await db.prepare("SELECT name, value FROM ops_setting WHERE name IN ('run_by', 'run_by_contact', 'run_by_notice')").all<{ name: string; value: string }>();
  const said = new Map(results.map(({ name, value }) => [name, value]));
  const name = said.get("run_by");
  return name ? { name, contact: said.get("run_by_contact") ?? "", notice: said.get("run_by_notice") ?? "" } : undefined;
}
