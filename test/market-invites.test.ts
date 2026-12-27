import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BEGIN, CARD, CITIES, COINS, GROUPED, INVITED, LINKS, MOST, PEOPLE, SHOWN, isNew, press, saysOf, stateOf } from "../site/market/came-by-link";
import { WELCOME, invites } from "../site/market/invites";
import { erase } from "../worker/app-object/erase";
import { setGroups } from "../worker/app-object/groups";
import { confirmByServer, linkPage, listLinks, makeLink, useLink } from "../worker/app-object/links";
import { saveEndpoint } from "../worker/app-object/outbox";
import { invite, listInvites, removeInvite } from "../worker/app-object/play-invites";
import { readCards } from "../worker/app-object/player-cards";
import { recentOf } from "../worker/app-object/recent";
import { DAY, type Store } from "../worker/app-object/store";
import { lineOf } from "../worker/consent";
import { LINK_WORDS } from "../worker/link-words";
import { INVITE_LINKS } from "../worker/numbers";
import { event, setup } from "../worker/schemas";
import { build, fileOf } from "../scripts/site";
import { LOTS, MINUTE, NOW, befriend, inGame, inside, play, players, refused, saved } from "./social";

/* /invites decides in the browser who counts. Here the engine gets the same people, the same setups and the same order. */

beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
afterEach(() => void vi.useRealTimers());

const coins = (store: Store, id: string) => store.all<{ amount: number }>("SELECT amount FROM balance JOIN player ON number = player WHERE external_id = ?", id)[0]?.amount ?? 0;
const does = (store: Store, id: string, name: string) => play(store, id, { actions: [{ name, amount: 1 }] });
const referred = (store: Store) => (listLinks(store, { id: "you" }, "app", store.now()) as { referred: number }).referred;
/** The visitor's code, and the four people of the page who typed it. */
function typed(store: Store) {
  saved(store, LINKS);
  for (const { id, minutes } of PEOPLE.toSorted((a, b) => b.minutes - a.minutes)) {
    vi.setSystemTime(NOW - minutes * MINUTE);
    players(store, id);
  }
  vi.setSystemTime(NOW);
  players(store, "you");
  const { code } = makeLink(store, { id: "you" }, { level: 12 }, "app", LOTS, NOW) as { code: string };
  for (const person of PEOPLE) expect(useLink(store, { id: person.id }, code, LOTS, NOW), person.name).toMatchObject({ data: { level: 12 }, referral: isNew(person) });
}

const others = PEOPLE.filter(({ id }) => !BEGIN.includes(id));
const orders = others.flatMap((one) => others.filter((two) => two !== one).map((two) => [one, two, others.find((three) => three !== one && three !== two)!]));
it.each(orders.map((order) => [order.map(({ id }) => id).join(""), order] as const))("counts as the engine does in the order %s, also when it is sent again", (name, order) =>
  inside(`market invites ${name}`, (store) => {
    typed(store);
    does(store, "a", "tutorial_done");
    let done = [...BEGIN];
    for (const person of [...order, PEOPLE[0], ...order]) {
      const result = press(done, person);
      if (result === "counted") done = [...done, person.id];
      does(store, person.id, "tutorial_done");
      expect([person.id, referred(store), coins(store, "you")]).toEqual([person.id, done.length, done.length * COINS]);
      expect(saysOf(done, result)).toMatchObject({ big: `${referred(store)} of ${MOST} counted`, small: expect.stringContaining(`You have ${coins(store, "you")} coins.`) });
      const said = confirmByServer(store, person.id, LOTS, store.now());
      expect(said).toEqual({ old: refused("no_referral"), full: { confirmed: false }, twice: { confirmed: true }, counted: { confirmed: true } }[result]);
      expect(stateOf(done, person, result)).toBe(result === "twice" ? "counted" : result);
    }
    expect(done).toHaveLength(MOST);
  }));

it("draws the line of a new player where the engine does", () =>
  inside("market invites new", (store) => {
    saved(store, LINKS);
    for (const [id, minutes] of [["late", INVITE_LINKS.new_hours * 60], ["just", INVITE_LINKS.new_hours * 60 - 1]] as const) {
      vi.setSystemTime(NOW - minutes * MINUTE);
      players(store, id);
      vi.setSystemTime(NOW);
      players(store, `for ${id}`);
      const { code } = makeLink(store, { id: `for ${id}` }, null, "app", LOTS, NOW) as { code: string };
      expect(useLink(store, { id }, code, LOTS, NOW)).toMatchObject({ referral: isNew({ minutes: minutes as never }) });
    }
  }));

it("counts somebody again who deleted their account and came back, as the list of limits says", () =>
  inside("market invites again", (store) => {
    saved(store, LINKS);
    players(store, "you");
    const { code } = makeLink(store, { id: "you" }, null, "app", LOTS, NOW) as { code: string };
    for (const times of [1, 2]) {
      vi.setSystemTime(NOW + times * DAY);
      does(store, "back", "signed_up");
      expect(useLink(store, { id: "back" }, code, LOTS, store.now())).toMatchObject({ referral: true });
      does(store, "back", "tutorial_done");
      expect(referred(store)).toBe(times);
      vi.setSystemTime(NOW + times * DAY + MINUTE);
      erase(store, "back", store.now(), LOTS, store.now());
    }
  }));

it("pays both players once, sends the webhook, and counts neither an unknown player nor what a game sends", () =>
  inside("market invites both", (store) => {
    saved(store, LINKS);
    saveEndpoint(store, { url: "https://game.example/hook", events: ["referral.done", "invite.sent"], off: false });
    players(store, "you");
    const { code } = makeLink(store, { id: "you" }, null, "app", LOTS, NOW) as { code: string };
    expect(linkPage(store, code, NOW)).toEqual({ open: `nightjar://join/${code}`, web: `https://play.example.com/?invite=${code}` });
    expect(useLink(store, { id: "u_1002" }, code, LOTS, NOW)).toEqual(refused("no_player"));
    does(store, "u_1002", "signed_up");
    expect(useLink(store, { id: "u_1002" }, code, LOTS, NOW)).toMatchObject({ referral: true });
    play(store, "u_1002", { actions: [{ name: "tutorial_done", amount: 1 }], by_game: true });
    expect(referred(store)).toBe(0);
    does(store, "u_1002", "tutorial_done");
    const { player, actions } = event.parse(WELCOME);
    for (let i = 0; i < 2; i++) {
      expect(confirmByServer(store, "u_1002", LOTS, NOW)).toEqual({ confirmed: true });
      play(store, player, { key: "welcome-u_1002", actions });
    }
    expect([coins(store, "you"), coins(store, "u_1002")]).toEqual([COINS, COINS]);
    expect(store.all<{ body: string }>("SELECT body FROM outbox").map(({ body }) => JSON.parse(body))).toMatchObject([{ type: "referral.done", data: { player: "you", times: 1 } }]);
  }));

it("invites a friend for the minutes of the page, and says nothing of a no", () =>
  inside("market invites play", (store) => {
    saved(store, INVITED);
    players(store, "ann", "bob");
    expect(invite(store, { id: "ann" }, { id: "bob" }, null, LOTS, NOW)).toEqual(refused("cannot_invite"));
    befriend(store, "ann", "bob");
    expect(invite(store, { id: "ann" }, { id: "bob" }, null, LOTS, NOW)).toEqual({ invited: true, expires_at: new Date(NOW + INVITED.invites.minutes * MINUTE).toISOString() });
    const mine = () => (listInvites(store, { id: "ann" }, NOW) as { from_me: object[] }).from_me;
    const before = mine();
    expect(removeInvite(store, { id: "bob" }, { id: "ann" }, NOW)).toEqual({ removed: true });
    expect(mine()).toEqual(before);
  }));

it("ranks the cities as the table says", () =>
  inside("market invites cities", (store, object) => {
    saved(store, { ...GROUPED, boards: [{ key: "weekly", title: "Weekly", mode: "best", period: "week", public: true }] });
    for (const { value, players, place } of CITIES)
      for (let i = 1; i <= players; i++) {
        const id = i === place ? "you" : `${value}${i}`;
        play(store, id, { scores: [{ board: "weekly", score: 100 - i }] });
        setGroups(store, inGame(store, id), { groups: { city: value } }, LOTS, NOW);
      }
    const read = (more: object) => object.groupRanking("weekly", undefined, { group: "city", limit: 10, open: true, ...more }, 1_250_000) as any;
    for (const { value, players, place } of CITIES) {
      const said = read({ value, player: "you" });
      const shows = players >= GROUPED.groups[0]!.least;
      expect([value, said.of, said.place, said.list.length > 0]).toEqual([value, shows ? players : null, shows ? place : null, shows]);
      expect(read({ value }).list.length > 0).toBe(shows); // Anyone can read an open one.
    }
    setGroups(store, { id: "you" }, { groups: { class: "7b" } }, LOTS, NOW);
    expect(read({ group: "class", player: "you" })).toMatchObject({ value: "7b", least: 5 });
    expect(read({ group: "class", player: "you", value: "7a" })).toEqual(refused("unknown_group"));
    expect(setGroups(store, inGame(store, "you"), { groups: { class: "7a" } }, LOTS, NOW)).toEqual(expect.objectContaining({ refused: "server_only" }));
  }));

it("shows a card that the setup of the page makes", () =>
  inside("market invites card", (store) => {
    const goal = (key: string, title: string) => ({ key, title, steps: [{ on: "match_won", count: 1 }] });
    saved(store, {
      ...CARD,
      currencies: [{ key: "xp", title: "XP", levels: { first: 100 }, earn: [{ on: "match_won", each: 13 }] }],
      goals: CARD.player_cards.goals.map((key, i) => goal(key, SHOWN.goals[i]![0])),
      streaks: [{ key: "daily", title: "Daily", on: "match_won" }],
      counters: [{ key: "wins", title: "Wins" }],
      rules: [{ key: "win", title: "Win", on: "match_won", do: [{ add: "wins", amount: 1 }] }],
    });
    for (let day = SHOWN.days - 1; day >= 0; day--) {
      vi.setSystemTime(NOW - day * DAY);
      for (let i = 0; i < SHOWN.wins / SHOWN.days; i++) does(store, "ann", "match_won");
    }
    const { cards } = readCards(store, null, ["ann"], NOW) as any;
    expect(cards).toMatchObject([{ level: { level: SHOWN.level }, goals: SHOWN.goals.map(([title]) => ({ title })), numbers: { "streak.daily": SHOWN.days, "counter.wins": SHOWN.wins } }]);
    expect(recentOf(store, { number: 1, no_recent: 0 }, NOW)).toEqual([]);
  }));

it("sends setups that the real schema takes, and names what an app for children can have", () => {
  for (const sent of [LINKS, INVITED, GROUPED, CARD]) expect(setup.safeParse(sent).success).toBe(true);
  for (const name of ["play_invites", "invite_links", "groups", "recent_players", "player_card_numbers"] as const) expect(lineOf(name).children, name).toBeTruthy();
  expect(lineOf("player_cards").children).toBeUndefined();
});

it("is complete without the script, and has the words of the real page behind a link", () => {
  const html = build(undefined, true)[fileOf(invites.path)]!;
  const came = html.slice(html.indexOf('id="came"'), html.indexOf("<dl"));
  expect(came.match(/<button[^>]*>/g)).toHaveLength(PEOPLE.length + 1);
  for (const button of came.match(/<button(?![^>]*id="over")[^>]*>/g)!) expect(button).toContain('hidden=""');
  expect(came).toMatch(/<p class="over" hidden="">/);
  expect(came.match(/<p class="is" data-is="\w+">/g)).toEqual(PEOPLE.map((person) => `<p class="is" data-is="${stateOf(BEGIN, person)}">`));
  expect(came).toContain(saysOf(BEGIN).small);
  for (const words of [LINK_WORDS.open, LINK_WORDS.web, LINK_WORDS.how]) expect(html).toContain(words);
});
