import { Hono } from "hono";
import { countSegments } from "../count-segments";
import { nothingSent, playerId, segmentChoice, segmentPart } from "../schemas";
import { type Api, answer, json, noYes, object, read, small } from "../wire";

/* Player segments, and the values of live config for one player: worker/app-object/segment.ts. worker/v1.ts mounts this behind its gate. */
export const segments = new Hono<Api>();

segments.get("/segments", async (c) => c.json(await object(c).segments()));

segments.post("/segments/count", small, async (c) => {
  const body = read(c, nothingSent, await json(c));
  return "no" in body ? body.no : answer(c, await countSegments(c.env, c.var.app));
});

segments.get("/segments/:segment/players", async (c) => {
  const asked = read(c, segmentPart, { ...c.req.query(), segment: c.req.param("segment") });
  if ("no" in asked) return asked.no;
  const said = await object(c).segmentPage(asked.ok.segment, asked.ok.from);
  return answer(c, "refused" in said ? said : { ...said, next: said.next === null ? null : String(said.next) });
});

segments.put("/players/:id/segments", small, async (c) => {
  const id = read(c, playerId, c.req.param("id"));
  if ("no" in id) return id.no;
  const body = read(c, segmentChoice, await json(c));
  if ("no" in body) return body.no;
  return (body.ok.on && noYes(c)) || answer(c, await object(c).chooseSegments(id.ok, body.ok.on, c.var.app.room));
});

segments.get("/players/:id/config", async (c) => {
  const id = read(c, playerId, c.req.param("id"));
  if ("no" in id) return id.no;
  return answer(c, await object(c).configFor(id.ok, false));
});
