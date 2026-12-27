import { type AppObject, appObject } from "./app-object";
import type { Did } from "./app-object/store";
import type { Asked, FileSpot } from "./app-object";
import type { App } from "./apps";
import { cell } from "./app-object/format";

/** Files for a spreadsheet: one board with every entry of the chosen period, the last events, and what players did on each day. */

const COLUMNS = ["period", "place", "player", "score", "tiebreak", "segment", "time", "hidden"];

/** The lines, the best first. Last come the players who are hidden from everyone: they have no place. A refusal is thrown before the first line. */
export async function* csvLines(env: Env, app: App, key: string, asked: Asked, names: boolean): AsyncGenerator<string[]> {
  // The mark says that the text is UTF-8. A spreadsheet needs it only for a name with other letters.
  yield [`${names ? "\uFEFF" : ""}${[...COLUMNS, ...(names ? ["name", "tag"] : [])].join()}`];
  for (let from: FileSpot | null = {}; from; ) {
    const said = await appObject(env, app).boardFile(key, asked, from);
    if ("refused" in said) throw new Error(`The board changed while it was read: ${said.refused}`);
    yield said.list.map(({ period, place, player, score, tiebreak, segment, occurred, hidden, name, tag }) =>
      [period, place, player, score, tiebreak, segment, new Date(occurred).toISOString(), hidden, ...(names ? [name, tag] : [])].map(cell).join(),
    );
    from = said.next;
  }
}

/** The members of a player segment. A piece of the players can have none. */
export async function* segmentLines(env: Env, app: App, key: string): AsyncGenerator<string[]> {
  yield ["player,last_day"];
  for (let from: number | null = 0; from !== null; ) {
    const said: Awaited<ReturnType<AppObject["segmentPage"]>> = await appObject(env, app).segmentPage(key, from);
    if ("refused" in said) throw new Error(`The player segment changed while it was read: ${said.refused}`);
    yield said.players.map(({ player, last_day }) => [player, last_day].map(cell).join());
    from = said.next;
  }
}

const EVENT_COLUMNS = ["event", "received_at", "occurred_at", "key", "player", "kind", "name", "period", "result", "reason", "score", "tiebreak", "amount", "segment"];

/** The last events, the newest first: a line for each score and each action. `event` is the number that the lines of one event share. A refused event has one line, with the board that refused it, and no player. */
export function eventLines(events: Awaited<ReturnType<AppObject["eventsForFile"]>>) {
  const lines = events.flatMap(({ number, received, refused, event }): Parameters<typeof cell>[0][][] => {
    if (!event) return [[number, received, "", "", "", "event", refused?.board, "", "refused", refused?.reason, "", "", "", ""]];
    const { occurred, key, player, segment, scores, actions } = event;
    const start = [number, received, occurred, key, player];
    return [
      ...scores.map(({ board, period, result, reason, score, tiebreak }) => [...start, "board", board, period, result, reason, score, tiebreak, "", segment]),
      ...actions.map(({ name, amount }) => [...start, "action", name, "", "", "", "", "", amount, segment]),
    ];
  });
  return text([EVENT_COLUMNS, ...lines]);
}

/** What players did on each day, the most frequent first. The name of an action has no brackets, so the line for the rest can have them. */
export const actionLines = (days: { day: string; did: string }[]) =>
  text([
    ["day", "action", "times", "amount"],
    ...days.flatMap(({ day, did }) => (JSON.parse(did) as Did[]).sort(([a, n], [b, m]) => Number(!a) - Number(!b) || m - n || (a < b ? -1 : 1)).map(([action, times, amount]) => [day, action || "(others)", times, amount])),
  ]);

const text = (lines: Parameters<typeof cell>[0][][]) => `${lines.map((line) => line.map(cell).join()).join("\n")}\n`;
