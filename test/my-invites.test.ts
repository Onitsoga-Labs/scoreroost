import { env } from "cloudflare:workers";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import type { Apps, WorkspaceLine } from "../worker/contract";
import { Person, SITE, studioOf } from "./agent";

/* The pages that show an invite to its person: the start page, the way to it, and the two answers. */

let apps: Apps;
vi.mock("../src/api", async (original) => ({ ...(await original<object>()), useData: (path: string) => ({ data: path === "/api/apps" ? apps : { email: "bob@example.com" }, reload: async () => {} }) }));
// By a glob, as in test/kit.test.ts: the types of a browser are not here.
const { Shell, Start, answerInvite } = Object.assign({}, ...(await Promise.all(Object.values(import.meta.glob<object>("../src/{shell,studio-list}.tsx")).map((load) => load())))) as Record<string, any>;
afterEach(() => vi.unstubAllGlobals());

const studio = (id: string) => ({ id, name: `Studio ${id}`, logo: null, role: "owner", state: "active", state_until: null, frozen: false, may: { boards: true, manage: true, clear: true, messages: true, own: true }, most: 100, events: 1000, room: 100, owned: true, viewer_messages: false, offer: null }) as WorkspaceLine;
const invite = (id: string) => ({ id, workspace: `Acme ${id}`, role: "member" as const, by: "ann@example.com", expires: Date.now() + 86_400_000 });
/** The start page inside the frame around it. */
const start = (workspaces: WorkspaceLine[], invites: Apps["invites"]) => {
  apps = { apps: [], workspaces, invites };
  const html = renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: ["/app"] }, createElement(Routes, null, createElement(Route, { element: createElement(Shell) }, createElement(Route, { path: "/app", element: createElement(Start) })))));
  return { html, title: /<h1>(?:<svg.*?<\/svg>|<i.*?<\/i>)?([^<]*)<\/h1>/.exec(html)?.[1], home: /<a[^>]*class="brand[^>]*>/.exec(html)?.[0] };
};

it("shows the invites of a person on the start page, with a yes and a no for each", () => {
  const none = start([], [invite("a")]);
  expect(none.title).toBe("You are invited");
  expect(none.html.split('href="/app/s/+new"')).toHaveLength(3); // On the page and in the rail.
  const one = start([studio("s1")], [invite("a"), invite("b")]);
  expect(one.title).toBe("Your studio");
  expect(one.html).toContain("2 invites");
  expect(one.html).toContain("Studio s1");
  for (const [{ html }, many] of [[none, 1], [one, 2]] as const) {
    expect(html).toContain("<bdi>Acme a</bdi>");
    expect(html).toContain("ann@example.com");
    expect(html.split("Join the studio")).toHaveLength(many + 1);
    expect(html.split("No, thanks")).toHaveLength(many + 1);
  }
  // The logo leads to the list while an invite waits, and to the one studio without one.
  expect(one.home).toContain('href="/app"');
  const plain = start([studio("s1")], []);
  expect(plain.home).toContain('href="/app/s/s1"');
  expect(plain.title).toBeUndefined(); // On its way to the studio.
  expect(plain.html).not.toContain("All studios");
  expect(start([], []).title).toBe("Name your studio");
});

it("sends each answer as the server takes it", async () => {
  const [ann, bob] = [new Person("ann@example.com"), new Person("bob@example.com")];
  for (const one of [ann, bob]) await one.signIn();
  const userOf = (who: Person) => env.DB.prepare("SELECT id FROM user WHERE email = ?").bind(who.email).first<string>("id");
  const { workspace } = await studioOf(env.DB, (await userOf(ann))!);
  const send = { method: "POST", headers: { Origin: SITE, "Content-Type": "application/json", "Sec-Fetch-Mode": "cors" }, body: JSON.stringify({ email: bob.email, role: "viewer" }) };
  const waits = async () => ((await (await bob.open("/api/apps")).json()) as Apps).invites;
  vi.stubGlobal("fetch", (path: string, init: RequestInit) => bob.open(path, { ...init, headers: { ...init.headers, Origin: SITE, "Sec-Fetch-Mode": "cors" } }));
  await ann.open(`/api/people/${workspace}/invites`, send);
  expect(await answerInvite((await waits())[0]!, false)).toEqual({ says: expect.stringContaining("You said no") });
  expect(await waits()).toEqual([]);
  await ann.open(`/api/people/${workspace}/invites`, send);
  const [one] = await waits();
  expect(await answerInvite(one!, true)).toEqual({ studio: workspace, says: `You are in ${one!.workspace} now.` });
  expect(await answerInvite(one!, true)).toEqual({ says: expect.stringContaining("not open any more") }); // As in a second tab. No error, so the list is read again.
  await expect(answerInvite({ ...one!, id: "x" }, true)).rejects.toMatchObject({ code: "bad_request" });
});
