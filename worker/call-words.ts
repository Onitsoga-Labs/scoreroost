/**
 * The calls of a developer's server, or of a person on our pages, that count as events and are none: what they did, and what they wanted when we refused.
 * The log of events keeps the word on the left. The pages and the agent's tools show the sentence.
 */
export const CALLS = {
  look: ["set a player's look, name, platform or sign-in, or said they opened the game", "set a player's look, name, platform or sign-in, or say they opened the game"],
  merge: ["merged two players", "merge two players"],
  points: ["gave a player points", "give a player points"],
  spend: ["took points from a player", "take points from a player"],
  streak: ["changed a player's streak", "change a player's streak"],
  goal: ["gave a player an achievement or a quest", "give a player an achievement or a quest"],
  counter: ["changed a player's counter", "change a player's counter"],
  total: ["set a counter for everyone", "set a counter for everyone"],
  give_item: ["gave a player an item", "give a player an item"],
  take_item: ["took an item from a player", "take an item from a player"],
  buy_item: ["bought an item for a player", "buy an item for a player"],
  use_item: ["used up a player's item", "use up a player's item"],
  gift_code: ["used a gift code for a player", "use a gift code for a player"],
  feedback: ["passed on a message from a player", "pass on a message from a player"],
  messages: ["sent a message to players", "send a message to players"],
  team: ["made or changed a team", "make or change a team"],
  join_team: ["put a player in a team", "put a player in a team"],
  tournament: ["signed a player up for a tournament", "sign a player up for a tournament"],
  room: ["made a room for a match", "make a room for a match"],
  room_result: ["sent the result of a match", "send the result of a match"],
  module_room: ["opened a module room", "open a module room"],
  stand_in: ["saved an opponent for players to meet", "save an opponent for players to meet"],
  proof: ["said yes or no to a score that waited", "say yes or no to a score that waited"],
  sign_in: ["signed a player in", "sign a player in"],
  join_sign_in: ["added a sign-in to a player", "add a sign-in to a player"],
  import_results: ["imported {n} results", "import results"],
  import_players: ["imported the progress of {n} players", "import the progress of players"],
  segments: ["counted who is in the player segments", "count who is in the player segments"],
  webhook_again: ["sent a webhook message again", "send a webhook message again"],
  webhook_test: ["sent a test message to a webhook", "send a test message to a webhook"],
  delete: ["asked us to delete a player", "delete a player"],
} as const satisfies Record<string, readonly [did: string, wanted: string]>;
export type Call = keyof typeof CALLS;

/** Such as "imported 500 results". `n`: how many events the call counts as. */
export const callDid = (call: Call, n = 1) => CALLS[call][0].replace(/\{n\} (\w+)s/, (_, what: string) => `${n.toLocaleString("en")} ${what}${n === 1 ? "" : "s"}`);
export const callWanted = (call: Call) => CALLS[call][1];
