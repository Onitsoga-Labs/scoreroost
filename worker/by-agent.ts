import { env, waitUntil } from "cloudflare:workers";
import { Hono } from "hono";
import type { z } from "zod";
import type { Pages } from "./api";
import type { AppObject } from "./app-object";
import type { App } from "./apps";
import type { Connection } from "./connection";
import type { Right } from "./gate";
import { pages } from "./pages";
import { people } from "./people";
import { studios } from "./studios";

/*
 * What an agent does through the calls of our own pages, so that both meet the same checks, limits and lines in the change log.
 * worker/mcp.ts has already asked who it is, and found the app in the one studio of the agent.
 */

/** The agent of each request that we made here. No request from outside is ever in it. */
const callers = new WeakMap<Request, Connection>();
const inside = new Hono<Pages>().basePath("/api");
inside.use(async (c, next) => {
  const who = callers.get(c.req.raw)!;
  c.set("user", who.user);
  c.set("email", ""); // Only adding a person reads it, and no tool does that.
  c.set("session", { id: "", createdAt: new Date(0) }); // Never fresh: what asks for a new sign-in stays with the person.
  c.set("via", who.via);
  await next();
});
inside.onError((error) => { throw error; }); // Whoever called reports it, with its cause. Hono would answer 500 and say nothing.
inside.route("/apps", pages);
inside.route("/people", people);
inside.route("/studios", studios);

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
/** The answer of a page call. With `no` it was refused, and `said` has `error` and `message`. */
export type Said = { no: boolean; said: Record<string, unknown> };
async function ask(who: Connection, method: Method, path: string, body?: object | Uint8Array<ArrayBuffer>): Promise<Said> {
  const sent = body === undefined || body instanceof Uint8Array ? body : JSON.stringify(body);
  const request = new Request(new URL(`/api${path}`, env.AUTH_ORIGIN), { method, body: sent, headers: { "Content-Type": body instanceof Uint8Array ? "application/octet-stream" : "application/json" } });
  callers.set(request, who);
  const answer = await inside.fetch(request, env, { waitUntil, passThroughOnException() {}, props: {} } as unknown as ExecutionContext);
  return { no: !answer.ok, said: (await answer.json()) as Record<string, unknown> };
}
/** `app` comes from the gate of worker/mcp.ts, so it is in the studio of the agent. `path` starts with a slash, or is empty. */
export const ofApp = (who: Connection, app: App, method: Method, path: string, body?: object | Uint8Array<ArrayBuffer>) => ask(who, method, `/apps/${app.id}${path}`, body);
export const ofStudio = (who: Connection, method: Method, path: string, body?: object | Uint8Array<ArrayBuffer>) => ask(who, method, `/studios/${encodeURIComponent(who.workspace)}${path}`, body);
/** The same for what stands under /api/people: the name of the studio. No tool adds, changes or removes a person. */
export const ofPeople = (who: Connection, method: Method, path: string, body?: object) => ask(who, method, `/people/${encodeURIComponent(who.workspace)}${path}`, body);

/* What worker/mcp.ts gives to the files with more tools. */

export type Answer = { content: { type: "text"; text: string }[]; isError?: true };
/**
 * `needs`: a right of the person. Without it the tool only reads. `manage`: the person must have picked "Manage everything" for this agent. `noKey`: an agent key cannot call it.
 * `takes`: it only takes away, so it goes on when the database has no writes left. `again`: a second call does it a second time.
 */
export type ToolKind = { title: string; does: string; needs?: Right; destructive?: true; manage?: true; noKey?: true; takes?: true; again?: true };
export type Kit = {
  who: Connection;
  tool: <Input extends z.ZodObject>(id: string, about: ToolKind & { input: Input }, run: (input: z.output<Input>) => Promise<Answer>) => void;
  /** Finds the app in the studio of the agent, and says no when it is closed or full. `takes`: the tool only takes away, so it passes both. */
  inApp: (id: string, run: (app: App, object: DurableObjectStub<AppObject>) => Promise<Answer>, takes?: boolean) => Promise<Answer>;
};
