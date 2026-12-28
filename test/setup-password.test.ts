import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Door } from "../worker/contract";
import { sealed } from "../worker/auth";
import { REASONS } from "../worker/reasons";
import { Person, SITE, worker } from "./agent";

/* The one sign-in with the password that the owner of a copy typed into Cloudflare's form: worker/setup-password.ts. */

const OWNER = "owner@scoreroost.test"; // As vitest.config.ts has it.
const PASSWORD = "a made-up password for tests";
const door = async () => (await worker(`${SITE}/api/door`)).json<Door>();
const type = (who: Person, body: object, headers: object = {}) =>
  who.open("/auth/setup", { method: "POST", headers: { Origin: SITE, "Content-Type": "application/json", ...headers }, body: JSON.stringify({ password: PASSWORD, ...body }) });
const answer = async (res: Response) => [res.status, (await res.json<{ error?: string }>()).error];
const me = async (who: Person) => (await who.open("/api/me")).json<{ email?: string }>();
const WRONG = [400, "wrong_setup"];

beforeEach(async () => {
  env.SETUP_PASSWORD = PASSWORD;
  for (const table of ["verification", "session", '"user"']) await env.DB.prepare(`DELETE FROM ${table}`).run();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete env.SETUP_PASSWORD;
  env.OPS_ROOT_EMAIL = OWNER;
});

describe("the setup password of a copy", () => {
  it("lets the owner in once, with the desk, on a copy where nobody was added", async () => {
    expect(await door()).toMatchObject({ setup: "open" });
    const owner = new Person(OWNER);
    const res = await type(owner, {});
    expect([res.status, await res.json()]).toEqual([200, { url: `${SITE}/app` }]);
    expect(await me(owner)).toMatchObject({ email: OWNER });
    expect((await owner.open("/api/ops/overview")).status).toBe(200);
    expect(await door()).toMatchObject({ setup: "used" });
    expect(await answer(await type(new Person(OWNER), {}))).toEqual(WRONG);
    // The rest of the sign-in did not change.
    expect(await env.DB.prepare("SELECT count(*) AS n FROM session").first("n")).toBe(1);
  });

  it("works once more for each new value, and the old value stays used", async () => {
    expect((await type(new Person(OWNER), {})).status).toBe(200);
    env.SETUP_PASSWORD = "another made-up password";
    expect(await door()).toMatchObject({ setup: "open" });
    expect(await answer(await type(new Person(OWNER), {}))).toEqual(WRONG);
    expect((await type(new Person(OWNER), { password: "another made-up password" })).status).toBe(200);
    env.SETUP_PASSWORD = PASSWORD;
    expect(await door()).toMatchObject({ setup: "used" });
  });

  it("is used once by two at the same moment", async () => {
    const both = await Promise.all([new Person(OWNER), new Person(OWNER)].map(async (who) => (await type(who, {})).status));
    expect(both.sort()).toEqual([200, 400]);
  });

  it("opens nothing for a wrong password", async () => {
    const said = [];
    for (const body of [{ password: "a made-up password for test" }, { password: PASSWORD.toUpperCase() }, { password: PASSWORD.replace(" ", "  ") }]) {
      const res = await type(new Person("x"), body);
      said.push(`${res.status} ${await res.text()} ${res.headers.get("Set-Cookie")}`);
    }
    expect(new Set(said)).toEqual(new Set([`400 ${JSON.stringify({ error: "wrong_setup", message: REASONS.wrong_setup })} null`]));
    expect(await env.DB.prepare('SELECT count(*) AS n FROM "user"').first("n")).toBe(0);
    expect(await door()).toMatchObject({ setup: "open" });
  });

  it("stops after 50 tries a day, also for the right one, and a new value works at once", async () => {
    expect(await answer(await type(new Person(OWNER), { password: "wrong" }))).toEqual(WRONG);
    await env.DB.prepare("UPDATE verification SET value = '49' WHERE id LIKE 'setup tries %'").run();
    expect(await answer(await type(new Person(OWNER), { password: "wrong" }))).toEqual(WRONG);
    expect(await answer(await type(new Person(OWNER), {}))).toEqual([429, "setup_tries"]);
    env.SETUP_PASSWORD = "another made-up password";
    expect((await type(new Person(OWNER), { password: "another made-up password" })).status).toBe(200);
  });

  it("can be used again when the sign-in behind it failed", async () => {
    await env.DB.prepare("ALTER TABLE session RENAME TO away").run();
    vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect((await type(new Person(OWNER), {})).status).toBe(500);
    } finally {
      await env.DB.prepare("ALTER TABLE away RENAME TO session").run();
    }
    expect((await type(new Person(OWNER), {})).status).toBe(200);
  });

  it("can be used again when the database failed before the sign-in began", async () => {
    await env.DB.prepare(`CREATE TRIGGER no_code BEFORE INSERT ON verification WHEN NEW.identifier = '${sealed(`sign-in-otp-${OWNER}`)}' BEGIN SELECT RAISE(ABORT, 'made up'); END`).run();
    vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect((await type(new Person(OWNER), {})).status).toBe(500);
    } finally {
      await env.DB.prepare("DROP TRIGGER no_code").run();
    }
    expect(await door()).toMatchObject({ setup: "open" });
    expect((await type(new Person(OWNER), {})).status).toBe(200);
  });

  it("does not mind a space or a line end around it, on either side", async () => {
    env.SETUP_PASSWORD = `${PASSWORD}\n`;
    expect((await type(new Person(OWNER), { password: ` ${PASSWORD} ` })).status).toBe(200);
    env.SETUP_PASSWORD = PASSWORD; // The same one, and it was used.
    expect(await answer(await type(new Person(OWNER), {}))).toEqual(WRONG);
  });

  it("works from our own page only, and only where there is one", async () => {
    expect(await answer(await type(new Person(OWNER), {}, { Origin: "https://evil.example" }))).toEqual([403, "forbidden"]);
    for (const more of [{ more: 1 }, { email: "stranger@example.com" }]) expect(await answer(await type(new Person(OWNER), more))).toEqual([400, "bad_request"]); // Nobody chooses who the owner is.
    env.SETUP_PASSWORD = "1"; // Any one will do.
    expect((await type(new Person(OWNER), { password: "1" })).status).toBe(200);
    env.SETUP_PASSWORD = " ";
    expect(await door()).not.toHaveProperty("setup");
    expect(await answer(await type(new Person(OWNER), { password: " " }))).toEqual(WRONG);
    delete env.SETUP_PASSWORD;
    expect(await door()).not.toHaveProperty("setup");
    expect(await answer(await type(new Person(OWNER), {}))).toEqual([404, "not_found"]);
  });

  it("lets nobody in while the copy has no owner, and reads an address with a space around it", async () => {
    env.OPS_ROOT_EMAIL = "";
    expect(await door()).toMatchObject({ setup: "no_owner" });
    expect(await answer(await type(new Person(OWNER), {}))).toEqual(WRONG);
    env.OPS_ROOT_EMAIL = "no address";
    expect(await door()).toMatchObject({ setup: "no_owner" });
    expect(await answer(await type(new Person(OWNER), {}))).toEqual(WRONG);
    env.OPS_ROOT_EMAIL = ` ${OWNER.toUpperCase()} `;
    expect((await type(new Person(OWNER), {})).status).toBe(200);
  });

  it("keeps neither the password nor the address in the database", async () => {
    await type(new Person(OWNER), { password: "a wrong one of the owner" });
    await type(new Person(OWNER), {});
    const { results } = await env.DB.prepare("SELECT * FROM verification").all();
    expect(results.length).toBeGreaterThan(1);
    for (const text of [PASSWORD, "a wrong one", OWNER]) expect(JSON.stringify(results)).not.toContain(text);
  });
});
