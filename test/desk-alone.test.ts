import { env } from "cloudflare:workers";
import { expect, it } from "vitest";
import type { OpsPeople, OpsPersonInfo, OpsSettings } from "../worker/contract";
import { Person, SITE } from "./agent";

/* The desk of somebody who runs their copy alone, and their own login on it. */

const owner = new Person("owner@scoreroost.test");
const desk = async <T>(path: string, method = "GET", body?: unknown) => {
  const res = await owner.open(`/api/ops${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { Origin: SITE, "Content-Type": "application/json" } });
  return { status: res.status, body: (await res.json()) as T };
};
const alone = async () => (await desk<OpsSettings>("/settings")).body.alone;
const idOf = async (email: string) => (await desk<OpsPeople>("/people")).body.people.find((one) => one.email === email)!.user;

it("says that the owner is alone until somebody else has a login", async () => {
  await owner.signIn();
  expect(await alone()).toBe(true);
  expect((await desk("/people", "POST", { email: "ann@scoreroost.test" })).status).toBe(200);
  expect(await alone()).toBe(false);
  expect((await desk<OpsSettings>("/settings", "PATCH", { intake: "on" })).body.alone).toBe(false);
  await desk(`/people/${await idOf("ann@scoreroost.test")}`, "DELETE", { email: "ann@scoreroost.test" });
  expect(await alone()).toBe(true);
});

it("does not let the desk freeze or delete the owner's own login", async () => {
  const id = await idOf(owner.email);
  for (const [path, method, body] of [
    [`/people/${id}/freeze`, "POST", { frozen: true }],
    [`/people/${id}`, "DELETE", { email: owner.email }],
  ] as const) {
    const res = await desk<{ error: string }>(path, method, body);
    expect([res.status, res.body.error], `${method} ${path}`).toEqual([409, "own_login"]);
  }
  expect(await env.DB.prepare("SELECT count(*) AS n FROM frozen_person").first<number>("n")).toBe(0);
  expect((await desk(`/people/${id}/freeze`, "POST", { frozen: false })).status).toBe(200);
  expect((await desk<OpsPersonInfo>(`/people/${id}`)).body.you).toBe(true);
});
