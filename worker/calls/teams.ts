import { type Context, Hono } from "hono";
import { memberInput, playerId, teamInput, teamsPage } from "../schemas";
import { type Api, answer, cursorText, object, read, refuse, small, teamsPart } from "../wire";

/* Teams, by the developer's own ids. worker/v1.ts mounts this behind its gate. */
export const teams = new Hono<Api>();

/** No body is an empty one: a new team and a new member need no words. */
const json = async (c: Context) => {
  const text = await c.req.text();
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    return undefined;
  }
};

teams.get("/teams", async (c) => {
  const asked = read(c, teamsPage, c.req.query());
  return "no" in asked ? asked.no : c.json(await object(c).teams(asked.ok.limit, asked.ok.from));
});

teams.get("/teams/:team", async (c) => {
  const id = read(c, playerId, c.req.param("team"));
  if ("no" in id) return id.no;
  const found = await object(c).team(id.ok);
  return found ? c.json(found) : refuse(c, "no_team");
});

teams.put("/teams/:team", small, async (c) => {
  const id = read(c, playerId, c.req.param("team"));
  if ("no" in id) return id.no;
  const body = read(c, teamInput, await json(c));
  return "no" in body ? body.no : answer(c, await object(c).saveTeam(id.ok, body.ok.name, c.var.app.room, body.ok.country));
});

teams.delete("/teams/:team", async (c) => {
  const id = read(c, playerId, c.req.param("team"));
  return "no" in id ? id.no : answer(c, await object(c).deleteTeam(id.ok));
});

teams.put("/teams/:team/members/:player", small, async (c) => {
  const id = read(c, playerId, c.req.param("team"));
  if ("no" in id) return id.no;
  const player = read(c, playerId, c.req.param("player"));
  if ("no" in player) return player.no;
  const body = read(c, memberInput, await json(c));
  return "no" in body ? body.no : answer(c, await object(c).joinTeam(id.ok, player.ok, body.ok.role, c.var.app.room));
});

teams.delete("/teams/:team/members/:player", async (c) => {
  const id = read(c, playerId, c.req.param("team"));
  if ("no" in id) return id.no;
  const player = read(c, playerId, c.req.param("player"));
  return "no" in player ? player.no : answer(c, await object(c).leaveTeam(id.ok, player.ok));
});

teams.get("/boards/:board/teams", async (c) => {
  const asked = read(c, teamsPart, { ...c.req.query(), ...c.req.param() });
  if ("no" in asked) return asked.no;
  const { board, limit, from, team, player, ...part } = asked.ok;
  const said = await object(c).boardTeams(board, part, limit, from, false, team === undefined && player === undefined ? undefined : { team, player });
  return "refused" in said ? answer(c, said) : c.json({ ...said, next: cursorText(said.next) });
});
