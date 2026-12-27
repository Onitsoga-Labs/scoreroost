import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { appObject } from "../worker/app-object";
import { saveBoards } from "../worker/app-object/board";
import { hidePlayer } from "../worker/app-object/hidden";
import { countEvent } from "../worker/app-object/score";
import { filePiece, top } from "../worker/app-object/view";
import { boardFor } from "../worker/app-object/board";
import { cell } from "../worker/app-object/format";
import { actionLines, eventLines } from "../worker/csv";
import { action, board as boardSchema } from "../worker/schemas";
import { eventsForFile } from "../worker/app-object/person";
import { actionDays } from "../worker/app-object/stats";
import { DAY, type Store } from "../worker/app-object/store";
import { room } from "./room";

const NOW = Date.parse("2026-12-23T12:00:00Z");
const appOf = (id: string) => appObject(env, { id, jurisdiction: "eu" });
const inside = <T>(id: string, run: (store: Store) => T) => runInDurableObject(appOf(id), (app) => run(app.store));

describe("a value of the file", () => {
  it("quotes what needs it, disarms a formula, and leaves a number below 0 alone", () => {
    expect(["=1+1", "+1", "-1", "@a", "\tx", "\rx"].map(cell)).toEqual(["'=1+1", "'+1", "'-1", "'@a", "'\tx", '"\'\rx"']);
    expect([-5, 0, null, undefined, "a,b", 'say "hi"', "a\nb", "a-b"].map(cell)).toEqual(["-5", "0", "", "", '"a,b"', '"say ""hi"""', '"a\nb"', "a-b"]);
  });
});

describe("the last events as a file", () => {
  const send = (store: Store, key: string, at: number, more: object) => countEvent(store, { player: "p", key, at, ...more } as Parameters<typeof countEvent>[1], room(1e6), at);

  it("has the header alone while there is none, and no line past its end, also before the clean-up", () =>
    inside("csv-events", (store) => {
      const lines = (now: number) => eventLines(eventsForFile(store, now)).trimEnd().split("\n").slice(1);
      expect(eventLines(eventsForFile(store, NOW))).toBe("event,received_at,occurred_at,key,player,kind,name,period,result,reason,score,tiebreak,amount,segment\n");
      send(store, "one", NOW, { actions: [{ name: "go", amount: 1 }] });
      send(store, "one", NOW, { actions: [{ name: "go", amount: 1 }] }); // The same again is in no log.
      send(store, "two", NOW, { scores: [{ board: "nope", score: 1 }] });
      expect(lines(NOW)).toEqual([
        "1,2026-12-23T12:00:00.000Z,,,,event,nope,,refused,unknown_board,,,,",
        "0,2026-12-23T12:00:00.000Z,2026-12-23T12:00:00.000Z,one,p,action,go,,,,,,1,",
      ]);
      expect(lines(NOW + 7 * DAY)).toHaveLength(2);
      expect(lines(NOW + 7 * DAY + 1)).toEqual([]);
    }));
});

describe("the actions of each day as a file", () => {
  it("has the rest under a name that no action can have, leaves out a day that was not counted, and starts on the first day asked for", () =>
    inside("csv-actions", (store) => {
      const day = (day: string, did: string | null) => store.all("INSERT INTO usage_day (day, events, requests, players, month_players, refused_json, rows_written, actions_json) VALUES (?, 1, 0, 1, 1, '{}', 1, ?)", day, did);
      day("2026-12-20", '[["old",1,1]]');
      day("2026-12-21", null);
      day("2026-12-22", '[["",7,9],["a",2,5],["b",3,3],["c",2,2]]');
      day("2026-12-23", "[]");
      const file = (days: number) => actionLines(actionDays(store, NOW, days));
      expect(file(3)).toBe("day,action,times,amount\n2026-12-22,b,3,3\n2026-12-22,a,2,5\n2026-12-22,c,2,2\n2026-12-22,(others),7,9\n");
      expect(file(4)).toContain("2026-12-20,old,1,1");
      expect(action.safeParse({ name: "(others)" }).success).toBe(false);
    }));
});

describe("a board in pieces", () => {
  it.each(["shared", "tiebreak"] as const)("has the lines and the places of the list, whatever the size of a piece, with ties %s", (ties) =>
    inside(`csv-${ties}`, (store) => {
      saveBoards(store, [boardSchema.parse({ key: "b", title: "B", mode: "best", ties, list_from: 3 })], false, NOW);
      for (let i = 0; i < 90; i++) countEvent(store, { player: `p${i}`, key: "one", at: NOW, scores: [{ board: "b", score: (i * 7) % 13, tiebreak: i % 3 }] }, room(1e6), NOW);
      hidePlayer(store, "p1", "public", room(1e9), NOW);
      hidePlayer(store, "p3", "everyone", room(1e9), NOW); // Its score is 8.
      const board = boardFor(store, "b")!;
      const part = { periods: [""] };
      const real = top(store, board, part, 100).list.map(({ player, place, score, hidden }) => ({ player, place, score, hidden }));
      for (const size of [1, 7, 100]) {
        const got: object[] = [];
        for (let from: Parameters<typeof filePiece>[3] | null = {}; from; ) {
          const piece = filePiece(store, board, part, from, size);
          got.push(...piece.list.map(({ player, place, score, hidden }) => ({ player, place, score, hidden })));
          from = piece.next;
        }
        expect(got, String(size)).toEqual([...real, { player: "p3", place: null, score: 8, hidden: "everyone" }]);
      }
    }));
});
