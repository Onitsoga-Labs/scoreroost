import type { z } from "zod";
import type { Room } from "../guard";
import { type GameVersions, type CreationsSetting, type LadderInput, type PartSetting, type PushSetting, type ModuleRoomKindInput, type RoomKindInput, type Setup, type TournamentInput, type sentBy } from "../schemas";
import type { listBoards } from "./board";
import { crashLife } from "./crash";
import { creationsLife } from "./creations";
import { experimentLife } from "./experiment";
import { searchLife } from "./find-match";
import { giftCodesLife } from "./gift-codes";
import { groupsLife } from "./groups";
import { inboxLife } from "./inbox";
import { type Gave, itemsLife } from "./items";
import { linksLife } from "./links";
import { moduleRoomsLife } from "./module-rooms";
import { playInvitesLife, quietInvites } from "./play-invites";
import { playerCardsLife } from "./player-cards";
import { type PurchaseSettings, purchasesLife } from "./purchases";
import { pushLife } from "./push";
import { recentLife } from "./recent";
import { roomsLife } from "./rooms";
import { standInsLife } from "./stand-ins";
import type { Refusal } from "./score";
import { sourcesLife } from "./sources";
import { type Refused, type Rules, type Saved, type TurnedOff, rulesOf } from "./setup";
import { DAY, type Store } from "./store";
import { tournamentLife } from "./tournament";
import { waysLife } from "./ways";

/** The settings of the parts as they are stored. Each is a row of `extra` with kind `part`, so an event reads them with the rest of the setup. */
export type Parts = {
  /** `order`: the keys of the templates, as they were sent. The first one that fits is taken. */
  messages: { inbox_days?: number; order?: string[]; push?: PushSetting | null };
  languages: string[];
  invites: { minutes: number };
  /** `open` and `web`: addresses with `{code}` in them. */
  invite_links: { days: number; open?: string; web?: string; referral?: { on: string | null; counts_as: string; most: number } };
  player_cards: { level: string | null; goals: string[]; numbers: string[] };
  /** Without the numbers: ours. */
  recent_players: { since: number; players?: number; days?: number };
  item_use: { from: z.output<typeof sentBy>; show?: boolean };
  purchases: PurchaseSettings;
  crashes: true;
  game_versions: GameVersions;
  creations: CreationsSetting;
};
/** One of them, or null when it is off. */
export const partOf = <Name extends keyof Parts>(store: Store, name: Name): Parts[Name] | null => (store.extras ? (rulesOf(store).parts[name] ?? null) : null);
/** Writes one, or takes it away with null. Call it only inside `store.change`. */
export function savePart<Name extends keyof Parts>(store: Store, name: Name, value: Parts[Name] | null) {
  if (value === null) {
    const was = store.all("DELETE FROM extra WHERE kind = 'part' AND key = ? RETURNING 1", name).length;
    if (was && name === "messages") store.leave("all"); // Some connections were only for these. Who shows their status opens a new one: online.ts.
  }
  else store.all("INSERT INTO extra (kind, key, title, settings_json) VALUES ('part', ?1, ?1, ?2) ON CONFLICT (kind, key) DO UPDATE SET settings_json = excluded.settings_json WHERE settings_json <> excluded.settings_json", name, JSON.stringify(value));
  store.extras = true;
  store.rules = undefined;
}

/** One thing in a list of a new part. */
export type Listed = { id: number; key: string; title: string; off: boolean };
export type Ladder = Listed & LadderInput;
export type Group = Listed & { from: "server" | "player"; values?: string[]; least: number; open: boolean; /** `forget_since`: the UTC day when it was turned on for values that were there already. */ forget_days?: number; forget_since?: number };
export type RoomKind = Listed & RoomKindInput;
export type ModuleRoomKind = Listed & ModuleRoomKindInput;
export type Tournament = Listed & TournamentInput;
/** The setup as it will be after a save, boards included. */
export type Whole = Rules & { boards: (Omit<ReturnType<typeof listBoards>[number], "locked">)[] };
/** How one setting is saved and said. */
type Setting<Value> = {
  /** What is stored of what was sent. Without it that is what was sent. `old` is null while it is off. */
  stored?(sent: unknown, old: Value | null, now: number): Value;
  /** The other way, for a setup file. Without it that is what is stored. */
  sent?(value: Value, setup: Rules): unknown;
  /** What it does now, in plain sentences. Null is off. */
  words(value: Value | null, after: Whole): string;
};

/** What a part says of a save that can be. `experiments` and `turned_off`: the A/B tests that were sent, and those that end because the file leaves them out. Their part saves them, so it also says what became of them. */
export type Checked = { writes: (() => void)[]; experiments?: Saved[]; turned_off?: TurnedOff[] };

/**
 * What happens to the data of one part. The file of the part exports it, and erase.ts, merge.ts, clean.ts, person.ts, export.ts and the alarm loop over all of them.
 * So a new table needs its lines in worker/end-dates.ts and in the life of its part, and nothing else in the shared files.
 */
export type PartLife = {
  /**
   * Looks at a save, with the whole setup as it will be: why it can't be, or what else has to be written with it. It writes nothing itself.
   * `sent` has only what was sent. `copied`: the setup of another app, which was checked there.
   */
  check?(store: Store, sent: Partial<Setup>, after: Whole, now: number, copied: boolean): Refused | Checked | null;
  /** Its settings. */
  settings?: { [Name in PartSetting]?: Setting<Parts[Name]> };
  /** What one thing of its lists does, in plain sentences. */
  words?: { [List in Exclude<keyof Rules, "parts">]?: (one: Rules[List][number], after: Whole) => string };
  /** A player goes. Both sides of a row that names two. The row of the player is still there, and goes right after it. */
  remove?(store: Store, player: number, now: number): void;
  /** Before the first write of a merge: why it can't be. It writes nothing. `stays` is null when that player is not here yet. */
  clash?(store: Store, guest: number, stays: number | null, how: Joins): Refusal | null;
  /** What the guest has goes to the player who stays. A no on either side wins, and `joinNoes` has done that for the noes in `player`. What is left of the guest goes with `remove`. */
  merge?(store: Store, guest: number, stays: number, now: number, how: Joins): void;
  /** The ends that `APP_TABLES` gives in words, once a day, in a change of its own. True: more is left. */
  clean?(store: Store, now: number): boolean;
  /** Joins the player's own copy. `byGame`: a game asked for it, and not the developer's server. */
  copy?(store: Store, player: number, byGame: boolean): object;
  /** Lines of an export right after the line of the player. */
  playerLines?(store: Store, player: number, noNames: boolean): object[];
  /** And those after all players, from `after` on. `next` is null at the end. */
  appLines?(store: Store, after: string | null, noNames: boolean): { lines: object[]; next: string | null };
  /** The shapes of all these lines. */
  shapes?: z.ZodType[];
  /** Loads one of them. True: it was mine. */
  restore?(store: Store, line: unknown, now: number): boolean;
  /** Once at the end of a restore, before the timers run again. */
  sweep?(store: Store, now: number): void;
  /** When the alarm has something to do, by our clock. `now` is by our clock too. Nobody asks during a restore. */
  due?(store: Store, now: number): number | null;
  /** One piece of it, without an await, in changes of its own. Says how much it did. `room` is null when nobody knows what the app may use. */
  work?(store: Store, now: number, room: Room | null): number;
};
/** How two players become one. `fresh`: the one who stays was not there before. `unsigned`: the guest had no sign-in. `bought`: what the side that gives way still has of its purchases. */
export type Joins = { add?: boolean; keep?: "player" | "guest"; fresh: boolean; unsigned: boolean; bought: Gave };

/** A function, because these files import each other. Items stands before Purchases, and the inbox before what rings. */
export const lives = (): PartLife[] => [
  inboxLife,
  pushLife,
  playInvitesLife,
  linksLife,
  groupsLife,
  recentLife,
  playerCardsLife,
  itemsLife,
  giftCodesLife,
  purchasesLife,
  standInsLife, // Before the rooms: it looks for the seats of a guest.
  roomsLife,
  moduleRoomsLife,
  searchLife,
  tournamentLife,
  crashLife,
  experimentLife,
  creationsLife,
  sourcesLife,
  waysLife,
];

/** Asks every part about a save. */
export function checkParts(store: Store, sent: Partial<Setup>, after: Whole, now: number, copied: boolean): Refused | (Checked & { turned_off: TurnedOff[] }) {
  const all: Checked & { turned_off: TurnedOff[] } = { writes: [], turned_off: [] };
  for (const { check } of lives()) {
    const said = check?.(store, sent, after, now, copied);
    if (said && "refused" in said) return said;
    if (!said) continue;
    all.writes.push(...said.writes);
    all.turned_off.push(...(said.turned_off ?? []));
    if (said.experiments) all.experiments = said.experiments;
  }
  return all;
}
/** The one setting, as its part has it. */
export const settingOf = (name: PartSetting) => lives().find(({ settings }) => settings?.[name])?.settings![name] as Setting<unknown> | undefined;

/** The noes in `player` that came with the parts. `no_creations` is a stop by the developer. A copy of the app and the restore of one go through this list too. */
export const NEW_NOES = ["no_invites", "no_recent", "no_groups", "no_creations"] as const;

/** The noes of a player go to another one: it is the same person. A no to groups also takes the player out of theirs. */
export function joinNoes(store: Store, from: number, to: number) {
  store.all(
    `UPDATE player SET no_invites = max(player.no_invites, g.no_invites), no_recent = max(player.no_recent, g.no_recent), no_groups = max(player.no_groups, g.no_groups), no_creations = max(player.no_creations, g.no_creations)
     FROM (SELECT no_invites, no_recent, no_groups, no_creations FROM player WHERE number = ?) AS g
     WHERE number = ? AND (g.no_invites > player.no_invites OR g.no_recent > player.no_recent OR g.no_groups > player.no_groups OR g.no_creations > player.no_creations)`,
    from,
    to,
  );
  if (store.all("SELECT 1 FROM player WHERE number = ? AND no_invites = 1", to).length) quietInvites(store, to);
  // The line of somebody who chose today stays without a value until the clean-up, or a no and a yes would give new choices.
  const refuses = "(SELECT no_groups FROM player WHERE number = ?1) <> 0";
  store.all(`UPDATE grouped SET value = NULL WHERE player = ?1 AND day = ?2 AND changes > 0 AND value IS NOT NULL AND ${refuses}`, to, Math.floor(store.now() / DAY));
  store.all(`DELETE FROM grouped WHERE player = ?1 AND value IS NOT NULL AND ${refuses}`, to);
}
