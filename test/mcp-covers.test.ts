import { beforeAll, expect, it } from "vitest";
import { pages } from "../worker/pages";
import { people } from "../worker/people";
import { handover } from "../worker/handover";
import { studios } from "../worker/studios";
import { v1 } from "../worker/v1";
import { Agent, Person } from "./agent";

/*
 * An agent can manage a studio as its pages do. So each call of those pages that changes something stands here, with the tool that does the same, or with the reason why only a person does it.
 * A new call without a line fails: give it a tool, or say why it has none. The docs page /docs/mcp says the same in words.
 */

/** Why no tool does it. */
const ONLY_A_PERSON = {
  who: "who gets in, who leaves and what they may do is for people to decide",
  gone: "it deletes an app or a studio, or hands one over, and asks for a new sign-in",
  player: "it is about one player, or shows what a player wrote. An agent gets neither",
  everything: "it gives out everything of the studio",
  closed: "the directory is closed",
  judge: "it takes the module away, which judges matches and runs rooms, and the code can't be shown again",
  preview: "it only draws the page that a person looks at",
} as const;
type Why = keyof typeof ONLY_A_PERSON;

const APPS: Record<string, string> = {
  "POST /": "create_app",
  "PATCH /:app": "save_app",
  "PUT /:app/limits": "save_app",
  "DELETE /:app": "-gone",
  "POST /:app/logo": "make_link",
  "DELETE /:app/logo": "save_app",
  "POST /:app/pictures/icon": "make_link",
  "POST /:app/pictures/banner": "make_link",
  "PUT /:app/banner": "save_app",
  "DELETE /:app/banner": "save_app",
  "POST /:app/boards": "save_boards",
  "POST /:app/boards/:board/find": "-player",
  "POST /:app/boards/:board/unusual/fine": "-player",
  "POST /:app/waiting": "-player",
  "POST /:app/teams/find": "-player",
  "POST /:app/teams/name": "-player",
  "POST /:app/names/check": "-player",
  "POST /:app/checks/try": "try_check",
  "POST /:app/feedback/done": "-player",
  "POST /:app/feedback/delete": "-player",
  "POST /:app/feedback/answer": "-player",
  "POST /:app/messages": "-player",
  "POST /:app/news": "save_news",
  "POST /:app/news/save": "save_news",
  "POST /:app/news/delete": "delete_news",
  "POST /:app/push/test": "-player",
  "POST /:app/crashes/mark": "-player",
  "POST /:app/crashes/delete": "-player",
  "POST /:app/saves/delete": "-player",
  "PUT /:app/gift-codes/:batch": "gift_codes",
  "POST /:app/gift-codes/:batch/codes": "make_link",
  "DELETE /:app/gift-codes/:batch": "gift_codes",
  "POST /:app/creations/decide": "-player",
  "POST /:app/creations/delete": "-player",
  "POST /:app/player-accounts/preview": "-preview",
  "PUT /:app/steam": "save_app",
  "DELETE /:app/steam": "save_app",
  "POST /:app/steam/again": "save_app",
  "POST /:app/setup": "save_setup",
  "POST /:app/segments/count": "count_segments",
  "POST /:app/segments/:segment/find": "-player",
  "POST /:app/counters": "set_counter",
  "POST /:app/simulate": "simulate",
  "POST /:app/play": "play",
  "POST /:app/webhooks": "save_webhook",
  "POST /:app/webhooks/secret": "make_link",
  "POST /:app/webhooks/new-secret": "use_webhook",
  "POST /:app/webhooks/remove": "use_webhook",
  "PUT /:app/rules-module": "make_link",
  "DELETE /:app/rules-module": "-judge",
  "POST /:app/webhooks/message": "-player",
  "POST /:app/webhooks/send-again": "use_webhook",
  "POST /:app/webhooks/test": "use_webhook",
  "POST /:app/signing-keys": "signing_keys",
  "POST /:app/signing-keys/show": "make_link",
  "POST /:app/signing-keys/end": "signing_keys",
  "POST /:app/test": "create_test_app",
  "POST /:app/clock": "move_clock",
  "POST /:app/clock/reset": "move_clock",
  "POST /:app/keys": "add_key",
  "POST /:app/keys/rotate": "rotate_key",
  "POST /:app/keys/revoke": "revoke_key",
  "POST /:app/public-keys": "add_public_key",
  "PATCH /:app/public-keys": "change_public_key",
  "POST /:app/public-keys/revoke": "revoke_public_key",
  "PUT /:app/profile": "save_profile",
  "POST /:app/profile/screenshots/wide": "make_link",
  "POST /:app/profile/screenshots/tall": "make_link",
  "PUT /:app/profile/screenshots": "save_profile",
  "DELETE /:app/profile/screenshots/:id": "save_profile",
  "POST /:app/listing/prove": "-closed",
  "POST /:app/listing/ask": "-closed",
  "DELETE /:app/listing": "-closed",
  "POST /:app/rooms/:room/result": "-player",
  "POST /:app/rooms/:room/close": "close_room",
  "POST /:app/tournaments/:id/cancel": "tournaments",
  "POST /:app/tournaments/:id/fix": "-player",
  "POST /:app/tournaments/:id/remove": "-player",
};
const STUDIOS: Record<string, string> = {
  "POST /": "-who", // An agent reaches the one studio that its person picked, so it could not open a new one.
  "POST /:workspace/logo": "make_link",
  "DELETE /:workspace/logo": "save_studio",
  "PUT /:workspace/viewers": "save_studio",
  "PUT /:workspace/limits": "save_studio",
  "PUT /:workspace/sign-in": "save_studio",
  "PUT /:workspace/play-games": "make_link",
  "DELETE /:workspace/play-games": "save_studio",
  "PUT /:workspace/steam": "make_link",
  "DELETE /:workspace/steam": "save_studio",
  "POST /:workspace/outside-keys": "make_link",
  "DELETE /:workspace/outside-keys": "save_studio",
  "POST /:workspace/copy-keys": "-everything",
  "POST /:workspace/copy-keys/revoke": "-everything",
};
const PEOPLE: Record<string, string> = {
  "PATCH /:workspace": "save_studio",
};

/**
 * One module room and its tickets are made and ended by the developer's server while the game runs, and `ask` reads what only that server and its module know.
 * So an agent sets up the kinds with save_setup, and these calls have no tool.
 */
const WITH_THE_SERVER = ["POST /module-rooms", "POST /module-rooms/:x/tickets", "POST /module-rooms/:x/tickets/take-back", "POST /module-rooms/:x/ask", "DELETE /module-rooms/:x"];

/** The calls of a file that change something, or that send a body. */
const calls = (of: { routes: { method: string; path: string }[] }) => [...new Set(of.routes.filter(({ method }) => !["GET", "ALL"].includes(method)).map(({ method, path }) => `${method} ${path}`))].sort();
/** What stands under /players is about one player. */
const ofPlayers = (call: string) => call.includes("/:app/players/");

let tools: string[];
beforeAll(async () => {
  const agent = new Agent("Manager");
  await agent.ask(new Person("covers@scoreroost.test"), { manage: true });
  const client = await agent.connect();
  tools = (await client.listTools()).tools.map(({ name }) => name);
  await client.close();
});

it("has a tool for each call of the pages, or a reason why only a person does it", () => {
  expect(calls(pages).filter((call) => !ofPlayers(call))).toEqual(Object.keys(APPS).sort());
  expect(calls(studios)).toEqual(Object.keys(STUDIOS).sort());
  // Everything else about people is for people.
  for (const call of Object.keys(PEOPLE)) expect(calls(people)).toContain(call);
  expect(calls(handover).length).toBeGreaterThan(3);
  for (const call of calls(v1).filter((one) => one.includes(" /module-rooms"))) expect(WITH_THE_SERVER).toContain(call.replace(/:\w+/g, ":x"));
  expect(tools.filter((name) => /module|ticket/.test(name))).toEqual([]);
  for (const [call, by] of Object.entries({ ...APPS, ...STUDIOS, ...PEOPLE })) {
    if (by.startsWith("-")) expect(ONLY_A_PERSON[by.slice(1) as Why], call).toBeTruthy();
    else expect(tools, call).toContain(by);
  }
});
