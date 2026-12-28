import { Hono } from "hono";
import { recordDeletion } from "../players";
import { hiddenBy, mergeGuest, moveCode, nameReport, newPasskey, nothingSent, passkeyAnswer, passkeyId, passkeySite, playerId, restriction, startRun, typedCode } from "../schemas";
import { type Api, answer, closedBy, json, keyOf, noYes, object, read, refuse, small, under, upTo } from "../wire";

/* Guests, moving to a new device, passkeys, run codes, hiding and reports of names. worker/v1.ts mounts this behind its gate. */
export const players = new Hono<Api>();

players.post("/players/:id/merge", small, async (c) => {
  const id = read(c, playerId, c.req.param("id"));
  if ("no" in id) return id.no;
  const body = read(c, mergeGuest, await json(c));
  if ("no" in body) return body.no;
  const key = keyOf(c);
  if ("no" in key) return key.no;
  if (c.var.app.children) body.ok.signed_in_with = undefined; // Nothing there says how a player signed in: consent.ts.
  const said = await object(c).merge(id.ok, body.ok, key.ok, c.var.app.room);
  if (!("hash" in said) || said.hash === undefined) return answer(c, said);
  // The guest goes on the second deleted list too. The same call again writes it again, in case it did not arrive.
  const { hash, at, ...rest } = said;
  await recordDeletion(c.env, c.var.app, hash, at!);
  return c.json(rest);
});

players.post("/players/:id/move-code", small, async (c) => {
  const id = read(c, playerId, c.req.param("id"));
  if ("no" in id) return id.no;
  const body = read(c, moveCode, await json(c));
  return "no" in body ? body.no : answer(c, await object(c).moveCode(id.ok, body.ok.kind, c.var.app.room));
});

// The code is in the body, so that it is in no address and no log.
players.post("/move-code", small, async (c) => {
  // Before the code is read, so that every try counts. For each app: the caller is its server, whoever typed the code there.
  if (!(await c.env.LIMIT_MOVE.limit({ key: c.var.app.id })).success) return refuse(c, "slow_down");
  const body = read(c, typedCode, await json(c));
  return "no" in body ? body.no : answer(c, await object(c).useMoveCode(body.ok.code, c.var.app.room));
});

/* Passkeys. The developer's page talks to the browser, and the developer's server to us: app-object/passkey.ts. */

// A new passkey in JSON is larger than the other bodies here.
const credentialSized = upTo(16 * 1024);

players.post("/players/:id/passkey-options", small, async (c) => {
  const id = read(c, playerId, c.req.param("id"));
  if ("no" in id) return id.no;
  const body = read(c, passkeySite, await json(c));
  return "no" in body ? body.no : answer(c, await object(c).passkeyOptions(id.ok, body.ok, c.var.app.name, c.var.app.room));
});

players.post("/players/:id/passkeys", credentialSized, async (c) => {
  const id = read(c, playerId, c.req.param("id"));
  if ("no" in id) return id.no;
  const body = read(c, newPasskey, await json(c));
  return "no" in body ? body.no : answer(c, await object(c).savePasskey(id.ok, body.ok.credential, c.var.app.room));
});

players.post("/passkey-options", small, async (c) => {
  // Before anything is read: anybody can press the button behind this. Apart from the sign-ins, so that asking uses up none of their tries.
  if (!(await c.env.LIMIT_PUBLIC.limit({ key: `${c.var.app.id} passkey-options` })).success) return refuse(c, "slow_down");
  const body = read(c, passkeySite, await json(c));
  return "no" in body ? body.no : answer(c, await object(c).signInOptions(body.ok));
});

players.post("/passkeys", credentialSized, async (c) => {
  // Before anything is read. Nobody can guess a signature, so this only stops a flood, and a busy game stays far below it.
  if (!(await c.env.LIMIT_PUBLIC.limit({ key: `${c.var.app.id} passkeys` })).success) return refuse(c, "slow_down");
  const body = read(c, passkeyAnswer, await json(c));
  return "no" in body ? body.no : answer(c, await object(c).usePasskey(body.ok.credential, c.var.app.room));
});

players.delete("/players/:id/passkeys/:passkey", async (c) => {
  const id = read(c, playerId, c.req.param("id"));
  if ("no" in id) return id.no;
  const passkey = read(c, passkeyId, c.req.param("passkey"));
  return "no" in passkey ? passkey.no : answer(c, await object(c).removePasskey(id.ok, passkey.ok));
});

players.post("/runs", small, async (c) => {
  const body = read(c, startRun, await json(c));
  return "no" in body ? body.no : answer(c, await object(c).startRun(body.ok, c.var.app.room));
});

// The player told the developer that their scores must not go to Steam. A yes needs a sign-in with Steam.
players.delete("/players/:id/steam", async (c) => {
  const id = read(c, playerId, c.req.param("id"));
  return "no" in id ? id.no : answer(c, await object(c).stopSteam({ id: id.ok }));
});

players.put("/players/:id/hidden", small, async (c) => {
  const id = read(c, playerId, c.req.param("id"));
  if ("no" in id) return id.no;
  const body = read(c, hiddenBy, await json(c));
  if ("no" in body) return body.no;
  return (body.ok.from === "nobody" && noYes(c)) || answer(c, await object(c).hide(id.ok, body.ok.from, c.var.app.room, closedBy(c), body.ok.by_player));
});

players.put("/players/:id/restricted", small, async (c) => {
  const id = read(c, playerId, c.req.param("id"));
  if ("no" in id) return id.no;
  const body = read(c, restriction, await json(c));
  if ("no" in body) return body.no;
  return (!body.ok.on && noYes(c)) || answer(c, await object(c).restrict(id.ok, body.ok.on, c.var.app.room));
});

// From a player whose game asks the developer's server. Counted by that player, because all calls of a server come from one address. Who reported what is stored nowhere, and the answer is always the same: `reportName`.
players.post("/players/:id/names/report", small, async (c) => {
  const id = read(c, playerId, c.req.param("id"));
  if ("no" in id) return id.no;
  if (!(await under(c.env.LIMIT_OPEN, `name report ${c.var.app.id} ${id.ok}`))) return refuse(c, "slow_down");
  const body = read(c, nameReport, await json(c));
  if ("no" in body) return body.no;
  await object(c).reportName(body.ok.handle, body.ok.name, c.var.app.room, true);
  return c.body(null, 204);
});

// The body is empty, and it only takes away: whoever sends it again ends the secrets that came in between too.
players.post("/players/:id/end-secrets", small, async (c) => {
  const id = read(c, playerId, c.req.param("id"));
  if ("no" in id) return id.no;
  const body = read(c, nothingSent, await json(c));
  return "no" in body ? body.no : answer(c, await object(c).endSecrets(id.ok));
});
