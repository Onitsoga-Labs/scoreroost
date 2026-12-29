# Restore

How to get data back. There are two tools: our own copies, and Cloudflare's history.

## Which one

| What happened | Use |
|---|---|
| One app has wrong data, and last night's copy is good enough | Our copy |
| One app has wrong data, and you must lose only minutes | A chosen minute, on the app's page of the desk. Never tried on real Cloudflare |
| The fault is older than 30 days, or than the oldest copy that is left | Nothing. We keep nothing that old |
| D1 has wrong data | D1 Time Travel |
| D1 is gone | Undelete within 7 days. After that, the control copy |

## What our copies hold

- Every night, each app that changed: `apps/<id>/<date>.jsonl`. An app without changes gets a copy each week. The daily clean-up alone is no change. A restore is one.
- An app's copy holds boards with their open periods, players, entries, streaks with their warnings, points, goals, counters, rules, player segments, live config, leagues with tiers and seats, teams with their members and parts, webhooks with their messages (the news of a deletion only while it waits), the code of the module that judges matches, event keys and daily usage. It also holds the inbox of players without answers and without lines that name another player, their choices about push and news, news, items with their history, gift codes as keyed hashes, purchases, groups without those that end (copies from before `forget_days` was turned on still have them), open invite links with their codes, who came by a link, ratings, tournaments with their players, A/B tests, and creations with their content and marks. It does not hold the event log, any code for a sign-in, a move or a recovery, any secret, any name of a player or a team, or any message of a player to the developer. It has no device for push, no time zone or language of a player, no crash report, no match, no invite to play and no recent player. It has no team that a player left behind for others, none of the developer's either, and no search for a match over days. The game saves them again, and the developer's server saves its own again. It does hold which players and teams may have no name, and which players may send no message. For 60 days it also holds who was merged into whom (`merged_of`), as codes made from their ids with `PLAYER_HASH_KEY`, and with the choices of that merge. So no file has the id of a guest beside the account. Cloudflare's history of the database can keep a removed name, or a group that ended, for up to 30 days.
- Every night, the accounts and apps of D1: `database/<date>.json`. The spending limits of the copy, the studios and the apps are in it, and the use of each day.
- One copy a day. A backup that you start by hand never replaces the copy of the same day.
- An app that is being restored is not copied, also not after a restore that stopped half way, when the app is suspended.
- No copy holds a module room (section 7bb of the spec). A restore ends every one, and results that still wait are lost. Tell the developer, and their server makes new rooms.
- No copy holds a picture file. D1 and its copy hold the rows, and a picture whose file is missing shows as the default.
- A copy goes on its 30th day. The newest copy of an app stays, also when newer ones fail. So does the `before-restore` copy of a restore that has not finished, for 60 days. After that no copy of the app can be restored any more.
- As a second guard you can add a lifecycle rule in R2 that deletes every file in the backups bucket after 60 days. ScoreRoost does not add one by itself.
- **When the file storage is at its limit, an app can have fewer copies.** The largest apps lose their oldest nightly copies first. The newest 7 of each app stay. The owner of the copy can choose 1 to 30 on the desk, or turn this off. When that is not enough, the largest apps get no new copy, and a mail goes out. The desk says which apps it touched.
- That never takes a copy of D1, a `before-restore` copy, or a copy of an app that is suspended or being restored.
- A copy of a chosen minute (`at-...`) counts as neither a nightly one nor one from before a restore. It holds the same as a nightly one.
- When a chosen copy went away before the app was emptied, the restore stops and changes nothing.
- All copies are in R2, in the EU. The job `backup` starts at 03:30 UTC. It runs again each hour until 08:30, and goes on with what is left. It copies D1 first, then the apps whose newest copy is the oldest.

## Restore one app from our copy

1. Find when the fault started.
2. Open the app on `/ops`. Look at its backups.
3. Choose the newest copy from before the fault. Each copy was made between 03:30 and 09:00 UTC on its date.
4. Press Restore. Keep the page open. While it loads, the app is closed, and its server gets "try again later" (503).
5. Check that the app is live again. An app that you suspended before stays suspended.
6. Look at one board and one player.
7. Ask the developer to send again what happened after the copy. The same event key counts once.
8. Results older than 7 days go through the import.

What the restore does for you:

- It reads the whole copy first. A damaged copy is refused, and the app stays as it was.
- It saves the present state first, as `before-restore-<time>`. That copy says what is closed now. The rules for it are in one file, `worker/restore-rules.ts`. A new feature adds its rule there.
- It keeps today's deleted list. Players on it do not come back.
- It brings back handles, the order of players, and places.
- It keeps what the app used, also what games without a server used of their share. The rows that the restore writes do not count against the day.
- The address of the privacy notice stays as it is now. An empty app takes it from the copy. Unique visitors are on only if they are on now.
- Names of players and teams stay as they are now, with their number, their reservation, the wait between two changes, the names that were refused and those that wait for the AI check. No copy has a name: they wait inside the app, as the messages of players do. A name that was removed or changed since the copy stays so. A player or a team that is not in the app after the restore has none.
- Names are on only if they are on now, and their settings stay as they are now. An empty app takes the settings from the copy, and no name. Who deleted the account and came back still waits until 7 days after the deletion.
- The switches of the AI checks stay as they are now, and an empty app starts with them off. Their own wording (`check_config`) stays as it is now too, also when it is ours now. An app that was lost gets the wording of the copy, because words turn nothing on. The wording for uploads is in the copy of the database, with the other settings of the desk.
- Players who became one after the copy become one again, by a merge of the server or by a sign-in in the game. Each merge runs again in the order of then, with the choices of then, on the results of the copy. So the account gets what the guest had in the copy, and the guest stays gone. What either of them did after the copy is lost, as for everybody. No webhook goes out a second time, and a merge never counts twice, also after a second try.
- An account that was made after the copy comes back when a guest of the copy went into it, or when it has a sign-in. So a player who signed in since then can go on with the secret in their game. They have no results until the developer sends them again.
- The same id can play again after a merge, and be merged once more. The restore goes by the one of them who is in the copy, and runs every merge since then. Who was deleted by themself in between stays away, and what they did goes to nobody.
- Who was deleted after a merge stays deleted, with everything that the guest had. That also holds for a deletion while the restore runs.
- When a player between two others is not in the copy, the guest goes to the last one, with the choices of the last merge. Nothing is added then, unless that merge said so.
- Marks of either side count, those of the copy and those of now. So an account can come back hidden or without a name when its guest was so in the copy.
- A player who was hidden after the copy stays hidden, from everyone when the copy or now says so. One who is shown again since the copy is hidden again. The same holds for a player who hid themself from public boards: that mark comes back too, and only the player can take it back. One whose data is restricted, now or in the copy, stays restricted.
- A player who was hidden from everyone after the copy also sits apart in the leagues again.
- News of a deletion (`player.deleted`) that still waited for a webhook goes out after the restore. All other webhook messages made since the copy are lost.
- Secrets of a player that were ended stay ended. The higher number of the copy and of now counts.
- How long inactive players, messages, the history of points and items and the log stay is as it is now, not as in the copy. Only an empty app takes it from the copy.
- A name that was stopped after the copy stays stopped. So are the messages of a player who was stopped.
- All of this also holds for a player without a sign-in who first came after the copy: a stopped name, stopped messages, a no to player segments, invites, recent players or groups, a stop as a maker, hiding and a restriction. That player comes back with these marks and nothing else, and goes after the quiet days like everybody.
- A player who said no to player segments, invites, the list of recent players or groups after the copy keeps the no. A maker who was stopped stays stopped. One who took it back after the copy has the no again, until they take it back once more.
- Player segments come from the copy. One is on only if it is on now. A value of live config for a segment that the copy does not have loses that part, and everybody gets the default. No size comes back, so count again.
- What players wrote to the developer is in no copy. The restore reads the messages that stand now, and puts them back when the players are loaded. One that was deleted does not come back. One of a player who does not come back goes. Each message keeps its key, so when the developer sends it again it counts once. The switch for messages is on only if it is on now.
- Game saves come from the copy. One that was deleted after the copy does not come back, also when its slot was used again. So it is when all saves were deleted at once after the copy, or ended because saves were off, also when saves are on again. The setting for saves stays as it is now. When saves are off, those that came back go on the date that was set, or 30 days after the restore. A device with a newer save than the copy gets `save_conflict`, and the player chooses.
- What players built (creations) stands as it is now, not as in the copy. So no title, no content and no taken-down level comes back that somebody changed or took away since. One that is only in the copy waits until a person says yes again, and one that was deleted stays away. One whose maker is not in the copy goes. What players played, liked and reported comes from the copy, so what they did since is lost. Only an empty app takes all of them from the copy as they are there, and then each change and each decision since the copy is lost.
- Codes by email and the settings of the sign-in page (`sign_in`) stay as they are now, also when the copy had them on. In an app that lost everything they are off, and somebody has to set them again. A code that was on its way does not work any more, so the player asks for a new one. So does a code that takes a player from the browser back into the game: no copy has one, and `returns` stays as it is now. The sign-in page (`/play/<public key>`) reads the settings of today too. While the app is restored it says that it is closed, and its page for a deletion opens and asks to try again later. The last use of a joined email sign-in comes back with the player.
- Online status: every connection closes when the restore starts. The app's setting is the one of now, and off if it was turned off since. `show_online` is off for every player, and each one has to turn it on again.
- What players bought at Apple or Google stays as it is now. A purchase from after the copy gives again what it gave, also to a player who came later. One that was refunded since is taken back. A purchase that the copy has gives nothing twice.
- Friends, followers, blocks and the two switches of each player are as they are now, not as in the copy. So no block, no removed friend, no removed follower and no switch that was turned off is undone. They come from the copy `before-restore-<time>`, also on a second try after a first that stopped half way. Only an empty app takes them from the copy, with the setting, and never one made for children. Open requests and codes do not come back. The setting is the one of now, not that of the copy. A player of a block who is in no copy comes back with the block and nothing else.
- Groups and invite links are as they are now too, so a link that was taken back stays gone. Who came by a link and how many counted come from the copy, as the progress that they earned, so a reward that the restore took back can come again. Invites to play and recent players come from nowhere: they start empty.
- It pays the prizes of each period that was open in the copy and has closed since. The ledger dates them to when they were due. No second `period.closed` goes out, and no `level.up` for these prizes.
- It pays only when everything is loaded. Players on the deleted list get nothing. A period that was paid in the copy is not paid again.
- A board comes back public only if it is public now. A board that was closed after the copy stays closed. The board's own page stays off when it is off now.
- A counter that all players share comes back public only if it is public and on now. Its number comes from the copy.
- A league comes back public only if it is public and on now.
- A board for the last 24 hours or 7 days comes back with the scores that are still inside that time. What left the list since the copy stays out. So after a restore of last night's copy, a 24-hour board can be almost empty until players play again.
- A board with `unchecked` comes back open only if games may write to it now. So one that was archived since stays archived. A streak or an achievement with `unchecked` comes back on only if it has the mark and is on now. Otherwise it is off, and players keep what they have.
- Scores that wait for a yes (`proof`) are in no copy, so they are gone after a restore, and their `score.waiting` messages too. A board that waits for a yes now still does after the restore, when it has `unchecked` in the copy. In an app made for children `proof` comes back off, and so does `unusual`.
- The signing keys of a game are those of now, so a version that was ended stays ended. A board that needs signatures now still needs them after the restore, when it has `unchecked` in the copy. An app that never had a signing key, because it lost everything, takes the versions of the copy. No copy has a key: it is worked out from `PLAYER_HASH_KEY`, the id of the app and the version. So an app with another id, or in another Cloudflare account, has other keys, and its game needs a new build.
- Actions from or for another game stay off when they were turned off. An app that was taken off `studio_from` stays off it. A rule that sends to another app comes back turned off, unless it is on now and sends there.
- The counts of what each secret key did stay, also of its refused calls, with the higher number of the copy and of now.
- Where each player plays comes from the copy, so a platform that was named since is gone until the next event names it. In an app made for children nothing of it comes back. The counts by platform and store stay, with the higher number of the copy and of now.
- The settings of the newer parts stay as they are now: `messages`, `languages`, `invites`, `invite_links`, `player_cards`, `recent_players`, `item_use`, `purchases`, `crashes`, `game_versions` and `creations`. So do the kinds of groups. One with `forget_days` comes back empty, also from an older copy that has its values, and players choose again. Items and products come from the copy, as what players own does.
- Kinds of matches, ladders, tournaments and templates come from the copy. Each one is on only if it is on now.
- Messages in the inbox, news, and the choices about push and news stay as they are now. Answers to players and messages that name another player are in no copy, so they are lost. Which gifts of news were taken comes from the copy. Devices, time zones and languages are gone until each game sends them again.
- Gift codes: a batch that was deleted since the copy stays gone. The code, the limit and the end of a batch are those of now, and what it gives comes from the copy. A code that was used in the copy or now stays used.
- Ratings and tournaments come from the copy. A tournament that was open or running in the copy is cancelled with the reason `restored`, and its fees go back. No match comes back.
- Live config stays as it is now. No value of the copy comes back, also not one that was changed since: the old value may have held a secret by mistake, and everybody could read it again. If a value of now is wrong, its developer corrects it by hand.

**After a second try** all of this holds too. A file `before-restore-<time>.unfinished` in the bucket says that a restore emptied the app and did not finish. The next try goes by the copy of that name and makes no new one. The file holds the ids of the webhooks that somebody removed in the meantime, so they stay removed. The file goes when a restore finishes. Never remove it by hand. On an app that is live it counts for nothing.

**When the page is closed, or the connection breaks:** the restore goes on for a short time, and then Cloudflare can end it. The job `restores` runs 7 minutes after each hour. It takes up a restore that stopped, from the beginning and with the same copy. It does this for 6 hours after you pressed Restore. When the app is still closed after that, press Restore again.

**Two restores of one app:** the second one takes over. The first one stops at its next step and changes nothing more.

**The messages of players wait inside the app** while it is emptied and loaded, because no copy may hold them. They are there for the second try too. When the app's object is lost, they are lost.

**Names wait inside the app** in the same way, in pieces, and come back at the very end. Until then the app is closed. When the app's object is lost, they are lost.

**The SteamIDs of players wait inside the app** in the same way, with the scores that still have to come off Steam. No copy has them. A player who is not in the app after the restore loses the link, and we ask Steam to take their scores off. Who signed in with Steam after the copy is there, so the link stays, and their scores come off because they have none. What a board or a goal sends to Steam comes back only when it sends the same now. After the restore the alarm compares every linked player with what Steam has, and sends the difference. So a score that is lower in the copy gets lower on Steam too.

**When the app was empty before the first try,** as when its object was lost, nothing says what was closed since the copy:

- All boards come back closed to the public. Tell the developer to open them again. Until then a game that reads with a public key gets "no such board". Boards with `unchecked` come back archived.
- Names, platforms, unique visitors, online status and messages of players are off, and no counter or league is public. The developer turns them on again.
- Every name is lost. The developer's server sends them again, or players choose them again. The first who takes a name shows without a number.
- Merges from after the copy are lost. A guest of the copy is there again beside the account, with what they had then. The developer's server sends each merge again.
- A name that was stopped since the copy is allowed again, so ask the developer to check.
- All player segments are off, `studio_from` is empty, and each rule that sends to another app is off. The developer turns them on again. In an app made for children they stay off.
- A no to player segments that came after the copy is lost, and so is a no to public boards. Ask the developer to send each one again. In a game where the player says it, the game has to send it again. So is hiding a player, a restriction, and the end of a player's secrets: a stolen one works again.
- Purchases are those of the copy. One from after the copy is lost here, but the store still has it: when the game or the server sends it again, it counts. A refund from after the copy is lost too, and Google's list brings back those of the last 30 days only when nobody asked for them since.
- Friends, followers, blocks and the switches of players are those of the copy. A block, a removal and a switch that was turned off since the copy are lost. Tell the developer, so that players can block again. Friends made since are lost too.
- A no to push, to news or to single texts from after the copy is lost, so the player's yes from the copy stands again. Devices are in no copy, but a game that reads that yes sends its device again, and it rings. Ask the developer to send each no again, or to let the game ask the players again.
- Groups and invite links are those of the copy. A link that was taken back since the copy works again until its end.
- No player is linked with Steam any more, and no board or goal sends anything there. The page can still say that the app is connected, because that is in the database. Nothing is sent and nothing comes off then. Disconnect the app and connect it again. Scores that were on Steam stay there. The developer can clear a leaderboard in Steamworks. Players say yes again.
- Saves that were all deleted at once since the copy come back. Saves are off, so they go 30 days after the restore. The developer can delete them sooner.
- The versions of the signing keys are those of the copy. One that was ended since works again, so the developer ends it once more. One that was made since does not work, so a build with it gets `signature_wrong` until the developer makes that version again: the same number gives the same key.
- The webhooks come from the copy and are turned off, because one of them may have been removed since. The developer turns each one on again.
- The module that judges matches (`rules_module`) is the one of now, not of the copy. One that was removed since stays away. Only an app that lost everything gets the one of the copy. Matches are in no copy, so none goes on.
- Old results that a board no longer keeps (`keep_periods`) come back with the copy and go again at the next clean-up. The number of today counts. To get results back after a mistake, set it to `null` first, then restore.
- The settings and the lists of the newer parts come from the copy as they were. In an app made for children the settings stay off, and so do its groups, matches, ladders, tournaments and templates.
- Live config comes from the copy, but only when nothing at all is set up now: no board, no rule, no webhook and no setting. Tell the developer to look at each value, because one of them may have been removed or replaced since.

These things stay wrong:

- An entry that was removed after the copy comes back, and a look that was corrected since is the old one again. Nothing keeps a list of them. Ask the developer to remove and correct them again.
- The rules, the limits and `archived` of a board come back as the copy had them, such as a `most` that was lowered since. Only an `unchecked` board that was archived since stays archived, and one that needs signatures or a yes (`signed`, `proof`) still needs them. Check them, and set them again.
- After a restore of one app, its spending limits stay as they are now. After a restore of the database they are as the copy had them. Check them. What is full is worked out again within the hour.
- The stop of a name is lost for a team that was made after the copy. A name that was allowed again since is stopped again.
- The number of players of that day and month can be too high. So can it be after a merge that ran again, by one for each guest of that month. Players who come back count again. Those who first came after the copy count as new once more. Opens and unique visitors stay as they are now, and a day that is missing comes from the copy.
- A merge that is older than 60 days is not known. Its guest stays gone when they are on the deleted list, and the player then lacks what the guest brought. Ask the developer to import those results.
- A merge that happened while the copy was written, a matter of seconds, can be in the copy by half. Choose the copy of the night before when that matters.
- Recovery codes of players stop working, because no copy holds a code. Their games must make new ones.
- No player has a yes to the other games of their studio any more. They may have taken it back after the copy. The developer's server sends each yes again.
- A sign-in that was removed since the copy stays removed. When the app has no players at all now, nothing says what was removed, and the sign-ins of the copy count. Then ask the developer to remove them again.
- A passkey that was removed after the copy signs its player in again, such as that of a stolen phone. Tell the developer the date and time of the copy, and ask them to remove again each passkey that was removed since then.
- The prizes of a period that closed since the copy go by the places in the copy, without the players who were deleted since. Results that the developer sends again later change the board, but not the prizes. The developer corrects a balance with the points call. A copy without a line `open_period` for a period pays nothing for it. Then the developer gives those prizes.
- A team that was deleted since the copy comes back without a name, and a member who left since is in it again. Ask the developer to delete the team or remove the member again.
- Messages of players that waited for the AI check are not checked any more. They stay, without a mark.
- Small counts of the day start again: messages of guests, the pace of saves, and the Steam calls of a player who said no.
- Crash reports are in no copy, so a restore takes them away. A crash that was marked as fixed or ignored is new again when it comes, and `crash.opened` can go out once more.
- A/B tests are those of now, with their counts and results. One that was planned or ran has ended after the restore, without a result, and `experiment.ended` goes out with `stopped: restore`. Live config keeps the values of now. Only an empty app takes the tests from the copy, and not when it is made for children.

**It refuses the copy:** a line does not fit. The app is as it was. Choose another copy, or run the version of the code that made it.

**It stops before it emptied the app:** it could not save the present state, or another restore began. The app stays closed, so suspend it and set it live again. When the desk refuses to set it live, the app was emptied: press Restore again.

**It failed half way:** wait for the job `restores`, or press Restore again. The app stays closed until one run finishes. No prize, message of a period or streak warning goes out before that. The desk refuses to set it live until then. It also refuses while the test app of the app is in this state. A period that closes between the two tries pays its prizes, but its `period.closed` is lost.

**A `period.closed` can also be lost** when its period ended before the restore began and the message had not gone out yet. So it is when the app's object was gone. Tell the developer which periods ended in that time.

**News of a deletion can be lost** when the player was deleted after `before-restore-<time>` was saved and before the app was emptied. The player stays deleted. Compare the deleted players of that time with the developer.

**The sums per currency can count a prize twice** when the live app paid it in the seconds in which its copy was made. Balances and the ledger are right.

**It was the wrong copy:** restore the oldest `before-restore` copy of that day. It holds the state before your first try. What is closed at that moment stays closed, so a public board that the wrong copy did not have comes back closed.

**It refuses an old copy:** a copy older than 60 days has no deleted list. Do not work around this.

## One app, back to a chosen minute

Cloudflare keeps 30 days of each app's database, and can put it back to about any minute. The desk uses that to make a copy of the minute. Then it restores the app from that copy, with all the rules above.

**This was never tried on real Cloudflare.** It cannot run on your own computer. The tests use a stand-in for the history (`test/history.ts`). Try it first with an app that nobody needs: see "The first time" below.

1. Find the last minute before the fault.
2. Open the app on `/ops` and go to Backups. Choose the minute under "Go back to a minute". The field is in your time zone, and the line above it says the same minute in UTC.
3. Press "Restore this minute" and type the name of the app. Keep the page open.
4. Go on with step 5 of "Restore one app from our copy".

What it does, in this order:

1. It asks Cloudflare for the minute. When there is no history, or the minute is no good, it stops here and nothing changed.
2. It closes the app and writes a mark into D1: the column `rewound_json` of `app`. The mark holds the way back to now.
3. The app's object starts again at that minute. There it takes no change, runs no timer and sends nothing. Until the run marks it, it asks D1 for the mark before its first change. Without an answer it changes nothing.
4. It saves the copy `at-<date>T<hour>-<minute>Z`. That copy is then in the list of backups, for 30 days after its minute at most.
5. The object starts again, as it is now, and the mark goes. The app stays closed. The audit gets the line `app.minute` with both times.
6. The restore from the copy begins. It saves the app of now first, as each restore does.

What you can count on:

- What was deleted, closed or refused since that minute stays so. The app of now says it, as in each restore.
- Names stay as they are now, and players who became one since that minute become one again, as in each restore.
- A board for the last 24 hours or 7 days shows what is still inside that time now, and not what it showed at that minute.
- Scores that waited for a yes at that minute are not in the copy, and those that wait now are gone after the restore. Tell the developer.
- The signing keys of a game are those of now.
- A suspended app stays suspended. A deletion of a player is told to try again later while the app is away.
- While the app is away, its studio can open the page of the app, change nothing in it and read no player. A key can be stopped, and the app can be deleted.
- When something breaks on the way, the app comes back to now, and nothing changed. The desk shows an error.
- When the run dies, the app stays closed. The job `restores` brings it back, 10 minutes after the last sign of life or later, each hour, without an end. For 6 hours it also goes on with the restore. You can press Restore again at once: the new run takes over.
- One gap stays, for a suspended app only. When the run dies after the app is back and before the restore emptied it, the job does not see it. The copy of the minute is in the list then: press Restore on it.
- The nightly backup leaves the app out while it is away.
- After a restore to a minute, deleted data may stay in Cloudflare's history until 30 days after that restore. Not checked yet.

Which minutes do not work: one that is not over, one before the app was created, one older than 30 days, and one in which the app was itself being restored or away, or that is less than 2 minutes after that. The desk says so, and nothing changes.

### The first time on real Cloudflare

Take a test app that nobody needs. Send some scores, wait 5 minutes, send others, and go back to the minute between them. Then look at these:

1. The scores of before are there, and those of after are not. The minute is only about right, so leave some minutes between.
2. The app is live, and `SELECT rewound_json FROM app WHERE id = '<app>'` gives NULL.
3. The list of backups has the `at-` copy and a new `before-restore` copy. Restore the second one: all scores are back. That shows that the way back to now lost nothing.
4. The next timer on the app's page is not empty. Cloudflare does not say if the alarm goes back too, so the code sets it again.
5. Errors and jobs has no `restore_failed` and no `alarm_failed` of this app. Cloudflare's log shows an object that was ended twice. That is right.
6. Delete a player before you go back. Then find out how long Cloudflare's history can still give that player back, and correct the line above.

### It does not come back

The app stays closed and says "Loading a backup". Nothing is lost, as long as the mark is there and is younger than 30 days.

1. Look at the error of the job `restores` on `/ops`. Run the job again.
2. Do not clear `rewound_json` by hand. Without it nobody knows the way back, and the app would open in the past.
3. Do not use D1 Time Travel while an app is away. It can take the mark away.
4. When the job fails for a day, use Cloudflare's own help. The mark holds the bookmark of now in `back`.

## D1 has wrong data

0. Look at Apps on `/ops`. While one is loading a backup, wait: its way back to now can stand in D1 only.
1. Open Settings on `/ops` and turn off "Warn and delete studios without an owner" (`studio_moves`). Else the daily job at 03:15 UTC can delete a studio by an old date. Do not restore close to that time.
2. Read Cloudflare's page "D1 Time Travel". It keeps 30 days on Workers Paid, 7 on Free.
3. Ask the owner first. A restore replaces the whole database.
   In a copy from the deploy button, give the secret `SETUP_PASSWORD` a new value first, or delete it. The database knows that the old one was used, and a restore can lose that.
   Right after it, and before 03:15 UTC, run `UPDATE last_sign_in SET warned = NULL`. The restore brings back the old warning of somebody who signed in after it, and the daily job `logins` would delete them. After this line everybody hears it again and has 30 days.
4. After it, open Settings on `/ops` again and turn off "Warn and delete studios without an owner" once more. The restore also brought back the old setting.
5. Revoke again each key that was revoked after that moment. Open each studio on `/ops` and look at “Player mail”. Turn it off again where it was turned off after that moment, and where the studio got a new owner.
6. Look at the owner of each studio, and correct the ones that changed after that moment. The trail and the list under Changes on the desk are older now too, so ask the people. The next step comes by itself at 03:15 UTC. When it finds a studio whose owner deleted the account later, and that has no note and no admin, it leaves the studio closing without an end date and mails you its id. Open Studios on `/ops`, choose "Waiting for you", open that studio, and make the right person its owner under People. They must be signed in somewhere.
7. Open Errors and jobs on `/ops` and run the job `finish_deletions`. It deletes again each account, studio and app that was deleted before. It reads their ids from the notes in R2, under `deleted/`. A note stays 60 days.
8. Look at the trail for people who left a workspace after that moment. They are back in it. Remove them again. A secret key, an export key or an agent key that was stopped after that moment works again, so stop it again. Somebody who was removed before their first sign-in has a login again, so remove them again too.
   An email address that was changed after that moment is the old one again. Somebody else may read that inbox, so tell the people that they have to change it again. The line `session.new_email` of the trail is lost too, so nothing names them.
9. Player deletions stay safe: each app still has its own list. Cancelled sessions may work again, so end all sessions.
10. Look at the state and the dates of each studio. An old date can be over by now. Correct what changed after that moment.
11. A picture that was uploaded after that moment has a file and no row. In the bucket whose name ends in `files`, look under `studios/` through the folders `logo`, `icons`, `banners` and `screenshots` of each studio and app. Remove each file whose id is not in the table `picture`.
12. Look at "End of the service" in Settings on `/ops`. A restore can lose the last day, bring back one that was called off, or bring back an older date.
   1. Do this before step 14, because the job of that step also sends the mails about the end.
   2. Compare it with what you decided. The audit in D1 is older now too, so use your own notes and the mails that went out.
   3. Is the day lost? Set it again. The page takes no day in the next 30 days. For an earlier one, change the row `last_day` of `ops_setting` in D1 by hand.
   4. Is an old day back? Move it or call it off. When that day is over, the games are refused at once and the page cannot change it. Delete the row `last_day` of `ops_setting` in D1 by hand.
   5. The table `ending_mail` says who heard of which day. It is older now, so some people can get a mail again.
13. Look at where the alerts go, in Settings on `/ops`. A restore can bring back an older address (`alert_to` in `ops_setting`) or lose the newer one. Choose "Use my sign-in address" or prove the right one again. Then send the test mail, because the state of email (`mail_state`) is older too. Look at "Alerts" too: which kinds send a mail (`alert_rules`) is older now.
14. Turn on "Warn and delete studios without an owner" again.

## D1 is gone

The apps and their players are not in D1. Their objects stay. The control copy brings back who owns what.

1. Make a new D1 database in the EU. Take the newest `database/<date>.json`. In a copy from the deploy button, also give the secret `SETUP_PASSWORD` a new value, or delete it: the new database does not know that the old one was used.
2. Apply the migrations, then insert the rows in the order of the file.
3. Set `user.name` to an empty text, because the table needs it.
4. Skip `api_key`, `copy_key` and `agent_key`. A key cannot work without its hash. Keep the rows of `last_sign_in`: without them each login counts from the day that its account was made. The copy leaves out who was warned, so everybody hears it again before a login goes. Load the column `player_mail` of `workspace` as 0, because a yes can have been taken back after the copy. Turn it on again on `/ops` for each studio that you trust. Skip `play_games_client`, `steam_app` and `outside_key` too: their secrets and keys are not in the copy. The studio types them in again: the first two under “Players sign in with”, and in the third the keys of Apple and Google. A row of `outside_key` with the kind `web_push` has a key that we made. The studio makes a new one, and browsers have to register for messages again. An app that was connected with Steam finds no key then. It disconnects itself at its next try, and its scores stay on Steam.
5. Keep the rows of `barred`. They keep out people whom we stopped.
6. Do not change `PLAYER_HASH_KEY`. The deleted lists depend on it.
7. Set the row `studio_moves` of `ops_setting` to `off` before the Worker uses the database.
8. Run the job `finish_deletions` from `/ops`. The copy can hold an account that was deleted after it.
9. Look at "End of the service" in Settings, as in step 12 of "D1 has wrong data". The copy holds the row `last_day` and the table `ending_mail`.
10. Look at where the alerts go, as in step 13 of "D1 has wrong data". The copy holds that address and the choices for alerts (`alert_rules`). It holds no errors and no alerts that wait for the summary (`ops_error`, `ops_error_hour`, `ops_alert`).
11. Look at the state and the dates of each studio, and correct what changed after the copy. Then turn on "Warn and delete studios without an owner" in Settings.

No copy holds a session, a code, an agent's token or a key's hash. So after a full loss:

- People sign in again.
- Each developer makes a new secret key and puts it in their server. The copy has the name and the `kind` of the old ones (`full`, `send` or `read`), so they can make the same kind again. Whoever downloads exports makes a new export key.
- Each developer connects their coding agent again, and makes a new agent key for each job that had one.
- Keys that were revoked can no longer be recognised. Never register an old key again.

## An app's object is gone

1. Check that D1 has the app. If not, bring back D1 first.
2. Restore the app from its newest copy, as above. D1's deleted list keeps deleted players out.
3. If D1 was also lost, ask the developer to send recent deletions again.

## A secret must change

Change one only when somebody else may know it, or when it is lost. It needs the owner's yes. Where to set the new value depends on how the copy was made:

- **With `bun run setup`:** change the line in `secrets.env` and run `bun run setup`. Do not use `wrangler secret put`. An update would keep that value, but `bun run code` reads the file and would make codes that do not work. Then replace the safe copies of `secrets.env` and `install.json`: the setup stops at an old file.
- **With the deploy button:** open the Worker in Cloudflare's dashboard, then Settings > Variables and Secrets. Or run `bunx wrangler secret put <NAME> --name <your Worker>`.

| Secret | What stops at once | What you do |
|---|---|---|
| `BETTER_AUTH_SECRET` | All sign-ins, codes by email, player tokens, page cursors, score cards, and receipts of deletions. Each webhook gets a new secret. The marks in `barred` match nobody any more | Tell every developer with a webhook to read its new secret, before you change it if you can. In a copy from the deploy button, also give `SETUP_PASSWORD` a new value, or a used one works again. Stop the people again who were kept out. For a person who is stopped now, lift the stop first. |
| `PLAYER_HASH_KEY` | The deleted lists: a late event or a restore can bring a deleted player back. The ids of players who sign in: each gets a new account. The sealed client secrets for Play Games and the sealed publisher keys for Steam. All signing keys of games: a build with an old one gets `signature_wrong` on a board with `signed` | Tell developers first: players who sign in lose what they have. Do not change it while a copy or a queue may still hold a deleted player: 60 days. If you must, remove all copies first |
| `PLAYER_SECRET_KEY` | Every secret that a game holds for a player. A forged one stops too, because the old key opens nothing any more. A player who signed in signs in again and is the same player. A guest without a passkey or a recovery code is locked out for good. All tickets for module rooms end too, so a player whose line breaks needs a new one from the developer's server | Change it after a leak. Tell developers first: a server can make a recovery code for a guest whom it knows. Ids, deleted lists, Play Games and Steam stay as they are |

For one player, do not touch a key: `POST /v1/players/:id/end-secrets`, or the player's page.

A developer's own secret key is not ours to change. They rotate it, and let the old one stop right away.

## Test it

`bunx vitest run test/backup.test.ts` restores a made-up app and compares every board. Run it after each change to tables or copies.

`bunx vitest run test/full-restore.test.ts` does the same with an app that uses everything, and compares every table. A new table needs an answer in its list `ANSWERS`, or the test fails.

`bunx vitest run test/minute.test.ts` goes to a chosen minute and back, and breaks each step once. Run it after each change to `copyOfMinute`, `comeBack` or what the object does for them.

A restore on the test address is not tried yet.
