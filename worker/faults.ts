import type { AlertKind } from "./contract";

/*
 * What a failure most likely means and what to do about it, for the desk and for the mail. This is the only list.
 * It goes by the event of `report` and by the words of the error. Whatever is not here says so.
 */

/** `short`: a fault of Cloudflare that is over in a moment. It is counted, and mailed only from the third in an hour. `kind`: which setting for alerts it follows, errors when missing. */
export type Meaning = { says: string; next: string; short?: true; kind?: AlertKind };

const WAIT = "Nothing, when it is rare. When it goes on, look at www.cloudflarestatus.com.";
const UPDATE = "When it comes again, update this copy: the fault may be repaired in a newer version.";
const AGAIN = "Nothing, when it is rare: it is tried again by itself.";

/** The words of Cloudflare and SQLite. They say more than the place, so they come first. */
const WORDS: [RegExp, Meaning][] = [
  [/code (was|has been) updated/i, { says: "A new version of this copy went live while the call ran.", next: "Nothing. It works again by itself.", short: true }],
  [/network connection lost|transient issue|internal error; reference|internal error while starting up|caused object to be reset|cannot resolve durable object/i, { says: "A connection inside Cloudflare broke for a moment.", next: WAIT, short: true }],
  [/overloaded|too many requests queued/i, { says: "The database or one app got more calls at once than it can take.", next: "Look under Usage and cost which app has many calls. A lower spending limit for that app holds it back." }],
  [/no such (table|column)|has no column/i, { says: "The database is older than the code, so the last update did not finish.", next: "Update this copy again." }],
  [/SQLITE_FULL|disk is full|maximum DB size/i, { says: "The database or the storage of one app is full.", next: "Look at the sizes under Spending limits and on the page of the app. Then delete what is not needed." }],
  [/exceeded.*(free tier|daily|allowed (rows|duration|volume))/i, { says: "The Cloudflare account has used up what its plan gives.", next: "It goes on when Cloudflare starts to count again, or with the paid Workers plan." }],
  [/exceeded.*(memory|cpu)/i, { says: "A call needed more memory or time than Cloudflare gives one.", next: "When it comes again, look at the app that is named here: it may be very large." }],
];

const STEAM = "Look at the connection with Steam in the settings of the app. Steam can also be down for a while.";
/** By the event. test/alerts.test.ts fails when one of `report` is missing. */
export const EVENTS: Record<string, Meaning> = {
  request_failed: { says: "A call stopped because of a fault in ScoreRoost or in its database. Whoever called got an error.", next: UPDATE },
  tool_failed: { says: "A coding agent called a tool, and the tool stopped.", next: UPDATE },
  mcp_error: { says: "The connection of a coding agent failed.", next: "Nothing, when it is rare. The agent can try again." },
  page_broke: { says: "A page of the app stopped working in the browser of somebody who is signed in. What they had saved is safe.", next: "Right after an update an open page can be the old one, and loading it again helps. " + UPDATE },
  desk_failed: { says: "An app did not answer when you opened its page here.", next: "Open the page again. When it still fails, look for other errors of the same app." },
  job_failed: { says: "One of the jobs that run by themselves stopped before its end.", next: "Run it again under Errors and jobs. It starts by itself too, at its next time.", kind: "jobs" },
  backup_failed: { says: "The nightly backup of one app or of the database did not work. The older backups are still there.", next: "Run the job backup again under Errors and jobs.", kind: "jobs" },
  stores_not_measured: { says: "The size of the stored files could not be read, so the limit goes by the last size.", next: AGAIN, kind: "jobs" },
  mail_failed: { says: "Cloudflare did not send an email.", next: "Open Email and alerts in Settings and send the test mail. The page says what the code means." },
  code_not_sent: { says: "Somebody asked for a sign-in code, and none went out.", next: "Open Email and alerts in Settings and send the test mail." },
  player_code_not_sent: { says: "A player asked for a sign-in code, and none went out.", next: "Check the sender for mail to players, and send the test mail under Email and alerts in Settings." },
  notice_failed: { says: "A person did not get a mail about their account.", next: "Open Email and alerts in Settings and send the test mail." },
  names_mail_failed: { says: "An app could not say whether player names wait for its developer.", next: "Nothing. It is asked again the next day." },
  limit_mail_failed: { says: "A mail about a spending limit could not be written.", next: "Look at Spending limits. The hourly job tries the mail again." },
  webhook_off_not_told: { says: "A webhook was turned off after many failures, and the owners of the app may not know.", next: "Tell them. The page of their app shows it too." },
  cloudflare_sign_in_failed: { says: "Somebody could not sign in with Cloudflare.", next: "Check the login settings with `bun run setup login`, and that the person is on the list at Cloudflare." },
  auth_error: { says: "A sign-in, or the connection of an agent, failed.", next: "Nothing, when it is rare. The person can try again." },
  sign_in_keys_failed: { says: "Google or Apple did not give the keys that check a player's sign-in.", next: "Players can try again. When it goes on, look at the status page of that service." },
  key_not_counted: { says: "The use of a secret key was not counted. The call itself worked.", next: AGAIN },
  use_not_counted: { says: "Some use of the copy was not counted, so its limits are a little behind.", next: AGAIN },
  restore_failed: { says: "The copy of a chosen minute failed, and the app did not come back to now. It stays closed, and nothing is lost.", next: "Nothing at first. The job restores tries again every hour. If it fails there too, docs/RESTORE.md says what to look at." },
  not_brought_back: { says: "An app that was being deleted could not be brought back from an earlier minute first. It was emptied where it stood.", next: "Nothing. If the app is still in the list tomorrow, delete it again." },
  usage_failed: { says: "An app could not report its use, so its limits are a little behind.", next: AGAIN },
  rooms_not_ended: { says: "Some match rooms of a deleted app did not answer.", next: "Nothing. Each deletes itself within 7 days." },
  online_not_closed: { says: "Players who are connected for online status were not disconnected. They cannot connect again.", next: "Nothing. They count as offline after an hour." },
  alarm_failed: { says: "Work that an app does by itself failed, such as closing a board or sending a webhook.", next: AGAIN },
  alarm_stuck: { says: "An app has work to do and gets nothing done. Boards may close late and webhooks may wait.", next: `Look for other errors of the same app. It tries again every hour. ${UPDATE}` },
  studio_failed: { says: "An action was not passed on from one app of a studio to another.", next: AGAIN },
  steam_failed: { says: "Scores or achievements were not sent to Steam.", next: STEAM },
  steam_not_told: { says: "The owners of an app did not hear of a problem with Steam.", next: STEAM },
  steam_answer_unknown: { says: "Steam answered in a way that ScoreRoost does not know. Nothing was deleted because of it.", next: STEAM },
  steam_checks_used: { says: "Steam refused many sign-ins of one app within an hour. Somebody may be trying false ones, or the App ID is wrong.", next: "Check the App ID under the studio's settings for sign-in." },
  ai_check_failed: { says: "Workers AI did not answer, so something was not checked. New names may be waiting for it.", next: AGAIN },
  picture_left: { says: "The file of a picture that was taken away is still stored. Nobody can see it.", next: AGAIN },
  export_failed: { says: "The file with the data of an app or a studio was not finished.", next: "Whoever asked for it can try again." },
  directory_wire_failed: { says: "The public game list could not show the board of one app.", next: AGAIN },
  // Messages.
  // Push.
  push_key_refused: { says: "Apple, Google or a browser maker refused the key that sends push messages, so nothing rings on those devices.", next: "Look at the key in the studio's settings. A key that was deleted at Apple or Google has to be replaced, and so does one that was copied for another team or project." },
  push_channel_down: { says: "Apple, Google or a browser maker answered slowly or not at all, three times in a row. Push messages wait, and some may end before they ring.", next: AGAIN },
  // Social.
  // Items.
  // Purchases.
  google_key_failed: { says: "Google refused the key that checks purchases of an app, so purchases from Google Play are not counted and refunds are not taken back.", next: "Look at the key on the Purchases page of the app. In the Play Console, its service account needs the rights to see financial data and to manage orders and subscriptions." },
  purchase_held_back: { says: "A player paid, and the app had no room left today to count the purchase. The game sends it again, but Google gives the money back after 3 days without a confirmation.", next: "Raise the limits of the app today, or make sure that there is room after midnight UTC. Then the next start of the game counts the purchase." },
  purchase_unconfirmed: { says: "A purchase counted, but Google did not take our confirmation. Google gives the money back after 3 days without one.", next: "The game sends the purchase again at its next start, and your copy confirms it then. If this comes again, look at the rights of the service account in the Play Console." },
  // Rooms.
  room_stuck: { says: "A match could not say how it ended, or could not read what it kept. Its result may not count.", next: "Nothing at first. It tries again every hour, and is deleted after a day. When it goes on for new matches too, look for other errors of the same app." },
  module_room_lost: { says: "A room that a module runs did not answer when a server asked it or a player came. The room is still there.", next: "Nothing at first. When it goes on, look at the last fault of the module on the Rooms page of the app." },
  line_failed: { says: "The line where players wait for a match failed for a moment. They can join it again.", next: AGAIN },
  // Tournaments.
  tournament_failed: { says: "A step of a tournament failed, such as a round, a prize or a refund. Everything else in the app goes on.", next: "Nothing at first. It tries again every hour, and nobody is paid twice. If it comes again, update your copy." },
  // Health.
  // Creations.
};

const UNKNOWN: Meaning = { says: "ScoreRoost does not know this one.", next: `Read what failed, and where. ${UPDATE}` };

/** `place` starts with the event: worker/report.ts. */
export function meaningOf({ place, message }: { place: string; message: string }): Meaning {
  const own = EVENTS[place.split(" ")[0]!];
  const words = WORDS.find(([like]) => like.test(message))?.[1];
  // A job runs once an hour or once a day, so its third failure in an hour never comes.
  return words ? (own?.kind ? { says: `${own.says} ${words.says}`, next: own.next, kind: own.kind } : words) : (own ?? UNKNOWN);
}
