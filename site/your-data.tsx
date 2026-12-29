import { APP_TABLES } from "../worker/end-dates";
import { APP, LIMITS } from "../worker/reference";
import { Err, Ref } from "./features";
import { Code, type Page, T } from "./layout";
import { LOADER } from "./load-copy";

const daysOf = (table: "event_key" | "ledger" | "event_log" | "usage_day") => (APP_TABLES[table] as { days: number }).days;

/** Every kind of line in the file, by the first name in it. A test holds the names against the code that writes them. */
export const KINDS: [title: string, id: string, lines: [kind: string, about: string][]][] = [
  [
    "The file",
    "file",
    [
      ["studio", "The first line: the file's `format`, the studio's id and name, when the file was made, and in `sign_in` the public ids for Google, Apple, Play Games and Steam sign-in. It never has the client secret for Play Games or the publisher key for Steam. It also has no SteamID, and neither does any other file or backup. If you send scores to Steam, the copy of one player has theirs."],
      ["app", "The app that the following lines belong to, until the next `app`. For a test app, `test_of` is the id of its live app. For a live app it's `null`."],
      ["profile", "The text of the app's profile, if it has one."],
      ["screenshot", "One screenshot of the profile, in order. `alt` describes it, `data` is the file in base64, and `type` is its format, such as `image/jpeg`."],
      ["complete", "The last line of a complete file, with the number of apps, players and lines before it."],
      ["incomplete", "The last line if an app couldn't be read to the end. `apps` has the ids. Fetch the file again later."],
    ],
  ],
  [
    "Boards and rules",
    "rules",
    [
      ["board", "One board with its settings, in the form the API accepts."],
      ["open_period", "A board period that is open now."],
      ["streak", "The settings of one streak."],
      ["currency", "The settings of one currency."],
      ["goal", "The settings of one achievement or quest."],
      ["counter", "The settings of one counter."],
      ["league", "The settings of one league."],
      ["rule", "One rule of the app."],
      ["segment", "One player segment: its key, title and condition. It never says who is in it. This isn't the `segment` of a score."],
      ["part", "One setting of a feature that has settings of its own: `key` is the name of the setting, and `value` is what you set."],
      ["listed", "One thing from a list that has its own settings, such as an item: `list` is the name of the list in your setup, and `one` is the thing."],
      ["code_batch", "One batch of gift codes: what it gives, how many were made and used, who can redeem one, and when it ends. `code` is a hash of the code that players share. No file has the code itself."],
      ["codes_of", "The codes of this batch that work once and weren't used yet, as hashes. They don't work in another copy, so make new ones there."],
      ["config", "One value of live config: its key, the value, your note, the values for player segments in `for`, and when it last changed."],
      ["names", "Player names are on."],
      ["name_settings", "How player names work: who chooses them in `from`, the wait in `change_days`, when a number shows in `number`, the length, spaces, which `characters` a name can have, and your lists: words you refuse, names you allow, and default words you took out in `unblock`."],
      ["checks", "The AI checks that are on: `names`, `feedback` for messages, `calls` for what your server sends, `country` if names are also judged by the player's country, and `unseen` if a name can show when the model can't answer."],
      ["check_config", "Your own wording of the AI checks, if you changed it. It has only the fields that differ from the standard wording."],
      ["show_platforms", "Players can see which platforms others play on."],
      ["privacy_url", "The address of your privacy notice, if you set one."],
      ["unique_visitors", "Unique visitors are counted."],
      ["sign_in", "Codes by email or the sign-in page are on: your contact, your own sentences for the mail, and the page's settings, or the IDs it left in `delete_with` when you turned it off, with its buttons, look and texts and the addresses that can open your game. It never has an address of a player."],
      ["teams", "Teams are on, with the maximum size of a team."],
      ["feedback", "Players can send you messages."],
      ["friends", "Friends are on: `codes`, or `open` for requests and followers too."],
      ["online", "Online status is on. A copy never says who was online or when."],
      ["saves", "Game saves are on: who can save in `from`, and the room in `room_mb`. If you turned them off and some are left, `off_at` is when you did. `cleared_at` is when all saves were last deleted at once."],
      ["creations_off", "The day you turned shared levels off, while some are left."],
      ["guest_days", "How many days a guest can be inactive before they're deleted."],
      ["daily_draw_size", "How many quests of the daily draw are on each day, if it isn't the default."],
      ["times", "How long inactive players, messages, the history of points and items and the event log are kept, if you made any of them shorter."],
      ["signing", "The version numbers of the game's signing keys, and when each was made. The keys themselves aren't in the file."],
      ["studio_from", "The apps in the studio that this app accepts actions from."],
      ["clock", "How far ahead a test app's clock is, in milliseconds."],
    ],
  ],
  [
    "Players",
    "players",
    [
      ["player", "One player, by your own id. `handle` is the id that public pages show. `entries` has each score they have on a board, with its period. `recent` has what counts toward a board for the last 24 hours or 7 days: their best score or their sum for each hour, or for each 6 hours. On a board with a list for each level, the period is the code and the version of the level, such as `K7MPQ2XR.1`. `hidden` says who you hid them from, and `hidden_by_player` that they hid themself from public lists. `no_segments` means that they said no to player segments, `no_invites`, `no_groups` and `no_recent` that they said no to invites to play, groups and recent players, and `studio` that they said yes to your other games. `restricted_since` means that you only keep this player. `no_name`, `no_feedback` and `no_creations` mean that you stopped their name, their messages or what they publish. `reserved_name` is their last name, while it's still reserved for them. `signed_in_with` is the provider they first signed in with. `sign_ins` lists the sign-ins they joined, each with an `id`, a `provider` and a date, and for email also with `used_at`, roughly when it was last used (on a Steam sign-in, `used_at` means that the Steam account was deleted), and `joins` counts how often their game brought in the progress of another account. `secrets_ended` is how often their secrets were ended, by you or by removing a sign-in. `has_block` means that they blocked someone or someone blocked them. If they have any, the line also has their look and public name, a name that waits for the AI check in `waiting_name`, the names that you or the check refused in `refused_names`, streaks, balances, achievements, quests, counters, places in leagues, `passkeys`, their `team`, and `team_parts`, which is what they contributed to each team."],
      ["team", "One team, by your own id. `handle` is the id that public pages show. The line has its public name, with `waiting_name` and `refused_names` as for a player, and its progress on shared achievements and quests. It doesn't list players."],
      ["keys_of", `The ids of this player's events from the last ${daysOf("event_key")} days, so a late retry can be recognized.`],
      ["ledger_of", `The changes to this player's points in the last ${daysOf("ledger")} days. What one action earned on one UTC day is one line.`],
      ["feedback_of", "One message that this player sent you, with its `kind`, `text` and `version`, when it was sent, when you marked it as done, and when it is deleted. `marked` means that the AI check took it for rude or spam. Players can write anything in it, so treat it as private."],
      ["inbox_of", "Messages of this player that haven't ended, up to 20 in a line. `told` has their yes or no to push and to news by push, the texts they turned off, and up to when they read. No file has the address of a device, a time zone or a language, so their games send them again after a restore. `news_taken` has the news whose gift they took. A line about another player and your answer to a message aren't in it."],
      ["save", "One game save of this player: its `slot`, `version`, when it was saved, and `data`, exactly as your game sent it."],
      ["creation", "One level or other creation that a player published, with its `code`, `title`, `tags`, `version` and `content`, exactly as your game sent it. `player` is its maker, by your own id. `state` says whether others see it, and `reason` and `note` why you took it down. `reports` and `reasons` count the reports, and `ends_at` is the day it's deleted. Players can write anything in it, so treat it as untrusted."],
      ["creation_marks_of", "The creations that this player played, liked or reported, by `code`. A report has its `reason` and when it was sent, and `counted` while it counts toward holding the creation."],
      ["friends_of", "Who this player is connected to, by your own ids in `bonds`. Each has a `kind`: `friend`, `asked`, `follow` or `block`, always from this player's side. `takes_requests`, `takes_followers` and `show_online` are the player's own switches, if they're on. A restore never turns `show_online` on. It says who blocked whom, so treat it as private."],
      ["owned_by", "The items that this player owns, in `owned`, and what they wear in `worn`. `earned` marks a single item that also came without a purchase."],
      ["owned_log_of", `How this player's items came and went in the last ${daysOf("ledger")} days.`],
      ["codes_used_of", "The players who redeemed a gift code of this batch, and when."],
      ["purchase", "One purchase of this player at Apple or Google: the key of its `product`, the `store`, what it `gave`, whether it was refunded, and until when a subscription runs. `short` is what a refund could not take back. The `id` is made by us, and nothing in the line opens the purchase at the store. A line without a player is from somebody who was deleted, or a refund of a purchase that never came."],
      ["social_of", "What this player has from invites and groups: `groups` has the group of each kind they're in, and `links` has the invite links that still work, with the `code`, the `data` your game sent, and how often its code was sent in `taken`. Invites to play and recent players aren't in the file, because they end soon."],
      ["came_by", "Who shared the link that this new player joined with, by your own ids: `came_by` shared it and `player` joined. `confirmed_at` is when the new player counted, or `null`. The line goes at `expires_at`."],
      ["referred", "How many new players counted for this player, from their first day on."],
      ["played_of", "The last day this player had a seat in a match, signed up for or played in a tournament, or bought, used or wore an item. It counts as activity, so they are not deleted as inactive."],
      ["sources_of", "Where this player plays, if you send it: each platform and store, such as `windows/steam`, with the first and the last day there. The last day is `null` until an event names it."],
      ["signed_in_of", "How this player signed in at your own server, if you send it: each way in `said`, and since when. `without_sign_in_until` is until when they played without signing in."],
      ["ratings_of", "This player's rating on each ladder, with the number of matches and how often the games disagreed. No file has the matches themselves."],
      ["cup", "One time that a tournament ran: the key of its `tournament`, its `settings` as they were, when it started and ended, and its `state`. `entrants` has the players by your own ids, with the `score`, the `fee`, and whether the fee or the prize was `paid`. `matches` has each match with `won`: 1 for `a`, 2 for `b`, 3 for a draw and 0 for nobody. A `0` in place of a player is somebody who was deleted. The line goes 90 days after the end."],
      ["warning", "A streak that this player could lose: when your copy checks it next in `at`, and the player's day or week that it's about in `day`. If the player hasn't played by then, it sends the webhook."],
    ],
  ],
  [
    "The app as a whole",
    "whole",
    [
      ["shared", "The players' combined progress on an achievement or a quest that everyone shares."],
      ["everyone_counter", "A counter that all players share."],
      ["experiment", "One A/B test on live config: its settings, its days, what it came to in `result`, and the counts of each day in `days`, where variant 0 is `a`. It never says who was in which variant."],
      ["trial", "How many times a rule on trial would have run."],
      ["flow", "How much of a currency was given out and how much was spent or taken on one day, by source."],
      ["usage", "What the app used on one day, such as events and rows, with the number of active and new players."],
      ["visits", "How many browsers that said yes came for the first time on one day, and how many of them for the first time that month."],
      ["opens", "How many times the game was opened on one day, by country, platform and store."],
      ["source_day", "What happened on one day on one platform and store, such as `windows/steam`: the number of players, how many were new there, how many had their first day in the game, how many came for the first time that week and that month, and each action with how often it was sent and the sum of its amounts. It names no player."],
      ["key_use", "How many reads, lists, writes and deletions one secret key made on one day, and how many calls it had no right to make (`refused`). The key is named by its first characters."],
      ["webhook", "A webhook's address and events, without its secret."],
      ["rules_module", "The module that your copy runs, which judges matches or runs module rooms: its code, and when you uploaded it."],
      ["message", "A webhook message that was sent or is waiting, with its content."],
      ["news", "One news for your players: its texts in `look`, its gift, when it starts and ends, whether it's a draft, and how many players took the gift."],
    ],
  ],
];

const SCRIPT = `#!/bin/sh
# Fetches everything in the studio into ~/scoreroost, as one file with the date in its name.
set -eu
umask 077
folder="$HOME/scoreroost"
file="$folder/$(date -u +%Y-%m-%d).ndjson"
printf 'Authorization: Bearer %s\\n' "$(cat "$folder/export-key")" |
  curl --fail --silent --show-error --header @- --output "$file.part" ${APP}/v1/studio/export
# If the download was cut off, the last line is different and the file keeps the name .part.
tail -n 1 "$file.part" | grep -q '^{"complete":' || { echo "The export is incomplete: $file.part" >&2; exit 1; }
mv "$file.part" "$file"
`;

export const yourData: Page = {
  path: "/docs/your-data",
  nav: "Export your data",
  title: "Export your players and scores | ScoreRoost docs",
  description: "Download all your players, scores and boards as one JSON Lines file, load it into SQLite, or fetch a fresh export every week with a script.",
  body: (
    <>
      <h1>Export your players and scores</h1>
      <p>Download everything in your studio as one file: every app with its boards, players, scores and passkeys. Each line is a JSON object, so you can load it into a database of your own.</p>
      <p>In your copy, an owner or an admin opens “Your data” in the studio's Settings and presses “Export the studio”. To export a single app, open “Data and deletion” in that app's Settings. If you signed in more than 10 minutes ago, you sign in again first, because the file has every player in it.</p>
      <p>Each export is listed under Changes with the person or the export key that fetched it.</p>
      <Code what="The start and the end of a file">{[
        { studio: { format: 1, id: "Kd81nQ0zPwX4mB7c", name: "Night Owl", made_at: "2026-12-22T18:31:00.000Z", sign_in: { google: [], apple: [], play_games: [], steam: [] } } },
        { app: { id: "Tz5rVb2LkQ9sWc3n", name: "Sky Hopper", test_of: null } },
        { board: { key: "high-score", title: "High score", mode: "best" } },
        { complete: { apps: 1, players: 1204, lines: 2411 } },
      ].map((line) => JSON.stringify(line)).join("\n")}</Code>
      <p>The file has your player ids, public names, messages from and to players, friends and blocks, game saves, purchases and what players built in it. Protect it like your own database, and delete old files when you delete a player.</p>

      <h2 id="lines">File format</h2>
      <p>The first field in each line tells you what kind of line it is. Later versions can add fields and kinds, so skip any you don't know.</p>
      {KINDS.map(([title, id, lines]) => (
        <section key={id} aria-labelledby={`lines-${id}`}>
          <h3 id={`lines-${id}`}>{title}</h3>
          <dl className="fields">
            {lines.map(([kind, about]) => (
              <div key={kind}>
                <dt>
                  <code>{kind}</code>
                </dt>
                <dd>
                  <T>{about}</T>
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
      <p>The file doesn't include secret keys, public keys, signing keys, webhook secrets, player secrets, the keys for Google Play, Steam and push, crash reports, matches, <a href="/docs/module-rooms">module rooms</a>, invites to play, who played with whom, scores that still <a href="/docs/no-server#proofs">wait for your server</a>, logos, icons, banners, the people in the studio or the list of recent events. It also leaves out marks on unusual scores, reports of names, run codes and SteamIDs. <code>GET /v1/players/:id</code> with a full key has those for one player.</p>

      <h2 id="csv">Export a leaderboard as CSV</h2>
      <p>In your copy, an owner or an admin opens a board and presses “Save this list as CSV”. You get the period and the segment that the page is showing.</p>
      <Code what="weekly-2026-12-21.csv">{`period,place,player,score,tiebreak,segment,time,hidden
2026-12-21,1,u_1001,4180,0,PT,2026-12-22T18:31:00.000Z,
2026-12-21,2,u_1002,3950,0,DE,2026-12-22T09:12:40.000Z,public
2026-12-21,,u_1003,9000,0,PT,2026-12-21T23:59:59.000Z,everyone`}</Code>
      <p>
        <code>hidden</code> says who a player is hidden from, by you or by the player. Players hidden from everyone come last and have no place. If player names are on, there are two more columns at the end, <code>name</code> and its number <code>tag</code>.
      </p>
      <p>
        Text that starts with <code>=</code>, <code>+</code>, <code>-</code> or <code>@</code> gets a <code>'</code> in front, so a spreadsheet doesn't treat it as a formula. Numbers are left alone. A large board is read in parts, so a score that arrives during the export can be missing or appear twice.
      </p>

      <h2 id="events-csv">Export the last events as CSV</h2>
      <p>In your copy, an owner or an admin can save the events on the Events page as a file. It has one line for each score and each action, with the newest event first.</p>
      <Code what="events-last-7-days-2026-12-22.csv">{`event,received_at,occurred_at,key,player,kind,name,period,result,reason,score,tiebreak,amount,segment
812,2026-12-22T18:31:02.000Z,2026-12-22T18:31:00.000Z,daily-1001,u_1001,board,daily,2026-12-22,counted,,285,,,PT
812,2026-12-22T18:31:02.000Z,2026-12-22T18:31:00.000Z,daily-1001,u_1001,action,puzzle_done,,,,,,1,PT
811,2026-12-22T18:30:11.000Z,,,,event,dayly,,refused,unknown_board,,,,`}</Code>
      <p>
        Lines with the same <code>event</code> number belong to one event. A <code>kind</code> of <code>event</code> means that the whole event was refused. That line has no player, and <code>name</code> is the board that caused it, if there was one.
      </p>
      <p>
        A <code>kind</code> of <code>call</code> is another call that counts as an event, such as an import or a new look. <code>name</code> says which one, and <code>amount</code> how many events it counted as. <code>deleted</code> is what is left of an event whose player was deleted, and <code>name</code> as a kind means that the event counted but the name in it was refused.
      </p>
      <p>
        This isn't a full history. ScoreRoost keeps the last 100 events that counted, the last 100 with something refused and the last 100 other calls, for {daysOf("event_log")} days. Scores that a game sends without a server aren't in it, so export the board for those. Your own server sent all the other events, so keep them there if you need every one. The file has your player ids in it, so protect it like your own database.
      </p>

      <h2 id="actions-csv">Export daily action counts as CSV</h2>
      <p>On the Analytics page, anyone in the studio can save how often each action was done on each day. You can go back up to {daysOf("usage_day")} days, and there are no players in the file.</p>
      <Code what="actions-30-days-2026-12-22.csv">{`day,action,times,amount
2026-12-21,puzzle_done,1840,1840
2026-12-21,dragon_slain,96,412
2026-12-22,puzzle_done,1204,1204`}</Code>
      <p>
        <code>times</code> is how often your events had the action, and <code>amount</code> is the sum of its amounts. Each day has up to 100 actions by name, and the rest are added up as <code>(others)</code>. A day without any actions has no line.
      </p>

      <h2 id="segment-csv">Export the players in a segment as CSV</h2>
      <p>In your copy, an owner or an admin can see who is in a player segment, search it by name, and save it as a file. Players who said no to segments aren't in it.</p>
      <Code what="away-2026-12-22.csv">{`player,last_day
u_1001,2026-12-06
u_1002,2026-12-01`}</Code>
      <p>
        <code>last_day</code> is the last day on which the player did something, and it's empty if there is none. The file has your player ids in it, and it puts people into a group by what they did. Delete it once you've used it. On your server, <Ref id="segment-players">the API returns the same list</Ref>.
      </p>

      <h2 id="load">Load it into a database</h2>
      <p>This script loads the file into a new SQLite database. It loads the whole file or nothing at all.</p>
      <Code what="load.mjs">{LOADER}</Code>
      <Code what="Your terminal">{"node load.mjs export.ndjson players.db"}</Code>
      <p>
        You get the tables <code>apps</code>, <code>boards</code>, <code>players</code>, <code>scores</code> and <code>passkeys</code>. Every other line is stored unchanged in <code>lines</code>. The rest of what a player has, such as streaks and balances, is JSON in the <code>data</code> column of <code>players</code>.
      </p>

      <h2 id="passkeys">Passkeys</h2>
      <p>
        A passkey belongs to your game's domain, which you find in <code>domain</code>. Browsers offer it on that domain and its subdomains.
      </p>
      <ul className="points">
        <li>The file has each passkey's public key. The private key stays with the player, on their device or in their password manager.</li>
        <li>
          With the public key, your own server on the same domain can verify a sign-in. <code>key</code> is SPKI in base64url, and <code>id</code> is the credential id.
        </li>
        <li>
          The browser sends a user handle when a player signs in. It's the passkey's <code>handle</code>, or the player's if the passkey has none. The script stores it in <code>user_handle</code>.
        </li>
        <li>If you move to a different domain, players have to create new passkeys.</li>
      </ul>

      <h2 id="signed-in">Players who sign in</h2>
      <p>
        A player who signed in with Google, Apple, Game Center, Play Games, Steam or a code by email has an id that starts with <code>pl_</code>. Your copy makes it from the studio, the provider and the player's account there, with its secret <code>PLAYER_HASH_KEY</code>. The file has that id, and no email address or account id. A sign-in that a player joined later has an id like it, in <code>sign_ins</code>.
      </p>
      <p>
        So without that key, another server can't tell which player is signing in. A copy that you set up from a terminal has the key in <code>secrets.env</code>. Keep that line safe along with your exports, and never put it in the export file or in your game. A copy from the deploy button only has it as a secret of its Worker, and Cloudflare doesn't show a secret again.
      </p>
      <p>
        If you write your own server, the function <code>signedInId</code> in the ScoreRoost code has the exact steps. We haven't tried to move signed-in players to another server.
      </p>

      <h2 id="weekly">Export automatically every week</h2>
      <p>
        An export key can fetch this file and nothing else. The owner creates one in the studio's Settings. A studio can have up to {LIMITS.copyKeys}, so you can replace one without a gap.
      </p>
      <p>
        Save the key in <code>~/scoreroost/export-key</code>, where only you can read it. Then save this script next to it:
      </p>
      <Code what="export.sh">{SCRIPT}</Code>
      <p>This cron line runs it every Monday at 4:17:</p>
      <Code what="crontab">{'17 4 * * 1 /bin/sh "$HOME/scoreroost/export.sh"'}</Code>
      <ul className="points">
        <li>
          You can export a studio with export keys up to {LIMITS.copiesADay} times a day. After that you get <Err of="too_many_copies" /> until midnight UTC. When your studio or the whole copy reaches a <a href="/docs/limits#day">spending limit</a> for reads, also of the main database, an export gets <Err of="over_budget" />.
        </li>
        <li>Anyone with the key can fetch all your players. An owner or an admin can stop it at any time, and can see when it was last used.</li>
        <li>The key stops working when the studio gets a new owner, who then has to create a new one.</li>
        <li>You can still export a studio that is closing.</li>
      </ul>
      <p>
        The script uses <Ref id="export-studio">the studio export call</Ref>.
      </p>
    </>
  ),
};
