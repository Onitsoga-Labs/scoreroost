/**
 * The tables of one app: `META` and the first step are the whole start. Each step runs once in each app, in this order.
 * Version 0.1.0 is public, so never change `META` or a step: apps in the copies of others have already run them (test/steps.test.ts).
 * Add a step at the end that only adds to the tables. SQL that ends with a comment is refused, so a comment about the last line stands before it.
 *
 * WITHOUT ROWID where the key is the row, because every index is another billed write.
 * Every number is whole. Times are in milliseconds.
 */
const META = `
  CREATE TABLE IF NOT EXISTS meta (
    one INTEGER PRIMARY KEY CHECK (one = 1),
    schema_version INTEGER NOT NULL,
    cleaned TEXT,
    guest_days INTEGER NOT NULL DEFAULT 90, -- A quiet guest goes after this.
    daily_draw_size INTEGER NOT NULL DEFAULT 3, -- How many quests of the daily draw are on each day.
    clock INTEGER NOT NULL DEFAULT 0, -- How far the clock of a test app is ahead of ours.
    studio_from TEXT NOT NULL DEFAULT '[]', -- The apps of the workspace whose actions this app takes, as a list of ids.
    names INTEGER NOT NULL DEFAULT 0, -- 1: the app shows player names.
    team_size INTEGER NOT NULL DEFAULT 0, -- How many members a team can have. 0: the app has no teams.
    show_platforms INTEGER NOT NULL DEFAULT 0, -- 1: players may see on which platforms the game is opened: platforms.ts.
    feedback INTEGER NOT NULL DEFAULT 0, -- 1 while players may send messages.
    -- What guests of games sent on a day, on our clock. A deleted message stays counted.
    feedback_day TEXT,
    feedback_guests INTEGER NOT NULL DEFAULT 0,
    saves INTEGER NOT NULL DEFAULT 0, -- 0 while they are off, 1 when only the server saves, and 2 when games do too.
    saves_off INTEGER, -- When they were turned off.
    saves_room INTEGER NOT NULL DEFAULT 200, -- In MB.
    -- The bytes of all saves, and of those of the players that games made.
    saves_bytes INTEGER NOT NULL DEFAULT 0,
    saves_guest_bytes INTEGER NOT NULL DEFAULT 0,
    saves_told INTEGER NOT NULL DEFAULT 0, -- 1 once the owners heard that the room is nearly full.
    saves_cleared INTEGER NOT NULL DEFAULT 0, -- When all saves were last deleted at once. None from up to then comes back with a restore.
    stuck_until INTEGER NOT NULL DEFAULT 0, -- Before this moment, by our clock, no change wakes the object: its last wakes finished nothing, or its rows of the day are used up.
    wakes INTEGER NOT NULL DEFAULT 0, -- How many in a row left something that was due.
    -- After how many days things go, where the developer may choose less than we do: TIMES in worker/end-dates.ts.
    quiet_days INTEGER NOT NULL DEFAULT 730,
    feedback_days INTEGER NOT NULL DEFAULT 180,
    ledger_days INTEGER NOT NULL DEFAULT 400,
    log_days INTEGER NOT NULL DEFAULT 7,
    privacy_url TEXT, -- Where the players of this app find its privacy notice.
    unique_visitors INTEGER NOT NULL DEFAULT 0, -- 1: a web game may say that an open is a browser's first of the day. Never without privacy_url.
    sign_in_json TEXT, -- Sign-in with a code by email, and the sign-in page: sign-in-setup.ts. NULL: all of it is off.
    names_json TEXT, -- The settings of names. NULL means the defaults.
    check_names INTEGER NOT NULL DEFAULT 0, -- The AI check of names: name-check.ts.
    -- How far "check the names that are here" is: our number of the last player and of the last team. NULL when it does not run.
    checked_player INTEGER,
    checked_team INTEGER,
    -- The other AI checks: of messages (feedback.ts), and of what the developer's server sends (worker/calls/check.ts), of which nothing is stored.
    check_feedback INTEGER NOT NULL DEFAULT 0,
    check_calls INTEGER NOT NULL DEFAULT 0,
    check_country INTEGER NOT NULL DEFAULT 0, -- 1: the check of names also asks what a name says in the player's country.
    check_config TEXT, -- The wording of the checks, as JSON with only what differs from ours in clef-words.ts. NULL: all of it is ours.
    signing_json TEXT, -- The versions of the key that a game signs its scores with, and never a key: waiting.ts. NULL: there never was one.
    -- Friends: friends.ts. 0: off. 1: by a code only. 2: also requests and followers. And what is still being taken away after a change: 1 the requests and followers, 2 everything.
    friends INTEGER NOT NULL DEFAULT 0,
    friends_left INTEGER NOT NULL DEFAULT 0,
    -- Online status: online.ts. Whether it is on, and one more each time that it is turned off, as for friends in the last line. Who is online is in no table.
    online INTEGER NOT NULL DEFAULT 0,
    online_round INTEGER NOT NULL DEFAULT 1,
    friends_round INTEGER NOT NULL DEFAULT 1 -- One more each time that friends are turned off or down, so that every switch of a player is off again without a write to any of them.
  ) STRICT`;

export const STEPS = [
  `
  CREATE TABLE board (
    id INTEGER PRIMARY KEY,
    key TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    settings_json TEXT NOT NULL
  ) STRICT;

  CREATE TABLE player (
    number INTEGER PRIMARY KEY, -- Rises as players join. Of two equal entries, the lower number is listed first.
    external_id TEXT NOT NULL UNIQUE, -- The developer's own id. Never in a public answer.
    handle TEXT NOT NULL UNIQUE, -- Random. The id that a public answer shows.
    look_json TEXT,
    look_at INTEGER,
    created INTEGER NOT NULL, -- When the earliest event happened, not when it arrived. A deletion from before that moment leaves the player alone.
    last_day TEXT, -- The last UTC day with an event. For a player with only imported entries, the end of the month before the import. It tells us who is new today and this month, and who has gone quiet, without a list of who played when.
    guest INTEGER NOT NULL DEFAULT 0, -- 1 while the player has no account in the game.
    hidden_dev INTEGER NOT NULL DEFAULT 0, -- What the developer said. 1: not in public lists. 2: only they see themselves.
    studio INTEGER NOT NULL DEFAULT 0, -- 1 when the developer's server sent the player's yes to this app: worker/studio.ts.
    -- A public name: player.ts. NULL for most players, and for all of them while the app shows no names.
    name TEXT,
    name_at INTEGER, -- When the name was last said, also that there is none. The newest wins.
    no_name INTEGER NOT NULL DEFAULT 0, -- 1: the developer stopped this player from having one.
    name_reported INTEGER NOT NULL DEFAULT 0, -- 1: a visitor reported the name, or the AI check was not sure. 2: the check found it bad, and an ordinary name where the player is. -1: the developer looked and kept it.
    device INTEGER NOT NULL DEFAULT 0, -- 1: a guest that the game made itself, for a game without a server: made.ts. 2: signed in inside the game: signed-in.ts.
    provider TEXT, -- With whom a player first signed in, whose \`external_id\` came from that sign-in. NULL for everybody else.
    joins INTEGER NOT NULL DEFAULT 0, -- How often a game brought the progress of another account into this one: join.ts.
    no_segments INTEGER NOT NULL DEFAULT 0, -- 1: this player said no to segments, and is in none.
    no_feedback INTEGER NOT NULL DEFAULT 0, -- 1: the developer stopped messages of this player.
    -- The pace of a player's saves, and what their game used of one day. On the player, so that deleting a slot does not start it again.
    save_pace INTEGER NOT NULL DEFAULT 0,
    save_day TEXT,
    save_units INTEGER NOT NULL DEFAULT 0,
    restricted INTEGER, -- Since when the developer only keeps this player: nothing new about them is taken.
    secrets_ended INTEGER NOT NULL DEFAULT 0, -- How often the secrets of this player were ended. A secret has the number of its day sealed in, and one with an older number opens nothing.
    name_key TEXT, -- The name as it is compared: sameName in worker/player-name.ts.
    name_tag INTEGER, -- Names that look the same get a number. It goes with the name.
    name_late INTEGER NOT NULL DEFAULT 0, -- 1: somebody had or reserved the name before, so the number shows.
    name_changed INTEGER, -- NULL: the player never chose one. 0: they have the first one. Else when they changed it.
    name_free INTEGER NOT NULL DEFAULT 0, -- 1: one choice without a wait, after a refusal of a public name.
    name_was TEXT, -- The key of the last name, which stays reserved for this player until name_was_until.
    name_was_tag INTEGER,
    name_was_late INTEGER,
    name_was_until INTEGER,
    name_day TEXT, -- The day of name_tries and name_looks, on our clock.
    name_tries INTEGER NOT NULL DEFAULT 0,
    hidden_self INTEGER NOT NULL DEFAULT 0, -- 1: the player does not want to be in public lists.
    -- Two marks for hiding, so that neither the developer nor the player can undo what the other one said: hidden.ts. Every read goes by this one, the stricter of the two.
    hidden INTEGER NOT NULL GENERATED ALWAYS AS (max(hidden_dev, hidden_self)) VIRTUAL,
    name_looks INTEGER NOT NULL DEFAULT 0, -- How many names of theirs were checked on that day.
    loaded TEXT, -- The last day on which an import named this player. It keeps them as an event does, and \`last_day\` stays the end of a month before.
    -- Whether others may ask to be friends, and may follow: \`friends_round\` of \`meta\` when the player said yes. Any other number is a no.
    takes_requests INTEGER NOT NULL DEFAULT 0,
    takes_followers INTEGER NOT NULL DEFAULT 0,
    show_online INTEGER NOT NULL DEFAULT 0 -- The same for online status, with \`online_round\`. It says that they want to be seen, and never when they were there.
  ) STRICT;
  CREATE INDEX player_reported ON player (name_reported) WHERE name_reported > 0;
  CREATE UNIQUE INDEX player_name ON player (name_key, name_tag) WHERE name_key IS NOT NULL;
  CREATE INDEX player_name_was ON player (name_was) WHERE name_was IS NOT NULL;

  -- More is always better, in score and in tiebreak: see stored() below. One index then serves every board.
  -- The period is '' on a board for all time. The segment is NULL when the entry has none, because the tallies use '' for everyone.
  CREATE TABLE entry (
    player INTEGER,
    board INTEGER,
    period TEXT,
    segment TEXT CHECK (segment <> ''),
    score INTEGER NOT NULL,
    tiebreak INTEGER NOT NULL,
    version INTEGER,
    show_json TEXT,
    occurred INTEGER NOT NULL,
    PRIMARY KEY (player, board, period)
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX entry_place ON entry (board, period, score, tiebreak, player DESC);
  CREATE INDEX entry_segment_place ON entry (board, period, segment, score, tiebreak, player DESC) WHERE segment IS NOT NULL;

  -- Scores that lie far from what is usual, for a person to look at: unusual.ts. Only on boards with that setting. One for a player on a board.
  CREATE TABLE unusual (
    board INTEGER,
    player INTEGER,
    period TEXT NOT NULL,
    score INTEGER NOT NULL, -- In the stored form.
    tenths INTEGER NOT NULL, -- How many times further out than usual, in tenths.
    at INTEGER NOT NULL, -- When it was marked first.
    fine INTEGER NOT NULL DEFAULT 0, -- 1: a person looked, and the score is fine.
    PRIMARY KEY (board, player)
  ) STRICT, WITHOUT ROWID;

  -- What a player did in each slot of a board for the last 24 hours or 7 days: the best result, or the sum. Their entry is worked out from these: window.ts.
  -- By slot first, because a slot leaves as a whole. A player is found through the slots of the board, so no index is needed.
  CREATE TABLE recent (
    board INTEGER, -- Always above 0, also for a player who is hidden from everyone.
    slot INTEGER,
    player INTEGER,
    segment TEXT CHECK (segment <> ''),
    score INTEGER NOT NULL, -- In the stored form.
    tiebreak INTEGER NOT NULL,
    show_json TEXT,
    occurred INTEGER NOT NULL, -- Of the best result, or of the newest one in a sum.
    PRIMARY KEY (board, slot, player)
  ) STRICT, WITHOUT ROWID;

  -- Scores of a game that wait for the yes of the developer's server: waiting.ts. The proof is a text that we keep exactly and never read.
  CREATE TABLE waiting_score (
    id TEXT PRIMARY KEY, -- Random, so that a late answer never meets another score after a restore or a reset.
    player INTEGER NOT NULL,
    board INTEGER NOT NULL,
    period TEXT NOT NULL,
    score INTEGER NOT NULL, -- As it was sent, not in the stored form.
    at INTEGER NOT NULL, -- When it was sent. It counts with this time.
    ends INTEGER NOT NULL, -- Then it goes, and never counts.
    bytes INTEGER NOT NULL, -- Of the proof, so that a list never reads one.
    proof TEXT NOT NULL -- Last, because it is large.
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX waiting_score_player ON waiting_score (player);

  -- How many entries are in each step of the score: see stepOf() below. The empty segment is everyone.
  CREATE TABLE tally (
    board INTEGER,
    period TEXT,
    segment TEXT,
    step INTEGER,
    count INTEGER NOT NULL,
    PRIMARY KEY (board, period, segment, step)
  ) STRICT, WITHOUT ROWID;

  -- How many entries with one score are in each step of the tie-break. Only for boards where the tie-break decides the place.
  -- Its own table, so that reading the scores does not read every tie.
  CREATE TABLE tally_tie (
    board INTEGER,
    period TEXT,
    segment TEXT,
    score INTEGER,
    step INTEGER,
    count INTEGER NOT NULL,
    PRIMARY KEY (board, period, segment, score, step)
  ) STRICT, WITHOUT ROWID;

  CREATE TABLE event_key (
    player INTEGER,
    key TEXT,
    received INTEGER NOT NULL,
    PRIMARY KEY (player, key)
  ) STRICT, WITHOUT ROWID;

  CREATE TABLE event_log (
    slot INTEGER PRIMARY KEY, -- Two circles: 0 to 99, and 100 to 199 for what was refused. See log() in score.ts.
    number INTEGER NOT NULL, -- Rises with each event. Two events can share a millisecond.
    event_json TEXT NOT NULL,
    result TEXT NOT NULL,
    reason TEXT,
    time INTEGER NOT NULL
  ) STRICT;

  CREATE TABLE usage_day (
    day TEXT PRIMARY KEY,
    events INTEGER NOT NULL DEFAULT 0,
    requests INTEGER NOT NULL DEFAULT 0,
    players INTEGER NOT NULL DEFAULT 0, -- Who played on this day.
    month_players INTEGER NOT NULL DEFAULT 0, -- Of them, who played for the first time this month. Added up, that is the month's number.
    refused_json TEXT NOT NULL DEFAULT '{}',
    rows_written INTEGER NOT NULL DEFAULT 0,
    -- What games without a server used of a day: their write calls, their new players, and those who played for the first time this month.
    open_calls INTEGER NOT NULL DEFAULT 0,
    open_players INTEGER NOT NULL DEFAULT 0,
    open_month_players INTEGER NOT NULL DEFAULT 0,
    new_players INTEGER, -- Of the players of the day: who had their first event ever. Null when we do not know: a restore into an empty app knows some days only from D1, which has no such number.
    week_players INTEGER, -- And who played for the first time this week, from Monday. Null as above.
    actions_json TEXT, -- Null as above. What the players did, all together: a list of [action, times, amount]. The action "" has those over the most that a day keeps apart: store.ts.
    -- What games used for saves, for messages and choices, for new friends, and for blocking and taking away: made.ts. Apart from \`open_calls\`, so that one never uses up the share of another.
    open_saves INTEGER NOT NULL DEFAULT 0,
    open_social INTEGER NOT NULL DEFAULT 0,
    open_friends INTEGER NOT NULL DEFAULT 0,
    open_taken INTEGER NOT NULL DEFAULT 0,
    saves INTEGER NOT NULL DEFAULT 0, -- What saves from a server used.
    friends INTEGER NOT NULL DEFAULT 0, -- And what it used for friends.
    -- What Cloudflare counts beside the rows written: the rows read, and how long the object was awake. Both come from a sample.
    rows_read INTEGER NOT NULL DEFAULT 0,
    busy_ms INTEGER NOT NULL DEFAULT 0
  ) STRICT, WITHOUT ROWID;

  CREATE TABLE deleted (
    hash TEXT PRIMARY KEY,
    at INTEGER NOT NULL, -- Nothing from before this moment comes back.
    received INTEGER NOT NULL -- When we were told. The end date counts from here, because a caller may name an old moment.
  ) STRICT, WITHOUT ROWID;

  -- What a developer set up besides the boards. The settings are in schemas.ts.
  CREATE TABLE rule (
    id INTEGER PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('streak', 'currency', 'goal')),
    key TEXT NOT NULL,
    title TEXT NOT NULL,
    settings_json TEXT NOT NULL,
    UNIQUE (kind, key)
  ) STRICT;

  -- A run of days or weeks. The run of today is worked out from the two columns, so that a late event gives the same run as one that came in time.
  CREATE TABLE streak (
    player INTEGER,
    rule INTEGER,
    base_json TEXT, -- Where the run stood on the last day that is too old to change. NULL when no day is that old.
    days_json TEXT NOT NULL, -- The days since then that counted, in order.
    PRIMARY KEY (player, rule)
  ) STRICT, WITHOUT ROWID;

  -- What a player has of each currency, and every change to it. The changes of a player add up to the balance, until the oldest ones go.
  CREATE TABLE balance (
    player INTEGER,
    rule INTEGER,
    amount INTEGER NOT NULL CHECK (amount >= 0),
    top INTEGER, -- The most that it ever was, so that a level that was reached before is not news again. NULL means as much as now.
    PRIMARY KEY (player, rule)
  ) STRICT, WITHOUT ROWID;
  CREATE TABLE ledger (
    player INTEGER,
    rule INTEGER,
    number INTEGER, -- Rises with each line of this balance.
    amount INTEGER NOT NULL, -- Below 0 when it was spent.
    why TEXT NOT NULL, -- 'on:' and an action, with one line for all that it earned on a UTC day, 'goal:' and a goal, 'call:' and the reason that the developer gave, or 'merge'.
    at INTEGER NOT NULL, -- Of the last change in the line.
    PRIMARY KEY (player, rule, number)
  ) STRICT, WITHOUT ROWID;

  -- How far a player is with each goal.
  CREATE TABLE progress (
    player INTEGER,
    rule INTEGER,
    counts_json TEXT NOT NULL, -- One number for each step of the goal.
    level INTEGER NOT NULL DEFAULT 0, -- How many of its levels are done.
    done INTEGER, -- When the last one was.
    period TEXT, -- For a goal that starts again each day, week or month: goal.ts. The first day of the one that the counts belong to. NULL for a goal that never does.
    best INTEGER, -- The highest level ever, which is what the table rare counts. NULL means as much as the level.
    PRIMARY KEY (player, rule)
  ) STRICT, WITHOUT ROWID;
  -- The same for a goal that everybody works on together. Counts only, and nobody's name.
  CREATE TABLE shared (
    rule INTEGER PRIMARY KEY,
    counts_json TEXT NOT NULL,
    level INTEGER NOT NULL DEFAULT 0,
    done INTEGER
  ) STRICT;
  -- How many players have each level of a goal.
  CREATE TABLE rare (
    rule INTEGER,
    level INTEGER,
    count INTEGER NOT NULL,
    PRIMARY KEY (rule, level)
  ) STRICT, WITHOUT ROWID;

  -- Work that is due at a moment. The object has one alarm, and it wakes for the first of these.
  CREATE TABLE timer (
    kind TEXT, -- 'period', 'streak', 'window', 'prize' or 'hold': timer.ts.
    ref TEXT, -- A board's id and a period, a streak's id and a player's number, or a board's id alone for 'window'.
    due INTEGER NOT NULL,
    day TEXT, -- Of a streak: the player's day that it is about, or the Monday of the week.
    PRIMARY KEY (kind, ref)
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX timer_due ON timer (due);

  -- Where the developer's server hears of things, and what waits to be sent there. The secret is not here: we work it out.
  CREATE TABLE endpoint (
    id TEXT PRIMARY KEY,
    url TEXT NOT NULL,
    events_json TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1, -- Of the secret.
    changed INTEGER, -- When the secret changed. The one before signs too for a day.
    oldest INTEGER, -- The version from before all changes of that day, which signs too: a second change must not end the secret that the server has.
    failing INTEGER, -- Since when nothing arrives. NULL when the last one did.
    off INTEGER, -- When we stopped sending, or the developer did.
    created INTEGER NOT NULL,
    rest_until INTEGER -- After a try that failed, nothing goes there before this moment, by our clock: outbox.ts.
  ) STRICT, WITHOUT ROWID;
  CREATE TABLE outbox (
    number INTEGER PRIMARY KEY,
    endpoint TEXT NOT NULL,
    kind TEXT NOT NULL,
    body TEXT NOT NULL, -- It can name players by the developer's own ids.
    state TEXT NOT NULL CHECK (state IN ('waiting', 'sent', 'failed')),
    tries INTEGER NOT NULL DEFAULT 0,
    due INTEGER, -- When the next try is. NULL when there is none.
    status INTEGER, -- What the server answered last. NULL when it did not.
    ends INTEGER NOT NULL, -- When this line goes.
    player TEXT GENERATED ALWAYS AS (json_extract(body, '$.data.player')) VIRTUAL -- The one player whom a message is about. NULL when it names a list, or nobody.
  ) STRICT;
  -- The next message of each webhook, and the next action for another app. A line stands in one of the two.
  CREATE INDEX outbox_next ON outbox (endpoint, due) WHERE due IS NOT NULL AND kind <> 'studio';
  CREATE INDEX outbox_away ON outbox (due) WHERE kind = 'studio';
  CREATE INDEX outbox_player ON outbox (player);

  -- A code that a game asks for before a run, so that a score cannot come without one.
  CREATE TABLE run (
    hash TEXT PRIMARY KEY,
    player INTEGER NOT NULL,
    board INTEGER NOT NULL,
    started INTEGER NOT NULL,
    used INTEGER -- 1 when a score came with it. A run of a game starts with 0, and one of a server with NULL.
  ) STRICT, WITHOUT ROWID;
  -- For a merge, a deletion and the next run of a game.
  CREATE INDEX run_player ON run (player, board);

  -- A code that a player types on a new device. One of each kind for a player.
  CREATE TABLE move_code (
    player INTEGER,
    kind TEXT CHECK (kind IN ('move', 'recovery', 'link', 'back')), -- link: to join another sign-in to this player. It opens nothing without a proof of the provider: join.ts. back: in the address that opens the game again after a sign-in in the browser.
    hash TEXT NOT NULL UNIQUE,
    ends INTEGER NOT NULL, -- One for recovery has the end of its player, so this is far away.
    until INTEGER, -- For the code of a signed-in player: when the secret of the old device ends. The new device gets no more time than that.
    challenge TEXT, -- Of one for back: the SHA-256 of what only the game that asked knows. NULL for the others.
    PRIMARY KEY (player, kind)
  ) STRICT, WITHOUT ROWID;

  -- What a developer set up that came after the rules above: that table takes three kinds only.
  CREATE TABLE mechanic (
    id INTEGER PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('counter', 'rule', 'league')),
    key TEXT NOT NULL,
    title TEXT NOT NULL,
    settings_json TEXT NOT NULL,
    UNIQUE (kind, key)
  ) STRICT;

  -- What a counter stands at, for one player, or for everyone as player 0. No row means its start.
  CREATE TABLE counter (
    player INTEGER,
    counter INTEGER,
    value INTEGER NOT NULL,
    at INTEGER NOT NULL, -- Where its refill counts from. A value from an earlier day, week or month of a counter that resets counts as the start.
    PRIMARY KEY (player, counter)
  ) STRICT, WITHOUT ROWID;

  -- When a rule that runs once in a day, a week or ever last ran for a player.
  CREATE TABLE ran (
    player INTEGER,
    rule INTEGER,
    at INTEGER NOT NULL,
    trial INTEGER NOT NULL, -- 1 when it was on trial and only counted, so that the real run is still to come.
    PRIMARY KEY (player, rule)
  ) STRICT, WITHOUT ROWID;

  -- How often a rule on trial would have run. Counts only, and nobody's name.
  CREATE TABLE trial (
    rule INTEGER PRIMARY KEY,
    times INTEGER NOT NULL,
    last INTEGER NOT NULL
  ) STRICT;

  -- The groups of the leagues, one week each. A group's number says its tier and its kind, so that reading one group reads nothing else: league.ts.
  CREATE TABLE seat (
    league INTEGER,
    week INTEGER, -- When its Monday starts.
    grp INTEGER,
    player INTEGER,
    score INTEGER NOT NULL,
    PRIMARY KEY (league, week, grp, player)
  ) STRICT, WITHOUT ROWID;
  -- For the deletion and the copy of one player. A new score does not write it.
  CREATE INDEX seat_player ON seat (player);

  -- A player's tier in a league, and where their last seat is.
  CREATE TABLE rank (
    player INTEGER,
    league INTEGER,
    tier INTEGER NOT NULL,
    week INTEGER NOT NULL,
    grp INTEGER NOT NULL,
    PRIMARY KEY (player, league)
  ) STRICT, WITHOUT ROWID;

  -- What a player signs in with: passkey.ts. The key is the public one, so it opens nothing.
  CREATE TABLE passkey (
    id TEXT PRIMARY KEY,
    player INTEGER NOT NULL,
    domain TEXT NOT NULL,
    key TEXT NOT NULL,
    created INTEGER NOT NULL,
    handle TEXT -- The one that it was made with, which the browser sends at each sign-in. A merge can move a passkey to another player: merge.ts.
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX passkey_player ON passkey (player);

  -- A challenge for a new passkey, which waits for the browser's answer for 10 minutes and works once. Without a player: one that a sign-in has used.
  CREATE TABLE passkey_ask (
    hash TEXT PRIMARY KEY,
    player INTEGER,
    site TEXT NOT NULL,
    domain TEXT NOT NULL,
    ends INTEGER NOT NULL
  ) STRICT, WITHOUT ROWID;

  -- What each currency gave and took on a day, by where it came from: currency.ts. It names no player.
  CREATE TABLE flow (
    day TEXT,
    rule INTEGER,
    source TEXT,
    given INTEGER NOT NULL,
    taken INTEGER NOT NULL,
    PRIMARY KEY (day, rule, source)
  ) STRICT, WITHOUT ROWID;

  -- How often a game was opened: stats.ts. Counts that belong to nobody. An open is one billed row, so its count is also the number of rows that it cost.
  CREATE TABLE open_day (
    day TEXT,
    country TEXT, -- Two capital letters, or 'unknown'.
    platform TEXT,
    count INTEGER NOT NULL,
    PRIMARY KEY (day, country, platform)
  ) STRICT, WITHOUT ROWID;

  -- Groups of players that the developer's server makes: team.ts.
  CREATE TABLE team (
    number INTEGER PRIMARY KEY,
    external_id TEXT NOT NULL UNIQUE, -- The developer's own id. Never in a public answer.
    handle TEXT NOT NULL UNIQUE, -- Random. The id that a public answer shows.
    name TEXT,
    no_name INTEGER NOT NULL DEFAULT 0, -- 1: the developer stopped this team from having one.
    name_reported INTEGER NOT NULL DEFAULT 0, -- As for a player.
    created INTEGER NOT NULL,
    empty_since INTEGER, -- NULL while it has a member. The end date counts from here.
    -- As for a player.
    name_key TEXT,
    name_tag INTEGER,
    name_late INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  CREATE UNIQUE INDEX team_name ON team (name_key, name_tag) WHERE name_key IS NOT NULL;
  -- By player, so nobody can be in two.
  CREATE TABLE team_member (
    player INTEGER PRIMARY KEY,
    team INTEGER NOT NULL,
    leader INTEGER NOT NULL,
    joined INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX team_member_team ON team_member (team);
  -- What each player gave to a team on a board, also after they left. In the stored form, as an entry. A board below 0 is that of a player who is hidden from everyone.
  CREATE TABLE team_part (
    team INTEGER,
    board INTEGER,
    period TEXT,
    player INTEGER,
    score INTEGER NOT NULL,
    PRIMARY KEY (team, board, period, player)
  ) STRICT, WITHOUT ROWID;
  -- For the deletion and the copy of one player. A new score does not write it.
  CREATE INDEX team_part_player ON team_part (player);
  -- The parts together. It can always be worked out again from them.
  CREATE TABLE team_score (
    team INTEGER,
    board INTEGER,
    period TEXT,
    score INTEGER NOT NULL,
    PRIMARY KEY (team, board, period)
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX team_score_place ON team_score (board, period, score, team DESC);
  -- How far a team is with a goal that its members work on together. Counts only.
  CREATE TABLE team_goal (
    team INTEGER,
    rule INTEGER,
    counts_json TEXT NOT NULL,
    level INTEGER NOT NULL DEFAULT 0,
    done INTEGER,
    PRIMARY KEY (team, rule)
  ) STRICT, WITHOUT ROWID;

  -- The nonces of sign-ins that were used, by their hash, so that each works once. Only until the nonce would have ended by itself.
  -- And the codes by email that were not used yet, for an hour: a hash of the sign-in and the code together: mail-code.ts. No line says which of the two it is, or whose.
  CREATE TABLE sign_in_nonce (hash TEXT PRIMARY KEY, ends INTEGER NOT NULL) STRICT, WITHOUT ROWID;
  -- The sign-ins of a player who has or had more than one: sign-ins.ts. Nobody else has a row.
  CREATE TABLE joined_sign_in (
    id TEXT PRIMARY KEY, -- What signedInId in worker/public-keys.ts makes from a proof. No id of the provider.
    player INTEGER NOT NULL,
    provider TEXT NOT NULL,
    added INTEGER NOT NULL, -- Of one player, no two are the same: an older one can remove a newer one.
    used INTEGER -- Only of an email sign-in: when it was last used, written once a month at most. NULL: not since it was added. Of a Steam sign-in it says that the account was deleted at Steam.
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX joined_sign_in_player ON joined_sign_in (player, added); -- In this order, so that a player without a row costs no read.
  CREATE INDEX joined_sign_in_email ON joined_sign_in (ifnull(used, added)) WHERE provider = 'email'; -- For the clean-up, so that an app without one costs it nothing.

  -- Live config: values that a game reads when it starts. A note is for the people of the studio only: config.ts.
  CREATE TABLE config (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL,
    note TEXT,
    changed INTEGER NOT NULL,
    for_json TEXT -- The values for the players of a segment, in order. NULL when everybody gets the same.
  ) STRICT, WITHOUT ROWID;

  -- What a developer sets up that came after \`mechanic\`, whose list of kinds is closed. Now only player segments: segment.ts. Who is in one is worked out when it is read, and never stored.
  CREATE TABLE extra (id INTEGER PRIMARY KEY, kind TEXT NOT NULL, key TEXT NOT NULL, title TEXT NOT NULL, settings_json TEXT NOT NULL, UNIQUE (kind, key)) STRICT;
  -- The last count of a segment: how many players were in it, and of how many. A change of the segment removes it.
  CREATE TABLE segment_size (segment INTEGER PRIMARY KEY, size INTEGER NOT NULL, players INTEGER NOT NULL, at INTEGER NOT NULL) STRICT;

  -- What players write to the developer: feedback.ts. No country, no device and no address. It is in no copy of ours.
  -- \`id\` is random and never used again, so a late deletion cannot hit another message.
  CREATE TABLE feedback (
    id TEXT PRIMARY KEY,
    player INTEGER NOT NULL,
    kind TEXT NOT NULL,
    text TEXT NOT NULL,
    version TEXT,
    sent INTEGER NOT NULL,
    done INTEGER,
    ends INTEGER NOT NULL,
    marked INTEGER NOT NULL DEFAULT 0, -- 1: the model takes it for rude or spam. It hides and deletes nothing.
    look INTEGER, -- When the model looks at it, by our clock. NULL: it did, or it does not have to.
    looks INTEGER NOT NULL DEFAULT 0 -- How often it was tried.
  ) STRICT;
  CREATE INDEX feedback_player ON feedback (player, sent);
  CREATE INDEX feedback_look ON feedback (look) WHERE look IS NOT NULL;

  -- Game saves: saves.ts. \`data\` is a text that we keep exactly and never read. With a rowid, because the rows are large.
  -- \`version\` is a time, and always higher than every one before it in the slot. \`bytes\` are those of \`data\` in UTF-8.
  CREATE TABLE save (
    player INTEGER NOT NULL,
    slot TEXT NOT NULL,
    version INTEGER NOT NULL,
    saved INTEGER NOT NULL,
    bytes INTEGER NOT NULL,
    data TEXT NOT NULL,
    PRIMARY KEY (player, slot)
  ) STRICT;
  -- What each secret key did on a day, by the first characters of the key. Counts only, and no player.
  CREATE TABLE key_day (
    day TEXT NOT NULL,
    key TEXT NOT NULL,
    reads INTEGER NOT NULL DEFAULT 0,
    lists INTEGER NOT NULL DEFAULT 0,
    writes INTEGER NOT NULL DEFAULT 0,
    deletions INTEGER NOT NULL DEFAULT 0,
    refused INTEGER NOT NULL DEFAULT 0, -- Calls that the kind of the key does not open.
    PRIMARY KEY (day, key)
  ) STRICT, WITHOUT ROWID;

  -- Visitors of a web game, only while the app counts them: \`unique_visitors\` in meta.
  CREATE TABLE visitor_day (
    day TEXT PRIMARY KEY,
    visitors INTEGER NOT NULL DEFAULT 0, -- Browsers that said yes and came for the first time that day.
    month_visitors INTEGER NOT NULL DEFAULT 0 -- Of these, for the first time that month.
  ) STRICT, WITHOUT ROWID;

  -- Names that wait for a check, that show before one, and that were refused. The number is that of a player, or with team = 1 of a team.
  CREATE TABLE name_check (
    team INTEGER NOT NULL,
    number INTEGER NOT NULL,
    state TEXT NOT NULL,
    name_key TEXT NOT NULL,
    name TEXT NOT NULL,
    due INTEGER,
    ends INTEGER NOT NULL,
    who INTEGER NOT NULL DEFAULT 0, -- Who set the name. 0: the server. 1: a player. 2: a guest. The check of a guest's name stops first.
    country TEXT, -- Two capital letters: where the player was who sent it. Only on a name that is still to be looked at, and only with check_country. It goes with the answer.
    held INTEGER NOT NULL DEFAULT 0, -- 1 on a refused name that never showed, and after which no other one was sent.
    PRIMARY KEY (team, number, state, name_key)
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX name_check_due ON name_check (state, who, due) WHERE due IS NOT NULL;
  CREATE INDEX name_check_key ON name_check (name_key) WHERE state = 'waiting';
  -- For the list of refused names: \`allRefused\` in player.ts.
  CREATE INDEX name_check_refused ON name_check (ends) WHERE state = 'refused';

  -- What one player is to another: friends.ts. \`asked\`, \`friend\`, \`follow\` or \`block\`. A friendship has two rows, so each list is one read by the key.
  CREATE TABLE bond (
    player INTEGER NOT NULL,
    other INTEGER NOT NULL,
    kind TEXT NOT NULL,
    ends INTEGER, -- Only for \`asked\`.
    PRIMARY KEY (player, other)
  ) STRICT, WITHOUT ROWID;
  -- What others have about a player. A friendship has a row on each side and needs none here.
  CREATE INDEX bond_other ON bond (kind, other) WHERE kind <> 'friend';

  -- Codes that a player gives to somebody else, one of each kind. Never a way into the account: that is \`move_code\`.
  CREATE TABLE player_code (
    player INTEGER NOT NULL,
    kind TEXT NOT NULL,
    hash TEXT NOT NULL UNIQUE,
    ends INTEGER NOT NULL,
    PRIMARY KEY (player, kind)
  ) STRICT, WITHOUT ROWID;

  -- Players whose scores go to Steam: app-object/steam.ts. Only while the app is connected, and only after the player's yes. In no backup and no export.
  CREATE TABLE steam_player (
    player INTEGER PRIMARY KEY,
    steam TEXT NOT NULL UNIQUE, -- The SteamID as it is, because Steam takes no other. A text, because it is over 2^53.
    sign_in TEXT NOT NULL, -- The id of the sign-in that it came with. It goes with that one.
    yes INTEGER NOT NULL, -- When the player said yes.
    sent_json TEXT NOT NULL DEFAULT '{}', -- What Steam has: { boards: { '<leaderboard>': score }, goals: ['ACH_X'] }. A score of null: it may be there, and we do not know which one.
    due INTEGER, -- By our clock. NULL when nothing waits.
    often INTEGER NOT NULL DEFAULT 0, -- 1: many calls today already. The others go first.
    tries INTEGER NOT NULL DEFAULT 0,
    failed INTEGER, -- The status of the last try, after we gave up. 0 when Steam gave no answer.
    day TEXT, -- Of \`sends\`, by our clock.
    sends INTEGER NOT NULL DEFAULT 0, -- Calls to Steam for this player on that day, without removals.
    too_large INTEGER NOT NULL DEFAULT 0 -- Scores that no leaderboard at Steam can hold.
  ) STRICT;
  CREATE INDEX steam_player_due ON steam_player (often, due) WHERE due IS NOT NULL;
  -- Scores to take off Steam: the player said no, was hidden or deleted, or removed the sign-in.
  CREATE TABLE steam_gone (
    steam TEXT NOT NULL,
    board INTEGER NOT NULL, -- The id of the leaderboard at Steam.
    due INTEGER NOT NULL, -- By our clock, as \`ends\`, and never after it.
    tries INTEGER NOT NULL DEFAULT 0,
    ends INTEGER NOT NULL,
    PRIMARY KEY (steam, board)
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX steam_gone_due ON steam_gone (due);
  CREATE INDEX steam_gone_ends ON steam_gone (ends);
  -- How many calls of today were for somebody who said no since. Without it a new yes would start the count again: app-object/steam.ts.
  CREATE TABLE steam_count (
    who TEXT PRIMARY KEY, -- A keyed hash of the SteamID.
    day TEXT NOT NULL, -- By our clock.
    sends INTEGER NOT NULL
  ) STRICT, WITHOUT ROWID;
  -- One row while the app is connected, and none while it is not.
  CREATE TABLE steam_state (
    one INTEGER PRIMARY KEY CHECK (one = 1),
    steam_app INTEGER NOT NULL,
    day TEXT, -- Of the two counts, by our clock.
    calls INTEGER NOT NULL DEFAULT 0, -- To Steam on that day, for scores and achievements.
    gone_calls INTEGER NOT NULL DEFAULT 0, -- The same for removals.
    paused TEXT, -- Why nothing is sent now. NULL when it is.
    paused_until INTEGER,
    told INTEGER NOT NULL DEFAULT 0, -- Whether the owners heard that Steam refuses the key.
    sweep INTEGER, -- The player after whom a look at everybody goes on. NULL when none runs.
    again INTEGER NOT NULL DEFAULT 0, -- Whether that look sends everything once more.
    leaving INTEGER, -- The app is being disconnected, and first the scores come off Steam: until then at the latest.
    not_removed INTEGER NOT NULL DEFAULT 0, -- Scores that Steam did not take off in time.
    not_removed_told INTEGER NOT NULL DEFAULT 0, -- How many of them the owners heard of.
    not_removed_at INTEGER -- When we last tried to tell them.
  ) STRICT;
  `,
];

/** Brings an app's tables up to date: all missing steps, or none. A newer app is left alone, because older code can read it. */
export function migrate(storage: DurableObjectStorage, steps = STEPS) {
  const { sql } = storage;
  storage.transactionSync(() => {
    sql.exec(META);
    const done = sql.exec<{ schema_version: number }>("SELECT schema_version FROM meta").toArray()[0]?.schema_version ?? 0;
    if (done >= steps.length) return;
    for (const step of steps.slice(done)) sql.exec(step);
    sql.exec("INSERT INTO meta (one, schema_version) VALUES (1, ?) ON CONFLICT DO UPDATE SET schema_version = excluded.schema_version", steps.length);
  });
}

/** Turns a number into the form we store, where more is always better, and back again. */
export const stored = (order: "high" | "low", n: number) => (order === "low" ? 0 - n : n);

/**
 * The step that a number is counted in: the number itself up to 3 digits, and its first 3 digits above that.
 * So a board never has more than about 900 steps for each digit, whatever the scores are, and nobody has to choose a size.
 * shortcut: scores that share their first 3 digits, such as a Unix time, are all in one step, and a place then counts them one by one:
 * 24 ms at 100,000. The guide says to send a time from the start of the period. A second, finer tally would solve it, for one more row with each write.
 * `last` is the highest number in the step. With `exact` every number below 10,000 is its own step. Above that it ends, or each read of a wide board would read a row for each score.
 */
export function stepOf(n: number, exact = false) {
  const size = Math.abs(n);
  const width = size < (exact ? 10_000 : 1000) ? 1 : 10 ** (String(size).length - 3);
  const step = Math.floor(size / width) * width;
  return n < 0 ? { step: -step, last: -step } : { step, last: step + width - 1 };
}
