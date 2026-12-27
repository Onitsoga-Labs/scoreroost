import { looksOf } from "../looks";
import { listBoards, plainBoard } from "./board";
import { counterValue } from "./counter";
import { balanceOf } from "./currency";
import { type Person, type Side, personOf, sideOf } from "./friends";
import { passed, progressOfPlayer, uncheckedOf } from "./goal";
import { levelOf } from "./level";
import { no } from "./made";
import { type PartLife, type Whole, partOf } from "./parts";
import { periodOf } from "./period";
import { stored } from "./schema";
import type { Refusal } from "./score";
import { rulesOf, sentGoal } from "./setup";
import { rowOf, standingOf } from "./streak";
import { type Store, numberOf as numberOfPlayer } from "./store";

/** What a player shows to others: a level, some goals and some numbers, as the developer chose them. */

/** One player for whoever may see them. With `player`, our caller's own id, only for a server. */
export type Card = Person & {
  level?: { currency: string; level: number; title: string };
  goals: { goal: string; title: string; icon: string | null; level: number; unchecked?: true }[];
  numbers: Record<string, number | null>;
};

/** The boards that a card can show: what everybody can read already. */
const canShow = (setup: Pick<Whole, "boards" | "ladders">, key: string) => plainBoard(setup, key) ?? (setup.boards.find((one) => one.key === key)!.public ? null : { refused: "wrong_board" as const, board: key, because: "private" });

/** The cards of these players, each read by its keys. Who may not be seen is left out, and nobody says who that was. `viewer`: who looks, or null for a server. */
export function cardsOf(store: Store, viewer: number | null, players: number[], now: number): Card[] {
  const settings = partOf(store, "player_cards");
  if (!settings) return [];
  const setup = rulesOf(store);
  const boards = settings.numbers.some((name) => name.startsWith("board.")) ? listBoards(store) : [];
  // `kind <> 'friend'`: only so does the index serve.
  const blocked = new Set(
    viewer === null ? [] : store.all<{ other: number }>("SELECT other FROM bond WHERE player = ?1 AND kind = 'block' UNION SELECT player FROM bond WHERE kind = 'block' AND kind <> 'friend' AND other = ?1", viewer).map(({ other }) => other),
  );
  const currency = setup.currencies.find((one) => one.key === settings.level && !one.off && one.levels);
  const goals = settings.goals.flatMap((key) => setup.goals.find((one) => one.key === key && !one.off && !one.secret && one.for === "player") ?? []);

  /** Null for what is off now, and for what the player does not have. */
  const numberOf = (player: number, name: string): number | null => {
    const [kind, key] = [name.slice(0, name.indexOf(".")), name.slice(name.indexOf(".") + 1)];
    if (kind === "balance") {
      const one = setup.currencies.find((one) => one.key === key && !one.off);
      return one ? balanceOf(store, player, one.id) : null;
    }
    if (kind === "counter") {
      const one = setup.counters.find((one) => one.key === key && !one.off && !one.secret && one.for === "player");
      return one ? counterValue(store, one, player, now) : null;
    }
    if (kind === "streak") {
      const one = setup.streaks.find((one) => one.key === key && !one.off);
      return one ? standingOf(one, rowOf(store, player, one.id), now, 0).run : null;
    }
    const board = canShow({ boards, ladders: setup.ladders }, key) ? undefined : boards.find((one) => one.key === key);
    const period = board && periodOf(board, undefined, now);
    if (!board || period == null) return null;
    // Below 0 stands the entry of somebody who is hidden from everyone. Only they get here with one.
    const [entry] = store.all<{ score: number }>("SELECT score FROM entry CROSS JOIN board ON id = abs(entry.board) WHERE player = ? AND key = ? AND period = ?", player, key, period);
    // A score that the board lists for nobody is only for the player.
    const lists = entry && (board.list_from === null || player === viewer || entry.score >= stored(board.order, board.list_from));
    return lists ? stored(board.order, entry.score) : null;
  };

  return [...new Set(players)].flatMap((number): Card[] => {
    const row = sideOf(store, number) as Side | undefined;
    if (!row || (number !== viewer && (row.hidden || row.restricted || blocked.has(number)))) return [];
    const progress = goals.length ? progressOfPlayer(store, number) : new Map();
    return [
      {
        ...personOf(store, row, viewer !== null),
        ...(currency && { level: { currency: currency.key, level: levelOf(currency.levels, balanceOf(store, number, currency.id)).level!, title: currency.title } }),
        goals: goals.flatMap((goal) => {
          const has = progress.get(goal.id);
          if (!has?.level || passed(goal, has.period, now)) return [];
          return [{ goal: goal.key, title: goal.title, icon: looksOf(store.origin, "goal", sentGoal(goal)).icon, level: has.level, ...uncheckedOf(goal) }];
        }),
        numbers: Object.fromEntries(settings.numbers.map((name) => [name, numberOf(number, name)])),
      },
    ];
  });
}

/** The cards of the players that a call names: a server by its own ids, and a player in a game by handles. `viewer`: the id of that player, or null for the server. */
export function readCards(store: Store, viewer: string | null, names: string[], now: number): Refusal | { cards: Card[] } {
  if (!partOf(store, "player_cards")) return no(store, { refused: "part_off", part: "player_cards" });
  const found = store.all<{ number: number }>(`SELECT number FROM json_each(?) AS one CROSS JOIN player ON ${viewer === null ? "external_id" : "handle"} = one.value ORDER BY one.key`, JSON.stringify(names));
  return { cards: cardsOf(store, viewer === null ? null : (numberOfPlayer(store, viewer) ?? 0), found.map(({ number }) => number), now) };
}

const wrong = (field: string, message: string) => ({ refused: "bad_request" as const, issues: [{ field: `player_cards.${field}`, message }] });

export const playerCardsLife: PartLife = {
  settings: {
    player_cards: {
      words(value) {
        if (!value) return "Players have no cards.";
        const shows = [value.level && `the level of \`${value.level}\``, value.goals.length && `${value.goals.length === 1 ? "1 achievement or quest" : `up to ${value.goals.length} achievements and quests`}`, ...value.numbers.map((name) => `\`${name}\``)].filter(Boolean);
        return `Any player can see the card of another one: the name and look${shows.length ? `, and ${shows.join(", ")}` : ""}. A player who hides from public boards has no card for others.`;
      },
    },
  },
  // Only what is one player's own, and what others may know. What is turned off or hidden later leaves the cards by itself.
  check(_, { player_cards: sent }, after, __, copied) {
    if (!sent || copied) return null;
    const currency = after.currencies.find((one) => one.key === sent.level);
    if (sent.level !== null && !currency) return { refused: "unknown_currency", currency: sent.level };
    if (currency && !currency.levels) return wrong("level", `The currency \`${sent.level}\` has no levels.`);
    for (const [i, key] of sent.goals.entries()) {
      const goal = after.goals.find((one) => one.key === key);
      if (!goal) return { refused: "unknown_goal", goal: key };
      if (goal.secret || goal.for !== "player") return wrong(`goals.${i}`, `\`${key}\` can't stand on a card, because it is ${goal.secret ? "secret" : "not of one player"}.`);
    }
    for (const [i, name] of sent.numbers.entries()) {
      const [kind, key] = name.split(".") as [string, string];
      if (kind === "balance" && !after.currencies.some((one) => one.key === key)) return { refused: "unknown_currency", currency: key };
      if (kind === "streak" && !after.streaks.some((one) => one.key === key)) return { refused: "unknown_streak", streak: key };
      if (kind === "counter") {
        const counter = after.counters.find((one) => one.key === key);
        if (!counter) return { refused: "unknown_counter", counter: key };
        if (counter.secret || counter.for !== "player") return wrong(`numbers.${i}`, `\`${name}\` can't stand on a card, because it is ${counter.secret ? "secret" : "not of one player"}.`);
      }
      const no = kind === "board" && canShow(after, key);
      if (no) return no.because === "missing" ? { refused: "unknown_board", board: key } : no;
    }
    return null;
  },
};
