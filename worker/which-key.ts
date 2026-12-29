/** What a secret key may do. It gets this when it is made, and it never changes. */
export const SECRET_KINDS = ["full", "send", "read"] as const;
export type SecretKind = (typeof SECRET_KINDS)[number];
export type Kind = "secret" | "public" | "player" | "guest" | "copy" | "ticket";

/**
 * Which key opens which call. This is the only list, and both gates ask it: a call that is not here is closed to everybody.
 * A public key stands in the address. It reads boards that are public, and a player token beside it shows that player's own place.
 * `setup`: it changes how the app is set up, which nobody can do while its studio closes. Taking away stays possible, as on our pages.
 * `takes`: it takes away, or can. It passes when a spending limit is full, and the app's object has the last word: a player has a right to be deleted.
 * `right`: a player has a right to it, whatever became of the app: a copy, a deletion, and taking a yes back. It passes a studio or an app that we stopped, the end of the service and a stop of new data.
 * Never a restore, which would lose it. Where the same call can also say yes, its handler asks `noYes`. The limits hold for it as for the others.
 * `comes_back`: a player comes back to a match that runs. It passes when a spending limit is full, or that would decide the match. The app's object refuses it for every other room.
 * `any_version`: a version of the game that is too old may still send it, because the player has paid already. For the same reason it still passes when a limit stops strangers.
 * `comes_back`: a player comes back to a match that runs. It passes when a spending limit is full, or that would decide the match. The app's object refuses it for every other room.
 * `kinds`: which secret keys with fewer rights open it too. A full key opens every call for `secret`. A call that says nothing here is for a full key only.
 * A key that only reads gets no call that makes or gives out a token, a code or a secret, also when that writes nothing: GET /v1/webhooks has the secrets of the webhooks.
 * A key that only sends reads no list, and deletes no player, score or save. For a player whom it can name, it makes a player token and a score card, and an event can change or remove their look and name and answers with their places, streaks and points.
 * `lists`: the answer names several players, so a stolen key gets many with one call: worker/key-use.ts.
 * `copy` is the copy key of a studio. It fetches the one file and nothing else, and no other key fetches that.
 * `ticket` lets one player into one module room and opens nothing else: worker/module-ticket.ts. It stands in no address and passes no gate, because it holds all that the call needs.
 * `guest` is the secret of a guest that a game without a server made, or of a player who signed in there. With it the game writes to boards, streaks and achievements with `unchecked`, and sends, lists and deletes the player's own messages and saves. It also takes the player's choice about player segments and public lists, sets, reads and removes their own name, and gives the player a copy of their data. It buys, uses, wears and lists the player's items and redeems gift codes, as far as the developer lets a game do that. It reads the player's inbox, and says whether and where push may ring for them. It reads nothing else.
 */
export const CALLS: Record<string, { by: Kind[]; writes?: true; setup?: true; takes?: true; right?: true; any_version?: true; comes_back?: true; lists?: true; kinds?: Exclude<SecretKind, "full">[] }> = {
  "POST /v1/events": { by: ["secret"], kinds: ["send"], writes: true },
  "POST /v1/events/batch": { by: ["secret"], kinds: ["send"], writes: true },
  "POST /v1/import": { by: ["secret"], writes: true },
  "POST /v1/import/progress": { by: ["secret"], writes: true },
  "GET /v1/boards": { by: ["secret"], kinds: ["read"] },
  "POST /v1/boards": { by: ["secret"], writes: true, setup: true },
  "GET /v1/boards/:board/view": { by: ["secret"], kinds: ["read"], lists: true },
  "GET /v1/boards/:board/top": { by: ["secret"], kinds: ["read"], lists: true },
  "GET /v1/boards/:board/buckets": { by: ["secret"], kinds: ["read"] },
  "GET /v1/boards/:board/unusual": { by: ["secret"], kinds: ["read"], lists: true },
  "GET /v1/boards/:board/periods": { by: ["secret"], kinds: ["read"] },
  "POST /v1/boards/:board/among": { by: ["secret"], kinds: ["read"], lists: true },
  "GET /v1/boards/:board/teams": { by: ["secret"], kinds: ["read"], lists: true },
  "GET /v1/teams": { by: ["secret"], kinds: ["read"], lists: true },
  "GET /v1/teams/:team": { by: ["secret"], kinds: ["read"], lists: true },
  "PUT /v1/teams/:team": { by: ["secret"], writes: true },
  "DELETE /v1/teams/:team": { by: ["secret"], writes: true, takes: true },
  "PUT /v1/teams/:team/members/:player": { by: ["secret"], writes: true },
  "DELETE /v1/teams/:team/members/:player": { by: ["secret"], writes: true, takes: true },
  "GET /v1/players/:id": { by: ["secret"], kinds: ["read"], right: true },
  "PUT /v1/players/:id": { by: ["secret"], writes: true, takes: true, right: true }, // Only to take a name away. The rest is refused in its handler, as everywhere.
  "DELETE /v1/players/:id": { by: ["secret"], writes: true, takes: true, right: true },
  "DELETE /v1/players/:id/entries": { by: ["secret"], writes: true, takes: true },
  "GET /v1/players/:id/feedback": { by: ["secret"], kinds: ["read"], right: true },
  "POST /v1/players/:id/feedback": { by: ["secret"], kinds: ["send"], writes: true },
  "DELETE /v1/players/:id/feedback/:feedback": { by: ["secret"], writes: true, takes: true, right: true },
  "GET /v1/players/:id/saves": { by: ["secret"], kinds: ["read"], right: true },
  "GET /v1/players/:id/saves/:slot": { by: ["secret"], kinds: ["read"], right: true },
  "PUT /v1/players/:id/saves/:slot": { by: ["secret"], writes: true },
  "DELETE /v1/players/:id/saves/:slot": { by: ["secret"], writes: true, takes: true, right: true },
  // Who is friends with whom is more than any board says, so a key that only reads gets neither the lists nor the board of friends.
  "GET /v1/players/:id/friends": { by: ["secret"], right: true, lists: true },
  "PUT /v1/players/:id/friends": { by: ["secret"], writes: true, takes: true, right: true },
  "POST /v1/players/:id/friends": { by: ["secret"], writes: true },
  "POST /v1/players/:id/friend-code": { by: ["secret"], writes: true },
  "PUT /v1/players/:id/friends/:other": { by: ["secret"], writes: true, takes: true, right: true },
  "DELETE /v1/players/:id/friends/:other": { by: ["secret"], writes: true, takes: true, right: true },
  "GET /v1/boards/:board/friends": { by: ["secret"], lists: true },
  // A list of players, and what strangers sent. The yes puts a score on a board, so no key for sending has it.
  "GET /v1/proofs": { by: ["secret"], lists: true },
  "GET /v1/proofs/:id": { by: ["secret"] },
  "POST /v1/proofs/:id": { by: ["secret"], writes: true },
  "POST /v1/player-tokens": { by: ["secret"], kinds: ["send"] },
  "POST /v1/players/:id/merge": { by: ["secret"], writes: true },
  "POST /v1/players/:id/move-code": { by: ["secret"], writes: true },
  "POST /v1/move-code": { by: ["secret"], writes: true },
  "POST /v1/players/:id/passkey-options": { by: ["secret"], writes: true },
  "POST /v1/players/:id/passkeys": { by: ["secret"], writes: true },
  "POST /v1/passkey-options": { by: ["secret"], writes: true },
  "POST /v1/passkeys": { by: ["secret"], writes: true },
  "DELETE /v1/players/:id/passkeys/:passkey": { by: ["secret"], writes: true, takes: true, right: true },
  "POST /v1/sign-in": { by: ["secret"], writes: true },
  "POST /v1/players/:id/sign-ins": { by: ["secret"], writes: true },
  "DELETE /v1/players/:id/sign-ins/:signIn": { by: ["secret"], writes: true, takes: true, right: true },
  "POST /v1/runs": { by: ["secret"], kinds: ["send"], writes: true },
  "DELETE /v1/players/:id/steam": { by: ["secret"], writes: true, takes: true, right: true },
  "PUT /v1/players/:id/hidden": { by: ["secret"], writes: true, takes: true, right: true },
  "PUT /v1/players/:id/restricted": { by: ["secret"], writes: true, takes: true, right: true },
  "POST /v1/players/:id/end-secrets": { by: ["secret"], writes: true, takes: true, right: true },
  "PUT /v1/players/:id/studio": { by: ["secret"], writes: true, takes: true, right: true },
  "GET /v1/segments": { by: ["secret"], kinds: ["read"] },
  "POST /v1/segments/count": { by: ["secret"], writes: true },
  "GET /v1/segments/:segment/players": { by: ["secret"], kinds: ["read"], lists: true },
  "PUT /v1/players/:id/segments": { by: ["secret"], writes: true, takes: true, right: true },
  "PUT /v1/public/:key/player/segments": { by: ["guest"], writes: true, takes: true, right: true },
  "GET /v1/public/:key/player/hidden": { by: ["guest"], right: true },
  "PUT /v1/public/:key/player/hidden": { by: ["guest"], writes: true, takes: true, right: true },
  "GET /v1/public/:key/player/steam": { by: ["guest"], right: true },
  "DELETE /v1/public/:key/player/steam": { by: ["guest"], writes: true, takes: true, right: true },
  "GET /v1/public/:key/player/name": { by: ["guest"], right: true },
  "PUT /v1/public/:key/player/name": { by: ["guest"], writes: true, takes: true, right: true },
  "GET /v1/players/:id/config": { by: ["secret"], kinds: ["read"] },
  "GET /v1/setup": { by: ["secret"], kinds: ["read"] },
  "GET /v1/public/:key/config": { by: ["public"] },
  "GET /v1/public/:key/config/mine": { by: ["public", "player"] },
  "POST /v1/setup": { by: ["secret"], writes: true, setup: true, takes: true }, // Only to turn names off. The rest is refused in its handler.
  "GET /v1/catalog": { by: ["secret"], kinds: ["read"] },
  "GET /v1/profile": { by: ["secret"], kinds: ["read"] },
  "PUT /v1/profile": { by: ["secret"], writes: true, setup: true },
  "POST /v1/simulate": { by: ["secret"], writes: true },
  "GET /v1/players/:id/progress": { by: ["secret"], kinds: ["read"] },
  "GET /v1/players/:id/places": { by: ["secret"], kinds: ["read"] },
  "GET /v1/players/:id/points": { by: ["secret"], kinds: ["read"] },
  "POST /v1/players/:id/goals/:goal": { by: ["secret"], writes: true },
  "DELETE /v1/players/:id/goals/:goal": { by: ["secret"], writes: true, takes: true },
  "POST /v1/players/:id/points": { by: ["secret"], writes: true },
  "POST /v1/players/:id/streaks": { by: ["secret"], writes: true },
  "POST /v1/players/:id/counters": { by: ["secret"], writes: true },
  "GET /v1/counters": { by: ["secret"], kinds: ["read"] },
  "POST /v1/counters": { by: ["secret"], writes: true },
  "GET /v1/trials": { by: ["secret"], kinds: ["read"] },
  "GET /v1/stats": { by: ["secret"], kinds: ["read"] },
  "POST /v1/opens": { by: ["secret"], kinds: ["send"], writes: true },
  "POST /v1/public/:key/opens": { by: ["public"], writes: true },
  "GET /v1/public/:key/progress": { by: ["public", "player"] },
  "GET /v1/public/:key/catalog": { by: ["public"] },
  "GET /v1/public/:key/counters": { by: ["public"] },
  "GET /v1/public/:key/platforms": { by: ["public"] },
  "GET /v1/players/:id/leagues/:league": { by: ["secret"], kinds: ["read"], lists: true },
  "GET /v1/public/:key/leagues/:league": { by: ["public", "player"] },
  "POST /v1/cards": { by: ["secret"], kinds: ["send"] },
  "POST /v1/receipts": { by: ["secret"], kinds: ["send", "read"] },
  "POST /v1/check": { by: ["secret"], kinds: ["send"] }, // It stores nothing. The neurons that it takes have a limit of their own.
  "GET /v1/webhooks": { by: ["secret"] }, // With their secrets, so for a full key only.
  "POST /v1/webhooks": { by: ["secret"], writes: true, setup: true },
  "DELETE /v1/webhooks/:id": { by: ["secret"], writes: true, takes: true },
  "POST /v1/webhooks/:id/new-secret": { by: ["secret"], writes: true, setup: true },
  "GET /v1/rules-module": { by: ["secret"], kinds: ["read"] },
  "PUT /v1/rules-module": { by: ["secret"], writes: true, setup: true },
  "DELETE /v1/rules-module": { by: ["secret"], writes: true, takes: true },
  "POST /v1/webhooks/send-again": { by: ["secret"], writes: true },
  "POST /v1/webhooks/:id/test": { by: ["secret"], writes: true },
  "POST /v1/clock": { by: ["secret"], writes: true },
  "POST /v1/clock/reset": { by: ["secret"], writes: true },
  "GET /v1/studio/export": { by: ["copy"] },
  "GET /v1/public/:key/boards/:board/top": { by: ["public"] },
  "GET /v1/public/:key/boards/:board/view": { by: ["public", "player"] },
  "GET /v1/public/:key/boards/:board/buckets": { by: ["public"] },
  "GET /v1/public/:key/boards/:board/teams": { by: ["public", "player"] },
  // A game without a server: calls/guests.ts.
  "POST /v1/public/:key/players": { by: ["public"], writes: true },
  "POST /v1/public/:key/player-tokens": { by: ["guest"] },
  "POST /v1/public/:key/runs": { by: ["guest"], writes: true },
  "POST /v1/public/:key/events": { by: ["guest"], writes: true },
  "GET /v1/public/:key/feedback": { by: ["guest"], right: true },
  "POST /v1/public/:key/feedback": { by: ["guest"], writes: true },
  "DELETE /v1/public/:key/feedback/:feedback": { by: ["guest"], writes: true, takes: true, right: true },
  // Friends: calls/friends.ts. A player token opens the board only, because it can stand in the address of a page.
  "GET /v1/public/:key/friends": { by: ["guest"], right: true },
  "PUT /v1/public/:key/friends": { by: ["guest"], writes: true, takes: true, right: true }, // To turn a switch on is refused in its handler, as everywhere.
  "POST /v1/public/:key/friends": { by: ["guest"], writes: true },
  "POST /v1/public/:key/friend-code": { by: ["guest"], writes: true },
  "PUT /v1/public/:key/friends/:other": { by: ["guest"], writes: true, takes: true, right: true }, // To block. The rest is refused in its handler.
  "DELETE /v1/public/:key/friends/:other": { by: ["guest"], writes: true, takes: true, right: true },
  "GET /v1/public/:key/boards/:board/friends": { by: ["public", "player"] },
  // Online status: calls/online.ts. The first one opens a WebSocket. Without a player token it opens nothing.
  "GET /v1/public/:key/online/connect": { by: ["public", "player"] },
  "GET /v1/public/:key/online": { by: ["public"] },
  "GET /v1/public/:key/saves": { by: ["guest"], right: true },
  "GET /v1/public/:key/saves/:slot": { by: ["guest"], right: true },
  "PUT /v1/public/:key/saves/:slot": { by: ["guest"], writes: true },
  "DELETE /v1/public/:key/saves/:slot": { by: ["guest"], writes: true, takes: true, right: true },
  "POST /v1/public/:key/move-code": { by: ["guest"], writes: true },
  "POST /v1/public/:key/moves": { by: ["public"], writes: true },
  "POST /v1/public/:key/names/report": { by: ["public"], writes: true },
  "GET /v1/public/:key/player": { by: ["guest"], right: true },
  "DELETE /v1/public/:key/player": { by: ["guest"], writes: true, takes: true, right: true },
  // Google and Apple: calls/sign-in.ts. The start writes nothing, and to take a sign-in away needs it, so it passes wherever that passes.
  "POST /v1/public/:key/sign-in/start": { by: ["public"], takes: true, right: true },
  "POST /v1/public/:key/sign-in": { by: ["public"], writes: true },
  // To sign in is refused in its handler where the app is closed. A code to delete the account passes.
  "POST /v1/public/:key/sign-in/code": { by: ["public"], writes: true, takes: true, right: true },
  "POST /v1/public/:key/sign-in/delete": { by: ["public"], writes: true, takes: true, right: true },
  "POST /v1/public/:key/sign-in/link-code": { by: ["public"], writes: true },
  "POST /v1/public/:key/sign-in/link": { by: ["public"], writes: true },
  "POST /v1/public/:key/sign-in/unlink": { by: ["public"], writes: true, takes: true, right: true },
  // Messages. A key with fewer rights opens no inbox: what a player was sent is more than any board says. News is the same for everybody, so a key that reads gets the list.
  "GET /v1/players/:id/messages": { by: ["secret"], right: true },
  "POST /v1/players/:id/messages/read": { by: ["secret"], writes: true },
  "DELETE /v1/players/:id/messages/:message": { by: ["secret"], writes: true, takes: true, right: true },
  "POST /v1/players/:id/messages/:message/take": { by: ["secret"], writes: true },
  "POST /v1/players/:id/news/:news/take": { by: ["secret"], writes: true },
  "POST /v1/messages": { by: ["secret"], writes: true },
  "GET /v1/news": { by: ["secret"], kinds: ["read"] },
  "POST /v1/news": { by: ["secret"], writes: true },
  "PUT /v1/news/:news": { by: ["secret"], writes: true },
  "DELETE /v1/news/:news": { by: ["secret"], writes: true, takes: true },
  "POST /v1/feedback/:feedback/answer": { by: ["secret"], writes: true },
  "GET /v1/public/:key/messages": { by: ["guest"], right: true },
  "POST /v1/public/:key/messages/read": { by: ["guest"], writes: true },
  "DELETE /v1/public/:key/messages/:message": { by: ["guest"], writes: true, takes: true, right: true },
  "POST /v1/public/:key/messages/:message/take": { by: ["guest"], writes: true },
  "POST /v1/public/:key/news/:news/take": { by: ["guest"], writes: true },
  "GET /v1/public/:key/news": { by: ["public"] },
  // Push. As for messages: whether a player's phone rings, and where, is for a full key. A `PUT` also takes a no, so its handler decides about the rest.
  "GET /v1/players/:id/push": { by: ["secret"], right: true },
  "PUT /v1/players/:id/push": { by: ["secret"], writes: true, takes: true, right: true },
  "PUT /v1/players/:id/push/devices": { by: ["secret"], writes: true },
  "DELETE /v1/players/:id/push/devices/:device": { by: ["secret"], writes: true, takes: true, right: true },
  "POST /v1/push/test": { by: ["secret"], writes: true },
  "GET /v1/push/stats": { by: ["secret"], kinds: ["read"] },
  "GET /v1/public/:key/push": { by: ["guest"], right: true },
  "PUT /v1/public/:key/push": { by: ["guest"], writes: true, takes: true, right: true },
  "PUT /v1/public/:key/push/devices": { by: ["guest"], writes: true },
  "DELETE /v1/public/:key/push/devices/:device": { by: ["guest"], writes: true, takes: true, right: true },
  "POST /v1/public/:key/push/opened": { by: ["guest"], writes: true },
  "GET /v1/public/:key/push-key": { by: ["public"] },
  // Social. Invites, links and groups: calls/invites.ts and calls/groups.ts. Who invites whom is no more for a key that only reads than who is friends with whom.
  "GET /v1/players/:id/invites": { by: ["secret"], right: true, lists: true },
  "PUT /v1/players/:id/invites/:other": { by: ["secret"], writes: true },
  "POST /v1/players/:id/invites/:other/accept": { by: ["secret"], writes: true },
  "DELETE /v1/players/:id/invites/:other": { by: ["secret"], writes: true, takes: true, right: true },
  "GET /v1/players/:id/invite-links": { by: ["secret"], right: true },
  "POST /v1/players/:id/invite-links": { by: ["secret"], writes: true },
  "POST /v1/players/:id/invite-links/use": { by: ["secret"], writes: true },
  "DELETE /v1/players/:id/invite-links/:code": { by: ["secret"], writes: true, takes: true, right: true },
  "POST /v1/players/:id/referral": { by: ["secret"], kinds: ["send"], writes: true },
  "GET /v1/players/:id/groups": { by: ["secret"], kinds: ["read"], right: true },
  "PUT /v1/players/:id/groups": { by: ["secret"], writes: true, takes: true, right: true }, // To put somebody into a group is refused in its handler, as everywhere.
  "GET /v1/boards/:board/groups/:group": { by: ["secret"], kinds: ["read"], lists: true },
  "POST /v1/player-cards": { by: ["secret"], kinds: ["read"], lists: true },
  "POST /v1/played-together": { by: ["secret"], kinds: ["send"], writes: true },
  "GET /v1/public/:key/invites": { by: ["guest"], right: true },
  "PUT /v1/public/:key/invites/:other": { by: ["guest"], writes: true },
  "POST /v1/public/:key/invites/:other/accept": { by: ["guest"], writes: true },
  "DELETE /v1/public/:key/invites/:other": { by: ["guest"], writes: true, takes: true, right: true },
  "GET /v1/public/:key/invite-links": { by: ["guest"], right: true },
  "POST /v1/public/:key/invite-links": { by: ["guest"], writes: true },
  "POST /v1/public/:key/invite-links/use": { by: ["guest"], writes: true },
  "DELETE /v1/public/:key/invite-links/:code": { by: ["guest"], writes: true, takes: true, right: true },
  "GET /v1/public/:key/player/groups": { by: ["guest"], right: true },
  "PUT /v1/public/:key/player/groups": { by: ["guest"], writes: true, takes: true, right: true },
  "GET /v1/public/:key/boards/:board/groups/:group": { by: ["public", "player"] },
  "POST /v1/public/:key/player-cards": { by: ["public", "player"], lists: true },
  // Items: calls/items.ts. No key with fewer rights gives, takes, buys or makes a code. `PUT` takes something off where a limit is full. The rest is refused in its handler.
  "GET /v1/items": { by: ["secret"], kinds: ["read"] },
  "GET /v1/players/:id/items": { by: ["secret"], kinds: ["read"] },
  "GET /v1/players/:id/items/log": { by: ["secret"], kinds: ["read"] },
  "POST /v1/players/:id/items": { by: ["secret"], writes: true },
  "POST /v1/players/:id/items/buy": { by: ["secret"], writes: true },
  "POST /v1/players/:id/items/use": { by: ["secret"], writes: true },
  "PUT /v1/players/:id/worn/:slot": { by: ["secret"], writes: true, takes: true },
  "PUT /v1/players/:id/worn": { by: ["secret"], writes: true, takes: true },
  "GET /v1/gift-codes": { by: ["secret"], kinds: ["read"] },
  "PUT /v1/gift-codes/:batch": { by: ["secret"], writes: true, setup: true },
  "POST /v1/gift-codes/:batch/codes": { by: ["secret"], writes: true, setup: true },
  "DELETE /v1/gift-codes/:batch": { by: ["secret"], writes: true, takes: true },
  "POST /v1/players/:id/redeem": { by: ["secret"], writes: true },
  "GET /v1/public/:key/items": { by: ["public"] },
  "GET /v1/public/:key/items/mine": { by: ["player", "guest"] },
  "POST /v1/public/:key/items/buy": { by: ["guest"], writes: true },
  "POST /v1/public/:key/items/use": { by: ["guest"], writes: true },
  "PUT /v1/public/:key/worn/:slot": { by: ["guest"], writes: true, takes: true },
  "PUT /v1/public/:key/worn": { by: ["guest"], writes: true, takes: true },
  "POST /v1/public/:key/redeem": { by: ["guest"], writes: true },
  // Purchases.
  "POST /v1/players/:id/purchases": { by: ["secret"], writes: true },
  "GET /v1/players/:id/purchases": { by: ["secret"], kinds: ["read"], right: true },
  "POST /v1/public/:key/purchases": { by: ["guest"], writes: true, any_version: true },
  // Apple tells of refunds. No key and no secret: its signature is the proof. It takes away, so it passes when a limit is full.
  "POST /v1/public/:key/purchases/apple": { by: ["public"], writes: true, takes: true },
  // Rooms: calls/rooms.ts and calls/game-rooms.ts. The record says what players did together, so it is for a full key, and so is the result, which moves ratings.
  "POST /v1/rooms": { by: ["secret"], kinds: ["send"], writes: true },
  "GET /v1/rooms": { by: ["secret"], kinds: ["read"] },
  "GET /v1/rooms/:room": { by: ["secret"], lists: true },
  "POST /v1/rooms/:room/result": { by: ["secret"], writes: true },
  "POST /v1/rooms/:room/private": { by: ["secret"], kinds: ["send"], writes: true },
  "DELETE /v1/rooms/:room": { by: ["secret"], kinds: ["send"], writes: true, takes: true },
  "GET /v1/players/:id/ratings": { by: ["secret"], kinds: ["read"] },
  // Module rooms: calls/module-rooms.ts. What the module answers to `ask` can name players, so that is for a full key. A game asks it before somebody comes back, so no limit stops it.
  "POST /v1/module-rooms": { by: ["secret"], kinds: ["send"], writes: true },
  "POST /v1/module-rooms/:key/tickets": { by: ["secret"], kinds: ["send"], writes: true, comes_back: true },
  "POST /v1/module-rooms/:key/tickets/take-back": { by: ["secret"], kinds: ["send"], writes: true, takes: true },
  "POST /v1/module-rooms/:key/ask": { by: ["secret"], comes_back: true },
  "DELETE /v1/module-rooms/:key": { by: ["secret"], kinds: ["send"], writes: true, takes: true },
  "GET /v1/module-rooms/connect": { by: ["ticket"] },
  "GET /v1/public/:key/rooms": { by: ["guest"] },
  "POST /v1/public/:key/rooms": { by: ["guest"], writes: true },
  "POST /v1/public/:key/rooms/join": { by: ["guest"], writes: true },
  "DELETE /v1/public/:key/rooms/:room": { by: ["guest"], writes: true, takes: true },
  "GET /v1/public/:key/ratings": { by: ["guest"] },
  // What players leave behind for others to play against: calls/stand-ins.ts. Taking it back is taking a yes back.
  "PUT /v1/players/:id/stand-ins/:kind": { by: ["secret"], kinds: ["send"], writes: true },
  "DELETE /v1/players/:id/stand-ins/:kind": { by: ["secret"], kinds: ["send"], writes: true, takes: true, right: true },
  "GET /v1/stand-ins/:kind": { by: ["secret"], kinds: ["read"] },
  "PUT /v1/stand-ins/:kind/:name": { by: ["secret"], writes: true },
  "DELETE /v1/stand-ins/:kind/:name": { by: ["secret"], writes: true, takes: true },
  "GET /v1/public/:key/stand-ins/:kind": { by: ["guest"] },
  "PUT /v1/public/:key/stand-ins/:kind": { by: ["guest"], writes: true },
  "DELETE /v1/public/:key/stand-ins/:kind": { by: ["guest"], writes: true, takes: true, right: true },
  "POST /v1/public/:key/rooms/against": { by: ["guest"], writes: true },
  "POST /v1/public/:key/rooms/find": { by: ["guest"], writes: true },
  "DELETE /v1/public/:key/rooms/find/:kind": { by: ["guest"], writes: true, takes: true },
  // Both open a WebSocket. Without a player token they open nothing.
  "GET /v1/public/:key/rooms/:room/connect": { by: ["public", "player"], comes_back: true },
  "GET /v1/public/:key/matchmaking/:kind/connect": { by: ["public", "player"] },
  // Tournaments: calls/tournaments.ts and public.ts. A result leads to a prize, so what writes needs a full key. Who leaves takes their name off a public list, so that passes everywhere.
  "GET /v1/tournaments": { by: ["secret"], kinds: ["read"] },
  "GET /v1/tournaments/:id": { by: ["secret"], kinds: ["read"], lists: true },
  "DELETE /v1/tournaments/:id": { by: ["secret"], writes: true, takes: true },
  "PUT /v1/tournaments/:id/players/:player": { by: ["secret"], writes: true },
  "DELETE /v1/tournaments/:id/players/:player": { by: ["secret"], writes: true, takes: true, right: true },
  "POST /v1/tournaments/:id/matches/:match": { by: ["secret"], writes: true },
  "GET /v1/public/:key/tournaments": { by: ["public", "player"] },
  "GET /v1/public/:key/tournaments/:id": { by: ["public", "player"] },
  "PUT /v1/public/:key/tournaments/:id/me": { by: ["guest"], writes: true },
  "DELETE /v1/public/:key/tournaments/:id/me": { by: ["guest"], writes: true, takes: true, right: true },
  "PUT /v1/public/:key/tournaments/:id/ready": { by: ["guest"], writes: true },
  // Health.
  "POST /v1/public/:key/crashes": { by: ["public"], writes: true },
  "GET /v1/crashes": { by: ["secret"], kinds: ["read"] },
  "GET /v1/crashes/:crash": { by: ["secret"], kinds: ["read"] },
  "PUT /v1/crashes/:crash": { by: ["secret"], writes: true },
  "GET /v1/experiments": { by: ["secret"], kinds: ["read"] },
  // Creations. A send key takes what players do in the game, and deletes none. `takes`: to hide one and to take a like back. The rest is refused in its handler.
  "GET /v1/creations": { by: ["secret"], kinds: ["read"], lists: true },
  "GET /v1/creations/:code": { by: ["secret"], kinds: ["read"] },
  "POST /v1/creations/:code/decision": { by: ["secret"], writes: true },
  "GET /v1/players/:id/creations": { by: ["secret"], kinds: ["read"], right: true }, // The list of friends is refused to a key that only reads.
  "POST /v1/players/:id/creations": { by: ["secret"], kinds: ["send"], writes: true },
  "POST /v1/players/:id/creations/stop": { by: ["secret"], writes: true, takes: true },
  "PUT /v1/players/:id/creations/:code": { by: ["secret"], kinds: ["send"], writes: true },
  "DELETE /v1/players/:id/creations/:code": { by: ["secret"], writes: true, takes: true, right: true },
  "POST /v1/players/:id/creations/:code/hidden": { by: ["secret"], kinds: ["send"], writes: true, takes: true },
  "POST /v1/players/:id/creations/:code/play": { by: ["secret"], kinds: ["send"], writes: true },
  "POST /v1/players/:id/creations/:code/like": { by: ["secret"], kinds: ["send"], writes: true, takes: true },
  "POST /v1/players/:id/names/report": { by: ["secret"], kinds: ["send"], writes: true },
  "POST /v1/players/:id/creations/:code/report": { by: ["secret"], kinds: ["send"], writes: true },
  "GET /v1/public/:key/creations": { by: ["public"] },
  "GET /v1/public/:key/creations/:code": { by: ["public", "guest"] }, // With the secret of its maker also one that nobody else can open.
  "GET /v1/public/:key/player/creations": { by: ["guest"], right: true },
  "POST /v1/public/:key/creations": { by: ["guest"], writes: true },
  "PUT /v1/public/:key/creations/:code": { by: ["guest"], writes: true },
  "DELETE /v1/public/:key/creations/:code": { by: ["guest"], writes: true, takes: true, right: true },
  "POST /v1/public/:key/creations/:code/hidden": { by: ["guest"], writes: true, takes: true },
  "POST /v1/public/:key/creations/:code/play": { by: ["guest"], writes: true },
  "POST /v1/public/:key/creations/:code/like": { by: ["guest"], writes: true, takes: true },
  "POST /v1/public/:key/creations/:code/report": { by: ["guest"], writes: true },
};

/**
 * Calls that only read, and that no player has a right to. They stop before results do: `reads` in worker/guard.ts. A new GET is one by itself.
 * What opens a connection is none, so a match goes on. `lists` brings in those that read with a POST.
 */
export const READS = new Set(Object.entries(CALLS).flatMap(([name, call]) => (!call.writes && !call.takes && !call.right && !name.endsWith("/connect") && (name.startsWith("GET ") || call.lists) ? [call] : [])));

/** Whether a version of the game that is too old is stopped at this call. Never a read, a right of the player, or what takes something away. */
export const stopsOld = (call: (typeof CALLS)[string] | undefined) => !!call?.writes && !call.right && !call.takes && !call.any_version;

/** The calls of a key with fewer rights that need naming, for a sentence. Of a key for reading, those that are no GET. */
export const callsFor = (kind: "send" | "read") =>
  Object.keys(CALLS)
    .filter((call) => CALLS[call]!.kinds?.includes(kind) && (kind === "send" || !call.startsWith("GET ")))
    .map((call) => `\`${call}\``)
    .join(", ")
    .replace(/, ([^,]*)$/, " and $1");

/** Which secret keys open all of these calls, in words. A call that the list does not have is for a full key. */
export function keyFor(calls: string[]) {
  const [sends, reads] = (["send", "read"] as const).map((kind) => calls.length > 0 && calls.every((call) => CALLS[call]?.kinds?.includes(kind)));
  return sends && reads ? "a secret key of any kind" : sends ? "a secret key for sending, or a full one" : reads ? "a secret key for reading, or a full one" : "a full secret key";
}

/** The calls that a sample of the docs makes with a secret key. The samples are our own, and test/which-key.test.ts names what each needs. */
export function callsOf(code: string) {
  let flat = code.replace(/" \+ encodeURIComponent\([^()]*\) \+ "/g, "X").replace(/" \+ encodeURIComponent\([^()]*\)/g, 'X"').replace(/\$\{[^}]*\}/g, "X");
  for (const [, name, address] of flat.matchAll(/const (\w+) = ("[^"]*\/v1\/[^"]*")/g)) flat = flat.replace(new RegExp(`fetch\\(${name}\\b`, "g"), `fetch(${address}`);
  flat = flat.replace(/" \+ "/g, "").replace(/X" \+ [\w.]+/g, 'X"').replace(/\/" \+ [\w.]+/g, '/X"');
  const known = Object.keys(CALLS).map((call) => [call, new RegExp(`^${call.replace(/:\w+/g, "[^/]+")}$`)] as const);
  return flat.split(/(?=fetch\(|curl )/).flatMap((one) => {
    const path = /^(?:fetch\(|curl )[^]*?(\/v1\/[^"'`?\s,]*)/.exec(one)?.[1];
    if (!path || path.startsWith("/v1/public/")) return [];
    const method = /method: "(\w+)"|-X (\w+)/.exec(one)?.slice(1).find(Boolean) ?? (/ (-d|--data-binary) /.test(one) ? "POST" : "GET");
    // An exact address wins over one with a name in it.
    const fits = known.filter(([, form]) => form.test(`${method} ${path}`)).map(([call]) => call);
    return [fits.find((call) => call === `${method} ${path}`) ?? fits[0] ?? `${method} ${path}`];
  });
}
/** What a sample needs, as a sentence. Null when it makes no call with a secret key. Where the calls cannot be read, it says a full key. */
export const needsKey = (code: string) => (code.includes("SCOREROOST_KEY") && code.includes("/v1/") ? `Needs ${keyFor(callsOf(code))}.` : null);
