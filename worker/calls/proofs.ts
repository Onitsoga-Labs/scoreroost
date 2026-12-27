import { Hono } from "hono";
import { proofAnswer, proofId, proofsPart } from "../schemas";
import { type Api, answer, json, object, read, small } from "../wire";

/* Scores of a game that wait for the yes of the developer's server: app-object/waiting.ts. Only a full key opens these. worker/v1.ts mounts them behind its gate. */
export const proofs = new Hono<Api>();

proofs.get("/proofs", async (c) => {
  const asked = read(c, proofsPart, c.req.query());
  return "no" in asked ? asked.no : answer(c, await object(c).proofs(asked.ok.board));
});

proofs.get("/proofs/:id", async (c) => {
  const id = read(c, proofId, c.req.param("id"));
  return "no" in id ? id.no : answer(c, await object(c).proof(id.ok));
});

proofs.post("/proofs/:id", small, async (c) => {
  const id = read(c, proofId, c.req.param("id"));
  if ("no" in id) return id.no;
  const body = read(c, proofAnswer, await json(c));
  return "no" in body ? body.no : answer(c, await object(c).answerProof(id.ok, body.ok.ok, c.var.app.room));
});
