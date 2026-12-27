import { env } from "cloudflare:workers";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { appObject } from "../worker/app-object";
import type { PlayerInfo } from "../worker/contract";
import { setup } from "../worker/schemas";
import { liveApp, madeStudio } from "./agent";
import { appNow, room } from "./room";

/* The part about friends on the page of a player: how many, and never who. All ids are made up. */

let clear = true;
vi.mock("../src/app", () => ({ useApp: () => ({ app: { id: "a1", may: { clear } }, at: "/api/apps/a1", reload: async () => {} }), Words: ({ children }: { children: unknown }) => children, why: () => "", short: () => "" }));
vi.mock("../src/shell", () => ({ useMe: () => ({}), useStudio: () => ({}), useApps: () => ({}) }));
const { FriendsOf } = (await Object.values(import.meta.glob("../src/players.tsx"))[0]!()) as Record<string, never>;
const draw = (player: Partial<PlayerInfo>) => renderToStaticMarkup(createElement(FriendsOf!, { player } as never));
const facts = (html: string) => Object.fromEntries([...html.matchAll(/<dt>(.*?)<\/dt><dd>(.*?)<\/dd>/g)].map(([, name, value]) => [name, value]));

it("says how many friends a player has, and never who they are", async () => {
  await madeStudio("friends-page");
  const { app: made } = await liveApp({ user: "owner of friends-page", workspace: "friends-page", role: "owner" });
  const object = appObject(env, await appNow(made.id));
  const LOTS = room(1e9);
  await object.saveSetup(setup.parse({ friends: "open", boards: [{ key: "best", title: "Best", mode: "best" }] }), LOTS);
  const others = ["u_one", "u_two", "u_three", "u_four", "u_five"];
  for (const player of ["u_ann", ...others, "u_alone"]) await object.record({ player, key: player, at: Date.now(), scores: [{ board: "best", score: 1 }] }, LOTS);
  for (const id of ["u_ann", "u_three"]) await object.setSwitches({ id }, { takes_followers: true }, LOTS);
  for (const [from, to, as] of [["u_ann", "u_one", "friend"], ["u_ann", "u_two", "friend"], ["u_ann", "u_three", "follow"], ["u_four", "u_ann", "follow"], ["u_ann", "u_five", "block"]] as const) {
    expect(await object.relate({ id: from }, { id: to }, { as, ...(as === "friend" && { agreed: true }) }, LOTS)).not.toHaveProperty("refused");
  }
  const ann = (await object.places("u_ann")) as unknown as PlayerInfo;
  const page = draw(ann);
  expect(facts(page)).toEqual({ Friends: "2", Followers: "1", Follows: "1", "Blocked by this player": "1" });
  for (const id of others) expect(JSON.stringify(ann) + page).not.toContain(id);
  // Only who may load the copy of a player's data is told that it is there.
  expect(page).toContain("in the copy of the player");
  clear = false;
  expect(draw(ann)).not.toContain("in the copy of the player");
  // Who has none, and an app without friends, has no such part. A blocked player is not told on their page.
  for (const id of ["u_alone", "u_five"]) expect(draw((await object.places(id)) as unknown as PlayerInfo)).toBe("");
});
