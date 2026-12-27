import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { build } from "../scripts/site";
import { HANDLE, LOBBY, MESSAGES, SETUP } from "../site/market/party-games";
import { ARRIVE, BEGIN, type Happening, LEAST, ORDER, type Party, QUESTIONS, SEATS, YOU, saysOf, seenBy, step } from "../site/market/sofa";
import { INVITES, ROOMS } from "../worker/numbers";
import { type Happening as Real, type Kind, type Line, type State, begin, seenBy as seenThere, step as really, wantsAgain } from "../worker/live-room/referee";
import { roomMessage, setup } from "../worker/schemas";
import { LOTS, connect, inApp, last, newGame, players, roomIn, say, settle } from "./rooms";
import { befriend, handleOf, inGame, inside, players as playing, saved } from "./social";
import { invite, listInvites } from "../worker/app-object/play-invites";
import { makeLink, useLink } from "../worker/app-object/links";

/* /party-games plays an evening in the browser. Here the referee of the rooms plays the same one, and the rest of the page is held against real rooms. */

const NOW = Date.parse("2027-01-01T20:00:00Z");
const SECOND = 1000;
const at = (ms: number) => void vi.setSystemTime(NOW + ms);
beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
afterEach(() => void vi.useRealTimers());

const parsed = setup.parse(JSON.parse(SETUP.replaceAll("**", "")));
const kind = parsed.rooms![0]! as Kind;
const lines = (text: string) => text.replaceAll("**", "").split("\n").map((line) => JSON.parse(line));

/** A private room of the page's kind, with the clock in seconds. */
function room(of: Kind = kind) {
  let state: State = begin("private", of, [0], 0, NOW);
  const all: Line[] = [];
  let now = 0;
  const does = (happening: Real, seconds = now) => {
    now = seconds;
    let said = really(state, of, happening, NOW + now * SECOND, () => "seed");
    const { no } = said;
    all.push(...said.lines);
    state = said.state;
    if (state.phase === "starting") {
      said = really(state, of, { start: true }, NOW + now * SECOND, () => "seed");
      all.push(...said.lines);
      state = said.state;
    }
    if (state.phase === "ending") state = really(state, of, { ending: { why: state.verdict!.why, counts: false, result: null }, waits: false }, NOW + now * SECOND, () => "seed").state;
    return no;
  };
  const enter = (...seats: number[]) => seats.forEach((seat) => does({ enter: seat }));
  const ready = (...seats: number[]) => seats.forEach((seat) => does({ say: { ready: true }, seat }));
  let id = 0;
  const pick = (seat: number, pick: number) => does({ say: { id: ++id, round: state.round, move: { pick } }, seat });
  const seen = (seat: number) => all.map((line) => seenThere(line, seat, state, of)).filter((line) => line !== null);
  return { does, enter, ready, pick, seen, all, state: () => state, now: () => now };
}

it("plays the evening as the referee does, for each pick of the visitor", () => {
  expect(LEAST).toBe(kind.seats.least);
  expect(SEATS.length).toBeLessThanOrEqual(kind.seats.most);
  expect(QUESTIONS.length).toBeLessThanOrEqual(kind.rounds);
  expect([...ORDER].sort()).toEqual([1, 2, 3, 4]);
  for (const mine of [0, 1, 2])
    for (const after of [0, 2, 4]) {
      const real = room();
      real.enter(0, 1, 2);
      real.ready(1, 2);
      let party: Party = BEGIN;
      const same = () => {
        expect(party.phase === "open").toBe(real.state().phase === "open");
        if (party.phase === "open") return expect(party.seats.map(({ here, ready }) => [here, ready])).toEqual(real.state().seats.slice(0, 5).map(({ status, ready }) => [status === "here", ready]));
        SEATS.forEach((_, me) => {
          const moves = real.seen(me).filter(({ type, round }) => type === "move" && round === party.round);
          expect(seenBy(party, me)).toEqual(SEATS.map((_, seat) => (moves.find((one) => one.seat === seat)?.move as { pick: number } | undefined)?.pick ?? null));
          expect(real.seen(me).some(({ type, round }) => type === "shown" && round === party.round)).toBe(party.phase === "shown");
        });
      };
      const both = (happening: Happening) => {
        party = step(party, happening);
        if ("join" in happening) real.enter(happening.join);
        else if ("ready" in happening) real.ready(happening.ready);
        else if ("pick" in happening) expect(real.pick(happening.seat, happening.pick)).toBeUndefined();
        same();
      };
      same();
      for (const one of ARRIVE) both(one);
      expect(saysOf(party).button).toBe("I'm ready");
      both({ ready: YOU });
      QUESTIONS.forEach(({ friends, picks }, round) => {
        if (round) party = step(party, { next: true });
        real.does({ tick: true }, real.now() + ROOMS.ahead); // The next round has opened by itself.
        const order = ORDER.toSpliced(Math.min(after, ORDER.length - 1), 0, YOU);
        expect(order.at(-1)).not.toBe(YOU);
        for (const seat of order) both({ seat, pick: seat === YOU ? mine : friends[seat - 1]! });
        expect(party.phase).toBe("shown");
        for (const [i] of picks.entries()) expect(friends.filter((pick) => pick === i).length).toBeLessThanOrEqual(2); // Three eggs fit over one pick.
        for (const name of SEATS) expect(saysOf(party).small.match(new RegExp(`\\b${name}\\b`, "g"))).toHaveLength(1);
      });
    }
});

/** Four in a match whose first round is open. */
function started(of?: Kind) {
  const one = room(of);
  one.enter(0, 1, 2, 3);
  one.ready(0, 1, 2, 3);
  expect(one.state()).toMatchObject({ phase: "running", round: 1, starts: NOW + ROOMS.ahead * SECOND });
  one.does({ tick: true }, ROOMS.ahead);
  return one;
}
it("does what the table says when somebody drops out", () => {
  const back = started();
  back.does({ drop: 1 });
  back.pick(0, 1);
  back.does({ enter: 1 }, 15);
  expect([back.state().seats[1]!.status, back.pick(1, 0)]).toEqual(["here", undefined]);
  // Here, but silent for three rounds of 20 seconds, with 3 between two of them.
  const silent = started();
  for (let round = 1; round <= ROOMS.missed; round++) {
    expect(silent.state().seats[1]!.status).toBe("here");
    for (const seat of [0, 2, 3]) silent.pick(seat, 0);
    expect(silent.state().round).toBe(round);
    silent.does({ tick: true }, silent.now() + kind.round_seconds! + (round < ROOMS.missed ? ROOMS.ahead : 0));
  }
  expect([silent.state().phase, silent.state().seats[1]!.status]).toEqual(["running", "gone"]);
  const alone = started();
  for (const seat of [1, 2, 3]) alone.does({ drop: seat });
  alone.does({ tick: true }, ROOMS.ahead + kind.away_seconds! - 1);
  expect(alone.state().phase).toBe("running");
  alone.does({ tick: true }, ROOMS.ahead + kind.away_seconds!);
  expect(alone.state().phase).toBe("ended");
  expect(started().does({ enter: 5 })).toBe("room_started");
});

it("has a rematch without whoever closed the game or left, and not before everybody else asked", () => {
  for (const leaves of [false, true]) {
    const one = started({ ...kind, rounds: 1 });
    for (const seat of [0, 1, 2, 3]) one.pick(seat, 1);
    expect(one.state().phase).toBe("ended");
    one.does(leaves ? { say: { leave: true }, seat: 3 } : { drop: 3 });
    for (const seat of [0, 1, 2]) {
      expect(wantsAgain(one.state(), kind)).toBe(false);
      one.does({ say: { again: true }, seat });
    }
    expect(wantsAgain(one.state(), kind)).toBe(true);
  }
});

it("lets a big screen sit in without a wait, and shows each move at once with `free`", () => {
  const tv = started();
  tv.does({ say: { done: 1 }, seat: 3 });
  for (const seat of [0, 1, 2]) tv.pick(seat, 1);
  expect(tv.state().round).toBe(2);
  const draw = started({ ...kind, moves: "free" });
  draw.pick(0, 2);
  expect(draw.seen(1).at(-1)).toMatchObject({ type: "move", seat: 0, move: { pick: 2 } });
});

it("keeps what it says about the lobby, the code and the rematch in real rooms", async () => {
  const game = await newGame({ rooms: parsed.rooms });
  const ids = ["host", "mo", "kit", "ada", "bird", "late"];
  await players(game, ids, true);
  await inApp(game, (store) => {
    store.all("UPDATE player SET handle = ? WHERE external_id = 'bird'", HANDLE);
    store.all("UPDATE player SET name = 'Ada', name_tag = 1, look_json = '{\"avatar\":4}' WHERE external_id = 'ada'");
  });
  const made = (await inApp(game, (_, object) => object.makeRoom("host", { kind: "party" }, "k", LOTS))) as { room: string; code: string; expires_at: string };
  expect(Date.parse(made.expires_at)).toBe(NOW + ROOMS.waits.usual * 3_600_000);
  const join = (id: string, code: string) => inApp(game, (_, object) => object.joinRoom(id, { code }, LOTS)) as Promise<any>;
  const open = [await connect(game, "host", made.room)];
  for (const id of ids.slice(1, 5)) {
    expect(await join(id, made.code)).toMatchObject({ room: made.room });
    open.push(await connect(game, id, made.room));
  }
  const [host, , , ada, bird] = open as [typeof open[0], typeof open[0], typeof open[0], typeof open[0], typeof open[0]];
  await say(ada, { ready: true });
  await say(host, { remove: 4 });
  for (const line of lines(LOBBY)) expect(host.heard).toContainEqual(expect.objectContaining(line));
  expect(bird.closed).toHaveLength(1);
  expect(await join("bird", made.code)).toMatchObject({ refused: "wrong_room_code" });
  // Whoever leaves comes back with the same code.
  await say(ada, { leave: true });
  expect(await join("ada", made.code)).toMatchObject({ seat: 3 });
  open[3] = await connect(game, "ada", made.room);
  await say(host, { fill: 1 });
  expect(last(host)).toMatchObject({ type: "computers", seats: [7] });
  await say(host, { fill: 0 });
  const all = open.slice(0, 4);
  for (const one of all) await say(one, { ready: true });
  expect(last(host)).toMatchObject({ type: "round", round: 1 });
  expect(await join("late", made.code)).toMatchObject({ refused: "wrong_room_code" });
  let now = 0;
  for (let round = 1; round <= parsed.rooms![0]!.rounds; round++) {
    at((now += ROOMS.ahead * SECOND));
    for (const one of all) await say(one, { id: round, round, move: { pick: 1 } });
  }
  await settle();
  expect(last(host, "ended")).toMatchObject({ why: "result", counts: false });
  for (const one of all) await say(one, { again: true });
  await settle();
  const { room: next } = last(host, "again");
  expect(await roomIn(game, next)).toMatchObject({ state: "open", ranked: 0 });
  const { seat, code } = (await connect(game, "ada", next)).heard[0];
  expect(seat).toBe(3);
  expect(code).not.toBe(made.code);
  expect(await join("late", code)).toMatchObject({ room: next, state: "open" });
});

it("carries the code in an invite and in a link", () =>
  inside("party", (store) => {
    saved(store, { friends: "codes", invites: {}, invite_links: {} });
    playing(store, "you", "mo");
    befriend(store, "you", "mo");
    const data = { room: "K7MPQXRT" };
    const said = invite(store, inGame(store, "you"), { handle: handleOf(store, "mo") } as never, data, LOTS, store.now()) as { expires_at: string };
    expect(Date.parse(said.expires_at) - Date.now()).toBe(INVITES.minutes.usual * 60_000);
    expect(listInvites(store, inGame(store, "mo"), store.now())).toMatchObject({ to_me: [{ data }] });
    const { code } = makeLink(store, { id: "you" }, data, "app", LOTS, store.now()) as { code: string };
    expect(useLink(store, { id: "mo" }, code, LOTS, store.now())).toMatchObject({ data });
  }));

it("sends messages that a room takes, and is complete without its script", () => {
  for (const line of lines(MESSAGES)) expect(roomMessage.safeParse(line).error, JSON.stringify(line)).toBeUndefined();
  const html = build(undefined, true)["party-games.html"]!;
  expect(html).toMatch(/<button[^>]*id="do"[^>]*hidden/);
  expect(html).toMatch(/<fieldset[^>]*id="picks"[^>]*hidden/);
  const plain = html.replace(/<[^>]+>/g, "").replaceAll("&#x27;", "'");
  for (const words of ["3 of 5 are here", "Ada and Robin still need the code.", "haven't run on a real Cloudflare account", "can't use live rooms"]) expect(plain).toContain(words);
});
