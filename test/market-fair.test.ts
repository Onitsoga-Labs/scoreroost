import { runInDurableObject } from "cloudflare:test";
import { renderToStaticMarkup } from "react-dom/server";
import { env } from "cloudflare:workers";
import { beforeAll, expect, it, vi } from "vitest";
import { BOARD, CHEAT, CLEVER, type Level, PLAYERS, answer, seen, stopped } from "../site/market/gates";
import { NAMES } from "../site/market/control";
import { fairPlay } from "../site/market/fair-play";
import { appObject } from "../worker/app-object";
import { boardFor, saveBoards } from "../worker/app-object/board";
import { hidePlayer } from "../worker/app-object/hidden";
import { startRun } from "../worker/app-object/run";
import { countEvent } from "../worker/app-object/score";
import { publicTop, publicView } from "../worker/app-object/view";
import { UNUSUAL } from "../worker/numbers";
import { board as boardInput } from "../worker/schemas";
import { verdictOf } from "../worker/clef-words";
import { checkName } from "../worker/player-name";
import measured from "./name-test.json";
import { room } from "./room";

/* /fair-play lets a false score run into the limits of a board, and hides a player. Here the engine does the same. */

const NOW = Date.parse("2026-12-22T12:00:00Z");
beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
const LOTS = room(1e9);

it("refuses what the board refuses, with the same answer, and lets the rest through", () =>
  runInDurableObject(appObject(env, { id: "market-gates", jurisdiction: "eu" }), ({ store }) => {
    expect(saveBoards(store, [boardInput.parse(BOARD)], false, NOW)).toMatchObject({ saved: true });
    const met = new Set<number | null>();
    let n = 0;
    for (const code of [true, false])
      for (const seconds of [1, 19, 20, 21, 39, 40, 47, 48, 50, 60, 120])
        for (const score of [10, 190, 200, 210, 390, 400, 450, 480, 500, 510, 1000]) {
          const player = `p${n++}`;
          const at = NOW + seconds * 1000;
          const run = code ? (startRun(store, { player, board: "arcade" }, LOTS, NOW) as { run: string }).run : undefined;
          const said = countEvent(store, { player, key: "k", at, scores: [{ board: "arcade", score, run }] }, LOTS, at);
          const sent = { score, seconds, code };
          expect([sent, said]).toEqual([sent, { duplicate: false, scores: [answer(sent)] }]);
          met.add(stopped(sent)?.gate ?? null);
        }
    expect([...met].sort()).toEqual([0, 1, 2, 3, null]);
    expect(stopped(CLEVER)).toBeNull();
  }));

it("shows a hidden player to everybody and to themself as the page does", () =>
  runInDurableObject(appObject(env, { id: "market-hidden", jurisdiction: "eu" }), ({ store }) => {
    saveBoards(store, [boardInput.parse({ key: "week", title: "Week", mode: "best", public: true })], false, NOW);
    const board = boardFor(store, "week")!;
    for (const { i, score } of PLAYERS) countEvent(store, { player: `${i}`, key: "k", at: NOW, scores: [{ board: "week", score }] }, LOTS, NOW);
    const part = { periods: [""] };
    const scoreOf = (i: number) => PLAYERS[i]!.score;
    for (const from of ["nobody", "public", "everyone", "nobody"] as Level[]) {
      expect(hidePlayer(store, `${CHEAT}`, from, room(1e9), NOW)).toEqual({ hidden: from });
      const { everybody, self } = seen(from);
      const lines = ({ of, list }: typeof self) => ({ of, list: list.map(({ i, place }) => [place, scoreOf(i)]) });
      for (const real of [publicTop(store, board, part, 100), publicView(store, board, part)]) expect([from, lines(everybody)]).toEqual([from, { of: real.of, list: real.list.map(({ place, score }) => [place, score]) }]);
      const own = publicView(store, board, part, `${CHEAT}`);
      expect([from, lines(self), 3]).toEqual([from, { of: own.of, list: own.list.map(({ place, score }) => [place, score]) }, own.place]);
    }
  }));

it("marks a score that is far better than usual, and still counts it, as the page says", () =>
  runInDurableObject(appObject(env, { id: "market-unusual", jurisdiction: "eu" }), ({ store }) => {
    const page = renderToStaticMarkup(fairPlay.body as Parameters<typeof renderToStaticMarkup>[0]);
    expect(page).toContain("Marked scores still count, because a great player can get a mark too.");
    saveBoards(store, [boardInput.parse({ key: "week", title: "Week", mode: "best", public: true, unusual: UNUSUAL.usual })], false, NOW);
    const send = (player: string, score: number) => countEvent(store, { player, key: "k", at: NOW, scores: [{ board: "week", score }] }, LOTS, NOW) as { scores: object[] };
    for (let i = 0; i < 40; i++) expect(send(`p${i}`, 100 + i).scores[0]).not.toHaveProperty("unusual");
    expect(send("far", 9000).scores[0]).toMatchObject({ result: "counted", unusual: true });
    const board = boardFor(store, "week")!;
    const top = publicTop(store, board, { periods: [""] }, 100);
    expect(top.list[0]).toMatchObject({ place: 1, score: 9000 });
    expect(JSON.stringify(top)).not.toContain("unusual");
  }));

it("says of each name what the real models said when they were measured, and which one they got wrong", () => {
  const top = (numbers: object | null) => (numbers ? Math.max(...(Object.values(numbers) as number[])) : undefined);
  for (const { name, result, wrong } of NAMES) {
    const { want, flash, clef2 } = measured.find((one) => one.name === name)!;
    expect([name, checkName(name)]).toEqual([name, { name }]); // Our own list of words lets it through, so the model is asked.
    expect([name, verdictOf(top(flash)!, top(clef2)), want === "ok" && result === "refuse"]).toEqual([name, result, !!wrong]);
  }
});
