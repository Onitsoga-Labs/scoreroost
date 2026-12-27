import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import { Agent, Person } from "./agent";

/* The third permission of an agent, "manage": a person picks it, and nothing else gives it. */

const access = async (agent: Agent) => (await agent.use("get_status")).body.access;
const scopesOf = async (agent: Agent) => JSON.parse((await env.DB.prepare("SELECT scopes FROM oauthClient WHERE clientId = ?").bind(agent.store.client.client_id).first<string>("scopes"))!) as string[];

it("is offered to an agent that asks to write, and given only when the person picks it", async () => {
  const eve = new Person("eve@manage.test");
  const all = new Agent("All");
  const { page } = await all.ask(eve, { manage: true });
  expect(page.searchParams.get("scope")!.split(" ").sort()).toEqual(["manage", "offline_access", "read", "write"]);
  expect(await access(all)).toBe("read, write and manage");
  const some = new Agent("Some");
  await some.ask(eve);
  expect(await access(some)).toBe("read and write");
  const none = new Agent("None");
  await none.ask(eve, { write: false });
  expect(await access(none)).toBe("read only");
  // Without "write" it means nothing.
  const odd = new Agent("Odd");
  await odd.ask(eve, { write: false, manage: true });
  expect(await access(odd)).toBe("read only");
  const { agents } = await (await eve.open("/api/agents")).json<{ agents: { name: string; write: boolean; manage: boolean }[] }>();
  expect(agents.filter(({ name }) => ["All", "Some", "None"].includes(name)).map(({ name, write, manage }) => [name, write, manage]).sort()).toEqual([["All", true, true], ["None", false, false], ["Some", true, false]]);
});

it("reaches an agent that registered before it existed, and none that may only read", async () => {
  const ivy = new Person("ivy@manage.test");
  const old = new Agent("Old");
  await old.ask(ivy);
  const set = (scopes: string[]) => env.DB.prepare("UPDATE oauthClient SET scopes = ? WHERE clientId = ?").bind(JSON.stringify(scopes), old.store.client.client_id).run();
  await set(["read", "write", "offline_access"]);
  old.store.tokens = undefined;
  old.client = undefined;
  await old.ask(ivy, { manage: true });
  expect(await access(old)).toBe("read, write and manage");
  expect(await scopesOf(old)).toEqual(["read", "write", "offline_access", "manage"]);
  // Its question names no "write", so nothing is added.
  await set(["read", "offline_access"]);
  const url = new URL(old.url!);
  url.searchParams.set("scope", "read");
  const asked = new URL((await ivy.open(url)).headers.get("Location")!, env.AUTH_ORIGIN);
  expect(asked.pathname).toBe("/connect");
  expect(asked.searchParams.get("scope")!.split(" ").sort()).toEqual(["offline_access", "read"]);
  expect(await scopesOf(old)).toEqual(["read", "offline_access"]);
});
