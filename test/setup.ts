import { type D1Migration, applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { vi } from "vitest";
import { Store } from "../worker/app-object/store";
import { pace } from "../worker/guard";
import { meter } from "../worker/meter";

// Every test file starts with the tables of D1.
await applyD1Migrations(env.DB, (env as Env & { MIGRATIONS: D1Migration[] }).MIGRATIONS);

// A new copy lets nobody join without an invite. Most tests need people, so here sign-up is open. A test of the door says its own number.
await env.DB.prepare("INSERT INTO ops_setting (name, value) VALUES ('sign_ups_per_day', '100')").run();

// The mail service is the one thing that is pretended everywhere. A test that reads the mails puts its own in this place.
Object.assign(env, { EMAIL: { send: async () => ({ messageId: "0" }) } });
// And no test asks the real model, also not an alarm that still runs after its test. This one says what the real one says on a developer's own machine.
Object.defineProperty(env, "AI", { configurable: true, enumerable: true, writable: true, value: { run: async () => Promise.reject(new Error("The model needs to be run remotely")) } });

// An object counts one read of 50, by chance. Here none, so that a test counts the same rows every time. test/limits.test.ts turns it on.
Store.lucky = () => false;
meter.lucky = () => false; // The same for one request of 100: test/outside.test.ts.
pace.judge = 0; // And the marks of the limits are made after each count.

// The usual second was too short for a mail on GitHub's machine. A wait still ends at once when it has what it waits for.
const waitFor = vi.waitFor;
vi.waitFor = (what, options) => waitFor(what, { timeout: 60_000, ...(typeof options === "number" ? { timeout: options } : options) }); // Also beside an `interval`.
