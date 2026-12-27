/**
 * What a person closed after a copy was made stays closed when the copy comes back. This is the one place for that:
 * a feature with something to close, take back or delete adds its kind of line here, and docs/RESTORE.md says it in words.
 * `see` gets each line of what stands now, from the copy that is saved before the app is emptied. `load` says what a line of the older copy becomes:
 * itself, a changed line, or nothing. A line without a rule comes back as it was.
 * What `see` keeps is held in memory for the whole restore, so keep only what is needed of the few that were closed, and never whole lines of players.
 */
type Rule = { starts: string; see: (line: string) => void; load: (line: string) => string[] };

/** How the line of a player starts in a copy. */
export const PLAYER = '{"player":';
/** And that of a webhook. */
export const WEBHOOK = '{"webhook":';
/** The lines of what a developer sets up. An app that has lost everything can have new players and usage, but none of these. */
const SETS_UP = /^\{"(board|streak|currency|goal|counter|rule|league|segment|config|webhook|names|name_settings|checks|check_config|show_platforms|feedback|friends|online|saves|teams|guest_days|daily_draw_size|times|signing|studio_from|privacy_url|unique_visitors|sign_in)":/;
const NO_NAME = '"no_name":true';
const NO_FEEDBACK = '"no_feedback":true';
const NO_SEGMENTS = '"no_segments":true';
const HIDDEN = '"hidden":"';
const HID_SELF = '"hidden_by_player":true';
const RESTRICTED = '"restricted_since":"';
const ENDED = '"secrets_ended":';
const SIGN_INS = '"sign_ins":[';
const BLOCK = '"has_block":true';
/** What players are to each other. */
const FRIENDS = '{"friends_of":';
/** A message for a webhook. */
const MESSAGE = '{"message":';

/** `children`: the profile says now that the app is made for children. No copy has that. */
export function restoreRules(children = false) {
  /** Lines of now that are loaded as they are, before the copy: what the app used, and where its data is sent. */
  const standing: string[] = [];
  const keep = (line: string) => void standing.push(line);
  const same = (line: string) => [line];

  /** A switch of the app comes on only when it is on now. */
  const onlyWhenOn = (starts: string): Rule => {
    let on = false;
    return { starts, see: () => void (on = true), load: (line) => (on ? [line] : []) };
  };

  // A board comes back public only when it is public now. One with `unchecked` comes back open only when games may write to it now.
  // So a board that is not there now comes back closed, and one that lost the mark too.
  let boards = 0;
  // What it sends to Steam comes back only when it goes to the same leaderboard now: everybody sees it there.
  // And one that needs signatures or a yes now still needs them, where the game writes to it in the copy too. An app for children has no proofs and no marks on unusual scores.
  const [open, games, signed, proof, atSteam] = [new Set<string>(), new Set<string>(), new Set<string>(), new Set<string>(), new Map<string, number>()];
  // How many old periods stay is the setting of now: what was deleted on purpose goes again, and what a copy would delete stays. Only where the board had the same periods.
  const keeps = new Map<string, Board["board"]>();
  type Board = { board: { key: string; period?: string; one_period?: boolean; keep_periods?: number | null; public?: boolean; unchecked?: boolean; signed?: boolean; proof?: boolean; unusual?: number | null; archived?: boolean; steam?: number | null } };
  const board: Rule = {
    starts: '{"board":',
    see: (line) => {
      boards++;
      const { board } = JSON.parse(line) as Board;
      if (board.public) open.add(board.key);
      if (board.unchecked && !board.archived) games.add(board.key);
      if (board.signed) signed.add(board.key);
      if (board.proof) proof.add(board.key);
      if (board.steam) atSteam.set(board.key, board.steam);
      keeps.set(board.key, board);
    },
    load: (line) => {
      const { board } = JSON.parse(line) as Board;
      const now = keeps.get(board.key);
      const same = now?.period === board.period && !now?.one_period === !board.one_period;
      return [JSON.stringify({ board: { ...board, ...(now && same && (now.keep_periods ?? null) !== (board.keep_periods ?? null) && { keep_periods: now.keep_periods ?? null }), public: !!board.public && open.has(board.key), ...(board.steam && atSteam.get(board.key) !== board.steam && { steam: null }), ...(board.unchecked && signed.has(board.key) && { signed: true }), ...(children && board.unusual && { unusual: null }), ...(children ? board.proof && { proof: false } : board.unchecked && proof.has(board.key) && { proof: true }), ...(board.unchecked && !games.has(board.key) && { archived: true }) } })];
    },
  };

  /** The same for a counter and a league: others can read it again only when they can read it now. One that is off is read by nobody. */
  const onlyWhenRead = (kind: "counter" | "league"): Rule => {
    const read = new Set<string>();
    const of = (line: string) => (JSON.parse(line) as Record<typeof kind, { key: string; public?: boolean; off?: boolean }>)[kind];
    return {
      starts: `{"${kind}":`,
      see: (line) => {
        const one = of(line);
        if (one.public && !one.off) read.add(one.key);
      },
      load: (line) => {
        const one = of(line);
        return [one.public && !read.has(one.key) ? JSON.stringify({ [kind]: { ...one, public: false } }) : line];
      },
    };
  };

  /** A streak or an achievement whose actions a game may send comes back on only when games may send them now, as a board does. So does what an achievement unlocks at Steam. */
  const onlyWhenOpen = (kind: "streak" | "goal"): Rule => {
    const games = new Set<string>();
    const atSteam = new Map<string, string>();
    const of = (line: string) => (JSON.parse(line) as Record<typeof kind, { key: string; unchecked?: boolean; off?: boolean; steam?: string[] }>)[kind];
    return {
      starts: `{"${kind}":`,
      see: (line) => {
        const one = of(line);
        if (one.unchecked && !one.off) games.add(one.key);
        if (one.steam) atSteam.set(one.key, String(one.steam));
      },
      load: (line) => {
        const { steam, ...one } = of(line);
        const [closes, stays] = [one.unchecked && !one.off && !games.has(one.key), steam && atSteam.get(one.key) === String(steam)];
        return [closes || (steam && !stays) ? JSON.stringify({ [kind]: { ...one, ...(stays && { steam }), ...(closes && { off: true }) } }) : line];
      },
    };
  };

  // A player segment sorts people, so one that was turned off stays off. Its app may be made for children by now, and that is not in the copy.
  const segmentsOn = new Set<string>();
  type Segment = { segment: { key: string; off: boolean } };
  const segment: Rule = {
    starts: '{"segment":',
    see: (line) => {
      const { segment } = JSON.parse(line) as Segment;
      if (!segment.off) segmentsOn.add(segment.key);
    },
    load: (line) => {
      const { segment } = JSON.parse(line) as Segment;
      return [segment.off || segmentsOn.has(segment.key) ? line : JSON.stringify({ segment: { ...segment, off: true } })];
    },
  };

  // A name that is stopped now stays stopped, and so do the messages of a player to the developer. A player who said no to player segments stays out of them. One who is hidden now stays hidden, from everyone when the copy or now says so, and one who hid themself stays hidden too. One whom the developer only keeps stays so. Secrets that were ended stay ended. The sign-ins of a player who joined some are those of now, so one that was taken away opens nothing. Taking one away also ends the secrets, so a player whose last one went has a line here too. The text is looked for first, so that only these few lines are read. A `look` can hold the same word, so it is read then.
  // A player who first came after the copy is not in it. They come back with these marks and nothing else (`left`): their no must not depend on when they came. So do both players of a block.
  type Closed = { player: string; handle: string; first_event_at: string; last_day: string | null; imported_on?: string; guest?: true; made_by_game?: true; signed_in?: true; no_name?: true; no_feedback?: true; no_segments?: true; hidden?: "public" | "everyone"; hidden_by_player?: true; restricted_since?: string; secrets_ended?: number; has_block?: true; signed_in_with?: string; sign_ins?: object[]; joins?: number; passkeys?: { id: string }[] };
  const closed = new Map<string, Closed>();
  const stoppedTeams = new Set<string>();
  const player: Rule = {
    starts: PLAYER,
    see: (line) => {
      if (![NO_NAME, NO_FEEDBACK, NO_SEGMENTS, HIDDEN, HID_SELF, RESTRICTED, ENDED, BLOCK, SIGN_INS].some((mark) => line.includes(mark))) return;
      const { player, handle, first_event_at, last_day, imported_on, guest, made_by_game, signed_in, no_name, no_feedback, no_segments, hidden, hidden_by_player, restricted_since, secrets_ended, has_block, signed_in_with, sign_ins, joins, passkeys } = JSON.parse(line) as Closed;
      if (no_name || no_feedback || no_segments || hidden || hidden_by_player || restricted_since || secrets_ended || has_block || sign_ins) closed.set(player, { player, handle, first_event_at, last_day, imported_on, guest, made_by_game, signed_in, no_name, no_feedback, no_segments, hidden, hidden_by_player, restricted_since, secrets_ended, signed_in_with, sign_ins, joins, passkeys });
    },
    load: (line) => {
      if (!closed.size) return [line];
      const { sign_ins: _, ...player } = JSON.parse(line) as Closed;
      const now = closed.get(player.player);
      if (!now) return [line];
      closed.delete(player.player);
      // They were deleted and came back since, so the line of the copy stays out, and `left` brings them with these marks. If it does come in, the marks only add to it.
      if (now.first_event_at > player.first_event_at) closed.set(player.player, now);
      const { no_name, no_feedback, no_segments, hidden_by_player, restricted_since } = now;
      const secrets_ended = Math.max(player.secrets_ended ?? 0, now.secrets_ended ?? 0);
      const joins = Math.max(player.joins ?? 0, now.joins ?? 0);
      const hidden = player.hidden === "everyone" ? player.hidden : now.hidden;
      // Who is no guest now was a guest then, and has a sign-in since. As a guest again they could be merged away, and the sign-in would go with them.
      if (!now.guest) delete player.guest;
      // A guest of the game who has a sign-in since then: their old secret opens nothing.
      if (now.signed_in) delete player.made_by_game;
      // A passkey that is gone now stays gone: the removal of a stranger's sign-in took theirs too.
      if (player.passkeys) player.passkeys = player.passkeys.filter(({ id }) => now.passkeys?.some((one) => one.id === id));
      return [JSON.stringify({ ...player, ...(no_name && { no_name }), ...(no_feedback && { no_feedback }), ...(no_segments && { no_segments }), ...(hidden && { hidden }), ...(hidden_by_player && { hidden_by_player }), ...(restricted_since && { restricted_since }), ...(secrets_ended && { secrets_ended }), ...(now.signed_in && { signed_in: now.signed_in }), ...(now.sign_ins && { sign_ins: now.sign_ins }), ...(joins && { joins }) })];
    },
  };
  type Team = { team: { team: string; no_name?: true } };
  const team: Rule = {
    starts: '{"team":',
    see: (line) => {
      if (!line.includes(NO_NAME)) return;
      const { team } = JSON.parse(line) as Team;
      if (team.no_name) stoppedTeams.add(team.team);
    },
    load: (line) => {
      if (!stoppedTeams.size) return [line];
      const { team } = JSON.parse(line) as Team;
      return [stoppedTeams.has(team.team) ? JSON.stringify({ team: { ...team, no_name: true } }) : line];
    },
  };

  // Where data is sent stays as it is now: a webhook that was removed after the copy must not start to send again.
  let webhooks = 0;
  const webhook: Rule = {
    starts: WEBHOOK,
    see: (line) => {
      webhooks++;
      keep(line);
    },
    load: (line) => {
      // An app without a board and without a webhook was most likely lost. Then those of the copy come back, but turned off:
      // nobody knows if one of them was removed since, and its developer can turn each one on again.
      if (boards || webhooks) return [];
      const { webhook } = JSON.parse(line) as { webhook: { off: number | null } };
      return [JSON.stringify({ webhook: { ...webhook, off: webhook.off ?? Date.now() } })];
    },
  };

  // Actions from or for another game of the studio. An app is on the list only when it is there now, and a rule that sends to one is on only when it is on now and sends there.
  // Players are asked before this, and an app made for children cannot have it, which the copy does not know.
  const from = new Set<string>();
  const senders = new Map<string, string[]>();
  const studioFrom: Rule = {
    starts: '{"studio_from":',
    see: (line) => (JSON.parse(line) as { studio_from: string[] }).studio_from.forEach((app) => from.add(app)),
    load: (line) => {
      const left = (JSON.parse(line) as { studio_from: string[] }).studio_from.filter((app) => from.has(app));
      return left.length ? [JSON.stringify({ studio_from: left })] : [];
    },
  };
  type Sender = { rule: { key: string; off: boolean; do: { app?: string }[] } };
  const appsOf = ({ rule }: Sender) => rule.do.flatMap(({ app }) => app ?? []);
  const sender: Rule = {
    starts: '{"rule":',
    see: (line) => {
      const sent = JSON.parse(line) as Sender;
      if (!sent.rule.off) senders.set(sent.rule.key, appsOf(sent));
    },
    load: (line) => {
      const sent = JSON.parse(line) as Sender;
      const now = senders.get(sent.rule.key);
      return [sent.rule.off || appsOf(sent).every((app) => now?.includes(app)) ? line : JSON.stringify({ rule: { ...sent.rule, off: true } })];
    },
  };

  // Live config stays as it is now, with every value: one that was removed or replaced since the copy may have held a secret by mistake.
  // Only when nothing at all is set up now, the app was most likely lost, and then the values of the copy come back.
  let isSetUp = false;
  const config: Rule = { starts: '{"config":', see: keep, load: (line) => (isSetUp ? [] : [line]) };

  // Game saves stay on or off as they are now, with the day when they were turned off. The saves themselves come back, and then end by that day.
  const saves: Rule = { starts: '{"saves":', see: keep, load: () => [] };

  // The times for how long things stay are those of now: a shorter one that was set after the copy must not get longer again.
  const times: Rule = { starts: '{"times":', see: keep, load: (line) => (isSetUp ? [] : [line]) };

  // The versions of the key that a game signs with are those of now, so one that ended opens nothing again. An app always knows its last version, so one without any was lost, also when somebody set it up again since.
  let signs = false;
  const signing: Rule = { starts: '{"signing":', see: (line) => ((signs = true), keep(line)), load: (line) => (signs ? [] : [line]) };

  // The address of the privacy notice is the one of now. Unique visitors need one, and they can be on only when they are on now, so they never come back without it.
  const notice: Rule = { starts: '{"privacy_url":', see: keep, load: (line) => (isSetUp ? [] : [line]) };

  // Friends as they are now, and not those of the copy: it cannot say who was blocked, removed or turned off since. The app has the setting of now, and the lines of now go in after all players: `again`.
  // Only when nothing at all is set up now, the app was most likely lost. Then those of the copy come back, or every block would be gone. In a copy they stand after all players.
  const friends: Rule[] = [
    { starts: '{"friends":', see: keep, load: (line) => (isSetUp || children ? [] : [line]) },
    { starts: FRIENDS, see: () => {}, load: (line) => (isSetUp || children ? [] : again(line)) },
  ];
  type Bonds = { bonds: { kind: string }[] };
  /**
   * What a line of friends becomes once all players are there. A request does not come back: it can be asked again.
   * The news of a deletion that still waits comes back too: the developer's server has to hear of it, and the older copy does not have it. Nothing for every other line.
   */
  const again = (line: string) => {
    if (line.startsWith(MESSAGE)) {
      const { kind, state } = (JSON.parse(line) as { message: { kind: string; state: string } }).message;
      return kind === "player.deleted" && state === "waiting" ? [line] : [];
    }
    if (!line.startsWith(FRIENDS)) return [];
    const { bonds, ...rest } = JSON.parse(line) as Bonds;
    return [JSON.stringify({ ...rest, bonds: bonds.filter(({ kind }) => kind !== "asked") })];
  };

  const rules: Rule[] = [
    ...friends,
    notice,
    onlyWhenOn('{"unique_visitors":true}'), // Players have to be asked first, so an older copy never turns it on again.
    { starts: '{"sign_in":', see: keep, load: () => [] }, // Codes by email and the sign-in page stay as they are now, with the addresses that players are sent back to. In a new copy somebody sets them again.
    saves,
    times,
    signing,
    onlyWhenOn('{"names":true}'), // The app shows player names.
    { starts: '{"name_settings":', see: keep, load: (line) => (isSetUp ? [] : [line]) }, // How names work stays as it is now: who may set one, and which words are refused.
    { starts: '{"checks":', see: keep, load: () => [] }, // An AI check stays on or off as it is now. In a new copy somebody turns it on again, because it sends names to a model.
    { starts: '{"check_config":', see: keep, load: (line) => (isSetUp ? [] : [line]) }, // The wording of the checks is that of now, and also ours when it is ours now. It turns nothing on, so an app that was lost gets that of the copy.
    onlyWhenOn('{"online":true}'), // And no player shows it after a restore, until they say yes again: restoreFriends.
    onlyWhenOn('{"show_platforms":true}'),
    onlyWhenOn('{"feedback":true}'), // Players may write to the developer. The messages themselves are in no copy: worker/backup.ts.
    board,
    onlyWhenOpen("streak"),
    onlyWhenOpen("goal"),
    onlyWhenRead("counter"),
    onlyWhenRead("league"),
    segment,
    studioFrom,
    sender,
    player,
    team,
    webhook,
    config,
    // The higher number wins in the app, so these come from both.
    { starts: '{"usage":', see: keep, load: same },
    { starts: '{"opens":', see: keep, load: same },
    { starts: '{"visits":', see: keep, load: same },
    { starts: '{"key_use":', see: keep, load: same }, // What a stolen key did has to be known after the restore that repairs it.
  ];
  const ruleOf = (line: string) => rules.find(({ starts }) => line.startsWith(starts));
  const see = (line: string) => {
    isSetUp ||= SETS_UP.test(line);
    ruleOf(line)?.see(line);
  };
  /** The players with something closed whom the copy did not have. Ask after every line of the copy went through `load`. */
  const left = () => [...closed.values()].map(({ passkeys: _, ...player }) => JSON.stringify({ ...player, look: null, look_changed_at: null, entries: [] }));
  return { standing, see, load: (line: string) => ruleOf(line)?.load(line) ?? [line], left, again };
}
