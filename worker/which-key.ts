/** What a secret key may do. It gets this when it is made, and it never changes. */
export const SECRET_KINDS = ["full", "send", "read"] as const;
export type SecretKind = (typeof SECRET_KINDS)[number];
export type Kind = "secret" | "public" | "player" | "guest" | "copy";

/**
 * Which key opens which call. This is the only list, and both gates ask it: a call that is not here is closed to everybody.
 * A public key stands in the address. It reads boards that are public, and a player token beside it shows that player's own place.
 * `setup`: it changes how the app is set up, which nobody can do while its studio closes. Taking away stays possible, as on our pages.
 * `takes`: it takes away, or can. It passes when a spending limit is full, and the app's object has the last word: a player has a right to be deleted.
 * `right`: a player has a right to it, whatever became of the app: a copy, a deletion, and taking a yes back. It passes a studio or an app that we stopped, the end of the service and a stop of new data.
 * Never a restore, which would lose it. Where the same call can also say yes, its handler asks `noYes`. The limits hold for it as for the others.
 * `kinds`: which secret keys with fewer rights open it too. A full key opens every call for `secret`. A call that says nothing here is for a full key only.
 * A key that only reads gets no call that makes or gives out a token, a code or a secret, also when that writes nothing: GET /v1/webhooks has the secrets of the webhooks.
 * A key that only sends reads no list, and deletes no player, score or save. For a player whom it can name, it makes a player token and a score card, and an event can change or remove their look and name and answers with their places, streaks and points.
 * `lists`: the answer names several players, so a stolen key gets many with one call: worker/key-use.ts.
 * `copy` is the copy key of a studio. It fetches the one file and nothing else, and no other key fetches that.
 * `guest` is the secret of a guest that a game without a server made, or of a player who signed in there. With it the game writes to boards, streaks and achievements with `unchecked`, and sends, lists and deletes the player's own messages and saves. It also takes the player's choice about player segments and public lists, sets, reads and removes their own name, and gives the player a copy of their data. It reads nothing else.
 */
export const CALLS: Record<string, { by: Kind[]; writes?: true; setup?: true; takes?: true; right?: true; lists?: true; kinds?: Exclude<SecretKind, "full">[] }> = {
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
};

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
