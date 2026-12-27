/*
 * The level in the opening of /player-levels: eight pieces of wire, and what players can open after each press.
 * It is the way of a creation with `show: "after_person"`. test/market-player-levels.test.ts sends the same presses to the engine.
 * shortcut: it has no limit of changes in a day. The engine stops at `CREATIONS.day`, and nobody presses that long here.
 */

export const CODE = "K7MPQ2XR";
export const PLAYS = 3;
/** What a piece can be, by its number in the level. */
export const HEIGHTS = ["gap", "low", "middle", "high"] as const;

/** `wire` is what the visitor sees, and `sent` what the maker published last. */
export type Level = { wire: number[]; sent: number[]; version: number; state: "shown" | "waiting" };
export const BEGIN: Level = { wire: [2, 2, 0, 1, 1, 3, 0, 2], sent: [2, 2, 0, 1, 1, 3, 0, 2], version: 1, state: "shown" };

/** The level as a game sends it. */
export const contentOf = (wire: number[]) => JSON.stringify({ wire });
export const isChanged = ({ wire, sent }: Level) => contentOf(wire) !== contentOf(sent);

/** The next height of one piece. The maker and the players stand on the two ends, so those are never a gap. */
export function press(level: Level, piece: number): Level {
  const end = piece === 0 || piece === level.wire.length - 1;
  return { ...level, wire: level.wire.map((height, i) => (i !== piece ? height : height === 3 ? Number(end) : height + 1)) };
}
export const publish = (level: Level): Level => (isChanged(level) ? { ...level, sent: level.wire, version: level.version + 1, state: "waiting" } : level);
export const approve = (level: Level): Level => ({ ...level, state: "shown" });

/** What stands beside the level. `does`: what the button would do now, or null while there is nothing to do. */
export function saysOf(level: Level): { big: string; small: string; button: string; does: "publish" | "approve" | null } {
  const { version, state } = level;
  if (isChanged(level)) return { big: "Changed, but not sent yet", small: state === "shown" ? `Players still get version ${version}.` : `Version ${version} still waits, and no other player can open it.`, button: "Publish the change", does: "publish" };
  if (state === "waiting") return { big: "Waiting for your yes", small: `Version ${version}, same code. No other player can open it yet.`, button: "Approve it", does: "approve" };
  return { big: "Players can open it", small: `Version ${version}. ${PLAYS} players have played it${version > 1 ? ", and each one counts once" : ""}.`, button: "Publish the change", does: null };
}

export const nameOfPiece = (wire: number[], i: number) => `Piece ${i + 1} of ${wire.length}: ${HEIGHTS[wire[i]!]}`;
export const inWords = (wire: number[]) => `A level of ${wire.length} pieces, from left to right: ${wire.map((height) => HEIGHTS[height]).join(", ")}.`;

/** The classes of one piece: its height, and a post on each side where the wire beside it is lower or missing. The window's edges have none. */
export const looksOf = (wire: number[], i: number) => ["place", `h${wire[i]}`, i > 0 && wire[i - 1]! < wire[i]! && "left", i < wire.length - 1 && wire[i + 1]! < wire[i]! && "right"].filter(Boolean).join(" ");
