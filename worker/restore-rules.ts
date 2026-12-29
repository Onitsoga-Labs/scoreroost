import type { How } from "./app-object/merge";
import { NEW_NOES } from "./app-object/parts";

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
/** And that of the module that judges matches. */
export const MODULE = '{"rules_module":';
/** A purchase at Apple or Google. */
const PURCHASE = '{"purchase":';
/** The lines of what a developer sets up. An app that has lost everything can have new players and usage, but none of these. */
const SETS_UP = /^\{"(board|streak|currency|goal|counter|rule|league|segment|part|listed|experiment|config|webhook|rules_module|names|name_settings|checks|check_config|show_platforms|feedback|friends|online|saves|teams|guest_days|daily_draw_size|times|signing|studio_from|privacy_url|unique_visitors|sign_in)":/;
const NO_NAME = '"no_name":true';
const NO_FEEDBACK = '"no_feedback":true';
const NO_SEGMENTS = '"no_segments":true';
/** The groups and the invite links of one player: app-object/links.ts. */
const SOCIAL = '{"social_of":';
const NOES = NEW_NOES.map((no) => `"${no}":true`);
const HIDDEN = '"hidden":"';
const HID_SELF = '"hidden_by_player":true';
const RESTRICTED = '"restricted_since":"';
const ENDED = '"secrets_ended":';
const SIGN_INS = '"sign_ins":[';
const BLOCK = '"has_block":true';
/** What players are to each other. */
const FRIENDS = '{"friends_of":';
/** Gift codes that were not used yet, and who used one. */
const CODES = '{"codes_of":';
const USED = '{"codes_used_of":';
/** What players have in their inbox, chose about it and took from news. */
const INBOX = '{"inbox_of":';
/** What a player built. Its code follows. */
const CREATION = '{"creation":{"code":"';
/** Who was merged into a player. */
export const MERGED = '{"merged_of":';
/** Of a player who has a sign-in at Google, Apple and the like. */
const SIGNED_IN = '"signed_in":true';
/** A message for a webhook. */
const MESSAGE = '{"message":';

/**
 * `children`: the profile says now that the app is made for children. No copy has that.
 * `since`: the start of the day of the copy. A merge from then on may not be in it. `hash`: what `merged` has of a player's id.
 */
export function restoreRules(children = false, since = 0, hash: (id: string) => string = () => "") {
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
  // So a board that is not there now comes back closed, and one that lost the mark too. Its own page stays off when it is off now.
  let boards = 0;
  // What it sends to Steam comes back only when it goes to the same leaderboard now: everybody sees it there.
  // And one that needs signatures or a yes now still needs them, where the game writes to it in the copy too. An app for children has no proofs and no marks on unusual scores.
  const [open, games, signed, proof, atSteam] = [new Set<string>(), new Set<string>(), new Set<string>(), new Set<string>(), new Map<string, number>()];
  // How many old periods stay is the setting of now: what was deleted on purpose goes again, and what a copy would delete stays. Only where the board had the same periods.
  const keeps = new Map<string, Board["board"]>();
  type Board = { board: { key: string; period?: string; one_period?: boolean; keep_periods?: number | null; public?: boolean; page?: boolean; unchecked?: boolean; signed?: boolean; proof?: boolean; unusual?: number | null; archived?: boolean; steam?: number | null } };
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
      return [JSON.stringify({ board: { ...board, ...(now && same && (now.keep_periods ?? null) !== (board.keep_periods ?? null) && { keep_periods: now.keep_periods ?? null }), public: !!board.public && open.has(board.key), ...(now && !now.page && board.page && { page: false }), ...(board.steam && atSteam.get(board.key) !== board.steam && { steam: null }), ...(board.unchecked && signed.has(board.key) && { signed: true }), ...(children && board.unusual && { unusual: null }), ...(children ? board.proof && { proof: false } : board.unchecked && proof.has(board.key) && { proof: true }), ...(board.unchecked && !games.has(board.key) && { archived: true }) } })];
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

  // A name that is stopped now stays stopped, and so do the messages of a player to the developer. A player who said no to player segments stays out of them, and so with invites, the list of recent players and groups. A maker who was stopped stays stopped. One who is hidden now stays hidden, from everyone when the copy or now says so, and one who hid themself stays hidden too. One whom the developer only keeps stays so. Secrets that were ended stay ended. The sign-ins of a player who joined some are those of now, so one that was taken away opens nothing. Taking one away also ends the secrets, so a player whose last one went has a line here too. The text is looked for first, so that only these few lines are read. A `look` can hold the same word, so it is read then.
  // A player who first came after the copy is not in it. They come back with these marks and nothing else (`left`): their no must not depend on when they came. So do both players of a block.
  type Closed = { player: string; handle: string; first_event_at: string; last_day: string | null; imported_on?: string; guest?: true; made_by_game?: true; signed_in?: true; no_name?: true; no_feedback?: true; no_segments?: true; no_invites?: true; no_recent?: true; no_groups?: true; no_creations?: true; hidden?: "public" | "everyone"; hidden_by_player?: true; restricted_since?: string; secrets_ended?: number; has_block?: true; signed_in_with?: string; sign_ins?: object[]; joins?: number; passkeys?: { id: string }[] };
  const closed = new Map<string, Closed>();
  const stoppedTeams = new Set<string>();
  /** What the line of a player says about them alone, without a score or a look. */
  const pick = (line: string): Closed => {
    const { player, handle, first_event_at, last_day, imported_on, guest, made_by_game, signed_in, no_name, no_feedback, no_segments, no_invites, no_recent, no_groups, no_creations, hidden, hidden_by_player, restricted_since, secrets_ended, signed_in_with, sign_ins, joins, passkeys } = JSON.parse(line) as Closed;
    return { player, handle, first_event_at, last_day, imported_on, guest, made_by_game, signed_in, no_name, no_feedback, no_segments, no_invites, no_recent, no_groups, no_creations, hidden, hidden_by_player, restricted_since, secrets_ended, signed_in_with, sign_ins, joins, passkeys };
  };
  // A guest who signed in after the copy is on the deleted list, and the copy has what they did then. So the guest comes back, and the merge runs again once all players are in: `joins`.
  // `into`: the hash of the id that they went into. `born`: when the one who went was first seen. `said`: whose results they are now.
  type Merge = { into: string; how: How; at: number; born: number; said: string };
  /** By the hash of the one who went, in the order of then. An id can play again and go once more: a sign-in that left an account does. */
  const merges = new Map<string, Merge[]>();
  /** The hashes of those that were deleted by themselves after their last merge. They stay away. */
  const gone = new Set<string>();
  /** Those of them whom the copy has, by the hash: the id, and the merge in which that one went. */
  const back = new Map<string, { id: string; merge: Merge }>();
  /** Who took them in, as they are now. They have to be there, also when the copy does not have them. */
  const takers = new Map<string, Closed>();
  /** Their passkeys. */
  const held = new Set<string>();
  type MergedOf = { merged_of: string; merged: ({ hash: string } & Omit<Merge, "said">)[] };
  const without = (hash: string, at: number) => (merges.get(hash) ?? []).filter((one) => one.at !== at);
  /** The line of a player that `see` had last. Who was merged into them follows. */
  let last = "";
  const merged: Rule = {
    starts: MERGED,
    see: (line) => {
      const { merged_of, merged } = JSON.parse(line) as MergedOf;
      for (const { hash, ...one } of merged) {
        if (one.at < since) continue;
        merges.set(hash, [...without(hash, one.at), { ...one, said: merged_of }].sort((a, b) => a.at - b.at));
        takers.set(merged_of, pick(last));
        takers.get(merged_of)!.passkeys?.forEach(({ id }) => held.add(id));
      }
    },
    load: same,
  };
  /** The merges that the copy has itself. What the guest did is with the player already, and would count twice. Ask after `see` and before `load`. */
  const knows = (line: string) => {
    if (!merges.size || !line.startsWith(MERGED)) return;
    for (const { hash, at } of (JSON.parse(line) as MergedOf).merged) {
      const left = without(hash, at);
      if (left.length) merges.set(hash, left);
      else merges.delete(hash);
    }
  };
  /** Whether a line of the deleted list is only from merges that are not in the copy. A later one is a real deletion, and that one counts. */
  const comesBack = (hash: string, at: number) => {
    const all = merges.get(hash);
    if (all && all.at(-1)!.at < at) gone.add(hash);
    return !!all && !gone.has(hash);
  };
  /** The merge in which the one went who took these in. None when they are there now. */
  const nextOf = (one: Merge) => merges.get(one.into)?.find(({ at }) => at > one.at);
  /** Where a merge that runs again goes. The way goes through everybody who is in the copy, each with the choice of then. Who is not in it is left out, and the choice after them counts. */
  const wayOf = (one: Merge) => {
    let next = nextOf(one);
    for (; next && back.get(one.into)?.merge !== next; next = nextOf(one)) one = next;
    return { to: next ? back.get(one.into)!.id : one.said, how: one.how };
  };
  /** The merges to run again, in the order in which they happened. Ask after the whole copy was loaded. */
  const joins = () =>
    [...back.values()]
      .sort((a, b) => a.merge.at - b.merge.at)
      .flatMap(({ id, merge }) => {
        const { to, how } = wayOf(merge);
        const first = back.get(hash(to))?.merge;
        // Who takes them in went away in an earlier merge themself, and came anew. So the one of now has to be there first.
        const anew = first && first.at < merge.at && takers.get(to);
        return [...(anew ? [alone(anew)] : []), JSON.stringify({ join: { guest: id, player: to, how, at: merge.at } })];
      });

  const player: Rule = {
    starts: PLAYER,
    see: (line) => {
      last = line;
      if (![NO_NAME, NO_FEEDBACK, NO_SEGMENTS, ...NOES, HIDDEN, HID_SELF, RESTRICTED, ENDED, BLOCK, SIGN_INS].some((mark) => line.includes(mark))) return;
      const now = pick(line);
      const { no_name, no_feedback, no_segments, no_invites, no_recent, no_groups, no_creations, hidden, hidden_by_player, restricted_since, secrets_ended, has_block, sign_ins } = JSON.parse(line) as Closed;
      if (no_name || no_feedback || no_segments || no_invites || no_recent || no_groups || no_creations || hidden || hidden_by_player || restricted_since || secrets_ended || has_block || sign_ins) closed.set(now.player, now);
    },
    load: (line) => {
      if (!closed.size && !merges.size) return [line];
      const { sign_ins: _, ...player } = JSON.parse(line) as Closed;
      const id = merges.size ? hash(player.player) : "";
      const merge = gone.has(id) ? undefined : merges.get(id)?.[0];
      if (merge) {
        // An older one by the same id, who was deleted before that. What they did must not go to somebody now.
        if (Date.parse(player.first_event_at) < merge.born) return [];
        back.set(id, { id: player.player, merge });
        // As a guest with nothing but what they did. The sign-ins and the marks of now are those of the player who took them in. A passkey goes along when somebody of them has it now.
        const { signed_in: _in, signed_in_with: _with, made_by_game: _game, joins: _joins, secrets_ended: _ended, restricted_since: _since, ...guest } = player;
        if (guest.passkeys) guest.passkeys = guest.passkeys.filter(({ id }) => held.has(id));
        return [JSON.stringify({ ...guest, guest: true })];
      }
      const now = closed.get(player.player) ?? takers.get(player.player);
      if (!now) return [line];
      closed.delete(player.player);
      takers.delete(player.player);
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
      return [JSON.stringify({ ...player, ...(no_name && { no_name }), ...(no_feedback && { no_feedback }), ...(no_segments && { no_segments }), ...Object.fromEntries(NEW_NOES.filter((no) => now[no]).map((no) => [no, true])), ...(hidden && { hidden }), ...(hidden_by_player && { hidden_by_player }), ...(restricted_since && { restricted_since }), ...(secrets_ended && { secrets_ended }), ...(now.signed_in && { signed_in: now.signed_in }), ...(now.sign_ins && { sign_ins: now.sign_ins }), ...(joins && { joins }) })];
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

  // The module that judges matches is the one of now, and one that was removed since stays away. An app that was lost gets that of the copy: only its developer can send it, and it reaches nothing outside.
  const rulesModule: Rule = { starts: MODULE, see: keep, load: (line) => (isSetUp ? [] : [line]) };

  // The settings of the newer parts and the kinds of groups stay as they are now. A match, a ladder, a tournament and a template come from the copy, as they name boards and goals of it, but each is on only when it is on now.
  // A kind of group with `forget_days` gets no values from any copy: restoreGroups in app-object/groups.ts.
  // Items and products come from the copy as they are, because players have them. An app that was lost gets all of it, but nothing that is on when it is made for children.
  const listedOn = new Set<string>();
  type OfList = { listed: { list: string; one: { key: string; off: boolean } } };
  const parts: Rule[] = [
    { starts: '{"part":', see: keep, load: (line) => (isSetUp || children ? [] : [line]) },
    {
      starts: '{"listed":',
      see: (line) => {
        const { list, one } = (JSON.parse(line) as OfList).listed;
        if (list === "groups") return keep(line);
        if (!one.off) listedOn.add(`${list} ${one.key}`);
      },
      load: (line) => {
        const { list, one } = (JSON.parse(line) as OfList).listed;
        if (list === "groups" && isSetUp) return [];
        const stays = one.off || list === "items" || list === "products" || (isSetUp ? listedOn.has(`${list} ${one.key}`) : !children);
        return [stays ? line : JSON.stringify({ listed: { list, one: { ...one, off: true } } })];
      },
    },
  ];

  // A/B tests stay as they are now, and each one that was planned or ran ends with the restore: experiment.ts.
  const experiments: Rule = { starts: '{"experiment":', see: keep, load: (line) => (isSetUp || children ? [] : [line]) };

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
    // Groups and invite links go the same way: a link that was taken back never comes back. Who came by a link and how many counted come from the copy, as the progress that they earned.
    { starts: SOCIAL, see: () => {}, load: (line) => (isSetUp || children ? [] : again(line)) },
  ];
  // Messages, choices and news of now stay, and those of the copy stay out: nothing comes back that somebody deleted or ended. Only which gifts of news were taken is that of the copy, as the balances are.
  // Whether the gift of a message was taken, `inboxLife` asks the history of the player. Only an app that was lost gets all of it from the copy.
  const inbox: Rule[] = [
    { starts: '{"news":', see: keep, load: (line) => (isSetUp ? [] : [line]) },
    {
      starts: INBOX,
      see: () => {},
      load: (line) => {
        if (!isSetUp) return [line];
        const { inbox_of, news_taken } = JSON.parse(line) as { inbox_of: string; news_taken?: number[] };
        return news_taken ? [JSON.stringify({ inbox_of, news_taken, lines: [] })] : [];
      },
    },
  ];
  type Bonds = { bonds: { kind: string }[] };
  const alone = ({ passkeys: _, ...player }: Closed) => JSON.stringify({ ...player, look: null, look_changed_at: null, entries: [] });
  /** The last line of a player that went through `again`. Their purchases stand after it. */
  let buyer = "";
  /**
   * What a line of friends, gift codes or purchases becomes once all players are there. Everybody who signed in and is there now comes too, also without a result of the copy: their secret opens the player it was made for, and their results can be sent again. A request does not come back: it can be asked again.
   * The news of a deletion that still waits comes back too: the developer's server has to hear of it, and the older copy does not have it. Nothing for every other line.
   */
  const again = (line: string) => {
    if (line.startsWith(MESSAGE)) {
      const { kind, state } = (JSON.parse(line) as { message: { kind: string; state: string } }).message;
      return kind === "player.deleted" && state === "waiting" ? [line] : [];
    }
    if (line.startsWith(CODES) || line.startsWith(USED)) return [line];
    if (line.startsWith(PLAYER)) {
      buyer = line;
      const one = line.includes(SIGNED_IN) ? pick(line) : null; // The text is looked for first, and a `look` can hold it too.
      return one?.signed_in ? [alone(one)] : [];
    }
    if (line.startsWith(MERGED)) return [line];
    // A purchase from after the copy counts again, and one that was refunded since goes. Its player comes too, or they would lose what they paid for.
    if (line.startsWith(PURCHASE)) {
      const { purchase } = JSON.parse(line) as { purchase: { player: string | null } };
      return [...(purchase.player === null ? [] : [alone(pick(buyer))]), JSON.stringify({ purchase: { ...purchase, again: true } })];
    }
    if (line.startsWith(INBOX)) {
      const { news_taken: _, ...rest } = JSON.parse(line) as { news_taken?: number[] };
      return isSetUp ? [JSON.stringify(rest)] : [];
    }
    if (line.startsWith(SOCIAL)) return [line];
    if (line.startsWith(CREATION)) return children ? [] : [line];
    if (!line.startsWith(FRIENDS)) return [];
    const { bonds, ...rest } = JSON.parse(line) as Bonds;
    return [JSON.stringify({ ...rest, bonds: bonds.filter(({ kind }) => kind !== "asked") })];
  };

  // A batch of gift codes that is gone now stays gone. What it gives comes from the copy, and its code, its limit, its end and who may use it are those of now, or a code that was stopped would work again.
  // Its codes that were not used yet are those of now, and who used one is what both say: `again`.
  type Codes = { code_batch: { key: string; code?: string; most?: number; used: number; made: number; from: string; ends: string } };
  const batches = new Map<string, Codes["code_batch"]>();
  const codes: Rule[] = [
    {
      starts: '{"code_batch":',
      see: (line) => {
        const { key, code, most, used, made, from, ends } = (JSON.parse(line) as Codes).code_batch;
        batches.set(key, { key, code, most, used, made, from, ends });
      },
      load: (line) => {
        if (!isSetUp) return [line];
        const { code_batch } = JSON.parse(line) as Codes;
        const now = batches.get(code_batch.key);
        return now ? [JSON.stringify({ code_batch: { ...code_batch, ...now, used: Math.max(now.used, code_batch.used), made: Math.max(now.made, code_batch.made) } })] : [];
      },
    },
    { starts: CODES, see: () => {}, load: (line) => (isSetUp ? [] : [line]) },
  ];

  // What players built stands as it is now: an older copy must not publish words that somebody changed or took away since. Those of now go in after all players: `again`.
  // One that is only in the copy waits for a person again. An app that was lost gets all of them, and one for children none.
  const built = new Set<string>();
  const codeOf = (line: string) => line.slice(CREATION.length, CREATION.length + 8);
  const creations: Rule[] = [
    {
      starts: CREATION,
      see: (line) => void built.add(codeOf(line)),
      load: (line) => {
        if (children || built.has(codeOf(line))) return [];
        if (!isSetUp) return [line];
        const { creation } = JSON.parse(line) as { creation: { state: string } };
        return [creation.state === "down" ? line : JSON.stringify({ creation: { ...creation, state: "waiting", kept: null, look: null } })];
      },
    },
    { starts: '{"creation_marks_of":', see: () => {}, load: (line) => (children ? [] : [line]) },
    { starts: '{"creations_off":', see: keep, load: (line) => (isSetUp || children ? [] : [line]) },
  ];

  const rules: Rule[] = [
    ...creations,
    ...friends,
    ...inbox,
    ...parts,
    ...codes,
    experiments,
    notice,
    { starts: '{"sources_of":', see: () => {}, load: (line) => (children ? [] : [line]) }, // Where a player plays. No app for children has it.
    { starts: '{"signed_in_of":', see: () => {}, load: (line) => (children ? [JSON.stringify({ ...JSON.parse(line), said: [] })] : [line]) }, // And how they signed in at the developer's server. The hashes of older ids stay.
    onlyWhenOn('{"unique_visitors":true}'), // Players have to be asked first, so an older copy never turns it on again.
    { starts: '{"sign_in":', see: keep, load: () => [] }, // Codes by email and the sign-in page stay as they are now, with the addresses that players are sent back to. In a new copy somebody sets them again.
    saves,
    times,
    signing,
    { starts: '{"names":', see: keep, load: () => [] }, // Names are on or off as now, because each one stays as it is now: `keepNames` in app-object/player.ts. In an app that was lost they are off.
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
    merged,
    team,
    webhook,
    rulesModule,
    config,
    // The higher number wins in the app, so these come from both.
    { starts: '{"usage":', see: keep, load: same },
    { starts: '{"source_day":', see: keep, load: same },
    { starts: '{"opens":', see: keep, load: same },
    { starts: '{"visits":', see: keep, load: same },
    { starts: '{"key_use":', see: keep, load: same }, // What a stolen key did has to be known after the restore that repairs it.
  ];
  const ruleOf = (line: string) => rules.find(({ starts }) => line.startsWith(starts));
  const see = (line: string) => {
    isSetUp ||= SETS_UP.test(line);
    ruleOf(line)?.see(line);
  };
  /**
   * The players whom the copy did not have and who come back: with something closed, or because `joins` needs them. Ask after every line of the copy went through `load`, and load it before `joins`.
   * `after`: those whose id was a guest's who was merged, and who came anew since. They come after `joins`, or the two would be one.
   */
  const left = (after = false) => {
    const [olds, needed] = [new Set([...back.values()].map(({ id }) => id)), new Set([...back.values()].map(({ merge }) => wayOf(merge).to))];
    return [...closed.values(), ...[...takers.values()].filter(({ player }) => needed.has(player) && !closed.has(player))].filter(({ player }) => olds.has(player) === after).map(alone);
  };
  return { standing, see, load: (line: string) => ruleOf(line)?.load(line) ?? [line], left, again, knows, comesBack, joins };
}
