import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { liveApp, madeStudio, worker } from "./agent";

/* One made-up game from its setup file to the deletion of a player, over the real calls: a server that runs the rounds, and players who use the game. */

/** The file as a developer keeps it. */
const FILE = {
  boards: [{ key: "best", title: "Best round", mode: "best", public: true }],
  currencies: [
    { key: "xp", title: "Experience", levels: { first: 10 }, earn: [{ on: "round_done", each: 10 }] },
    { key: "gems", title: "Gems", earn: [{ on: "friend_joined", each: 5 }] },
  ],
  goals: [{ key: "first-round", title: "First round", steps: [{ on: "round_done", count: 1 }] }],
  friends: "codes",
  invites: { minutes: 5 },
  invite_links: { days: 7, web: "https://game.example/?invite={code}", referral: { on: "round_done", counts_as: "friend_joined", most: 3 } },
  groups: [
    { key: "city", title: "City", from: "player", values: ["berlin", "lisbon"], least: 3 },
    { key: "class", title: "Class", from: "server", least: 2 },
  ],
  player_cards: { level: "xp", goals: ["first-round"], numbers: ["board.best"] },
  recent_players: true,
};

it("runs a game with invites, links, groups and cards from start to end", async () => {
  await madeStudio("mates");
  const { secret, key, app } = await liveApp({ user: "owner of mates", workspace: "mates", role: "owner" }, { name: "Mates" });
  const call = async (method: string, path: string, bearer: string, body?: object) => {
    const res = await worker(`${env.AUTH_ORIGIN}/v1${path}`, { method, headers: { ...(bearer && { Authorization: `Bearer ${bearer}` }), "Idempotency-Key": crypto.randomUUID() }, body: body && JSON.stringify(body) });
    const said = (await res.json()) as any;
    expect([method, path, res.status, said.error]).toEqual([method, path, 200, undefined]);
    return said;
  };
  const server = (method: string, path: string, body?: object) => call(method, path, secret, body);
  const round = (player: string, score: number) => server("POST", "/events", { player, occurred_at: new Date().toISOString(), scores: [{ board: "best", score }], actions: [{ name: "round_done" }] });
  const token = async (player: string) => (await server("POST", "/player-tokens", { player })).token as string;
  const game = (method: string, path: string, bearer: string, body?: object) => call(method, `/public/${key}${path}`, bearer, body);

  // A check first, as the guide says. It names what players have to know, and saves nothing.
  const checked = await server("POST", "/setup", { ...FILE, check: true });
  expect(checked.saved).toBe(false);
  expect(checked.needs.map(({ feature }: { feature: string }) => feature)).toEqual(expect.arrayContaining(["friends", "play_invites", "invite_links", "groups", "player_cards", "recent_players"]));
  expect((await server("GET", "/setup")).friends ?? null).toBeNull();
  expect((await server("POST", "/setup", FILE)).saved).toBe(true);
  // The file again changes nothing.
  expect(JSON.stringify(await server("POST", "/setup", FILE))).not.toMatch(/"result":"(created|changed)"/);

  // Ada plays, and shares a link. The page behind it says nothing of her.
  await round("ada", 40);
  const { code, url } = await server("POST", "/players/ada/invite-links", { data: { room: "R1" } });
  expect(url).toBe(`${env.AUTH_ORIGIN}/i/${app.id}/${code}`);
  const page = await (await worker(url)).text();
  expect(page).toContain(`https://game.example/?invite=${code}`);
  expect(page).not.toContain("ada");
  expect(page).not.toContain("R1");

  // Bo is new, sends the code, and counts after the first round.
  await server("POST", "/events", { player: "bo", occurred_at: new Date().toISOString(), actions: [{ name: "opened" }] });
  expect(await server("POST", "/players/bo/invite-links/use", { code })).toMatchObject({ data: { room: "R1" }, from: { player: "ada" }, referral: true });
  expect(await server("GET", "/players/ada/invite-links")).toMatchObject({ links: [{ taken: 1 }], referred: 0 });
  await round("bo", 70);
  expect(await server("GET", "/players/ada/invite-links")).toMatchObject({ referred: 1 });
  const gems = async () => (await server("GET", "/players/ada/progress")).currencies.find((one: { currency: string }) => one.currency === "gems").balance;
  expect(await gems()).toBe(5);
  await round("bo", 80);
  expect(await gems()).toBe(5); // Once.

  // They played together, so Bo finds Ada in the list, and they become friends with a code.
  expect(await server("POST", "/played-together", { players: ["ada", "bo"] })).toEqual({ noted: 2 });
  expect((await server("GET", "/players/bo/friends?list=recent")).people).toEqual([expect.not.objectContaining({ friend: true })]);
  await server("POST", "/players/bo/friends", { code: (await server("POST", "/players/ada/friend-code", {})).code });

  // An invite, there and back.
  await server("PUT", "/players/ada/invites/bo", { data: { room: "R2" } });
  expect((await server("GET", "/players/bo/invites")).to_me).toMatchObject([{ from: { player: "ada" }, data: { room: "R2" }, accepted: false }]);
  expect(await server("POST", "/players/bo/invites/ada/accept", {})).toMatchObject({ data: { room: "R2" } });
  expect((await server("GET", "/players/ada/invites")).from_me).toMatchObject([{ to: { player: "bo" }, accepted: true }]);

  // Groups: the game draws the choice from the catalog, and the board opens with the third player.
  expect((await game("GET", "/catalog", "")).apps[0].groups).toEqual([
    { key: "city", title: "City", from: "player", open: false, values: ["berlin", "lisbon"] },
    { key: "class", title: "Class", from: "server", open: false },
  ]);
  for (const player of ["ada", "bo"]) await server("PUT", `/players/${player}/groups`, { groups: { city: "lisbon" } });
  expect(await game("GET", "/boards/best/groups/city", await token("ada"))).toMatchObject({ of: null, place: null, list: [], least: 3 });
  await round("cy", 55);
  await server("PUT", "/players/cy/groups", { groups: { city: "lisbon", class: "3b" } });
  const ranked = await server("GET", "/boards/best/groups/city?player=cy");
  expect(ranked).toMatchObject({ value: "lisbon", of: 3, place: 2 });
  expect(ranked.list.map(({ player }: { player: string }) => player)).toEqual(["bo", "cy", "ada"]);

  // Ada opens the card of the winner.
  const { list } = await game("GET", "/boards/best/view", "");
  const { cards } = await game("POST", "/player-cards", await token("ada"), { handles: [list[0].handle] });
  expect(cards).toMatchObject([{ handle: list[0].handle, level: { currency: "xp" }, goals: [{ goal: "first-round" }], numbers: { "board.best": 80 } }]);

  // Bo says no to all of it.
  expect(await server("PUT", "/players/bo/friends", { takes_invites: false, in_recent: false })).toMatchObject({ takes_invites: false, in_recent: false });
  expect(await server("PUT", "/players/bo/groups", { on: false })).toEqual({ on: false, groups: {} });
  expect((await server("GET", "/players/ada/friends?list=recent")).people).toEqual([]);

  // Ada leaves. Nothing of her is left with the others.
  expect(await server("DELETE", `/players/ada?occurred_at=${encodeURIComponent(new Date().toISOString())}`)).toMatchObject({ deleted: true });
  expect(await server("GET", "/players/bo/invites")).toEqual({ to_me: [], from_me: [] });
  expect((await server("POST", "/player-cards", { players: ["ada", "cy"] })).cards.map(({ player }: { player: string }) => player)).toEqual(["cy"]);
  expect((await worker(url)).status).toBe(404);
});
