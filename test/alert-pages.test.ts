import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { beforeEach, expect, it, vi } from "vitest";
import type { AlertRules, OpsAlerts, OpsError, OpsErrors, OpsMail } from "../worker/contract";
import { COPY } from "../worker/guard-words";
import { all, mount, one, settle, words } from "./hooks";

/* The pages about alerts and errors on the desk, the number on the menu, and what a page that broke tells. */

let answers: Record<string, unknown> = {};
let pressed = false; // With it the hooks are stood in for, and a test can press what is drawn.
const api = vi.hoisted(() => vi.fn());
vi.mock("react", async (original) => {
  const real = await original<Record<string, any>>();
  const { hooks } = await import("./hooks");
  const either = Object.fromEntries(Object.entries(hooks).map(([name, stand]) => [name, (...args: unknown[]) => (pressed ? (stand as any)(...args) : real[name](...args))]));
  return { ...real, ...either };
});
vi.mock("../src/api", async (original) => ({ ...(await original<object>()), api, useData: (path: string) => ({ data: answers[path], reload: async () => {} }) }));
const from = async (files: Record<string, () => Promise<unknown>>) => (await Object.values(files)[0]!()) as Record<string, any>;
const { Kinds } = await from(import.meta.glob("../src/ops/alerts.tsx"));
const { Shares } = await from(import.meta.glob("../src/ops/limits.tsx"));
const { Errors } = await from(import.meta.glob("../src/ops/system.tsx"));
const { Setup } = await from(import.meta.glob("../src/ops/setup.tsx"));
const { OpenErrors } = await from(import.meta.glob("../src/shell.tsx"));
const { brokenAt } = await from(import.meta.glob("../src/api.ts"));

const html = (page: unknown, props: object = {}) => renderToStaticMarkup(createElement(MemoryRouter, null, createElement(page as never, props)));
const usual: AlertRules = { kinds: { limits: "now", errors: "now", jobs: "now", apps: "now", people: "now" }, hour: 8, quiet_hours: 6, error_mails: 10 };
const alerts = (rules: Partial<AlertRules> = {}, more: Partial<OpsAlerts> = {}): OpsAlerts => ({ rules: { ...usual, ...rules }, defaults: usual, alerts: "on", waiting: 0, ...more });
const error = (more: Partial<OpsError> = {}): OpsError => ({ cause: "c1", place: "request_failed GET /v1/x", name: "TypeError", message: "It broke.", app: null, app_name: null, first: 1, last: 2, times: 3, solved: null, says: "A call stopped.", next: "Run `bun run update`.", short: false, again: 0, muted: null, version: null, ...more });
const page = (errors: OpsError[], more: Partial<OpsErrors> = {}) => ((answers["/api/ops/errors"] = { errors, jobs: [], hours: [{ hour: "2027-01-02T03", times: 0 }], usual: 0, high: false, ...more }), html(Errors));

beforeEach(() => {
  pressed = false;
  answers = {};
  api.mockReset().mockResolvedValue({});
});

it("saves where calls that only read stop, and brings the default back", async () => {
  pressed = true;
  const save = vi.fn(async () => {});
  const settings = { ...COPY, reads: 70, copy: { requests: 5 } };
  const view = mount(() => Shares({ data: { settings, defaults: { ...COPY, copy: {} } }, save }));
  const type = async (text: string) => {
    one(view.out, "Num", ({ label }) => label.includes("only read")).props.onChange(text);
    await settle();
    one(view.out, "form").props.onSubmit({ preventDefault() {} });
    await settle();
  };
  await type("91"); // Never past the part that is kept for deletions.
  expect(save).not.toHaveBeenCalled();
  await type("60");
  expect(save).toHaveBeenLastCalledWith({ ...settings, reads: 60 }, expect.any(String));
  await one(view.out, "Button", ({ children }) => children === "Back to the defaults").props.onClick();
  expect(save).toHaveBeenLastCalledWith({ ...settings, reads: 80 }, expect.any(String));
});

it("saves a way for each kind, and brings the defaults back with an empty body", async () => {
  const form = html(Kinds, { it: alerts() });
  for (const text of ["Spending limits", "Jobs and backups", "People and studios"]) expect(form, text).toContain(text);
  expect(form).not.toContain("Back to the defaults");
  expect(form).not.toContain("Hour of the daily mail");
  expect(html(Kinds, { it: alerts({}, { alerts: "off" }) })).toContain("Alerts are off");
  pressed = true;
  const view = mount(() => Kinds({ it: alerts({ error_mails: 3 }), reload: async () => {} }));
  one(view.out, "Pick", ({ label }) => label === "Apps").props.onChange("daily");
  await settle();
  one(view.out, "Num", ({ label }) => label.startsWith("Hour")).props.onChange("24");
  await settle();
  one(view.out, "form").props.onSubmit({ preventDefault() {} });
  expect(api).not.toHaveBeenCalled(); // There is no hour 24.
  one(view.out, "Num", ({ label }) => label.startsWith("Hour")).props.onChange("20");
  await settle();
  one(view.out, "form").props.onSubmit({ preventDefault() {} });
  await settle();
  expect(api).toHaveBeenLastCalledWith("/api/ops/alerts", { method: "PUT", body: { ...usual, kinds: { ...usual.kinds, apps: "daily" }, hour: 20, error_mails: 3 } });
  await one(view.out, "Button", ({ children }) => children === "Back to the defaults").props.onClick();
  await settle();
  expect(api).toHaveBeenLastCalledWith("/api/ops/alerts", { method: "PUT", body: {} });
  expect(one(view.out, "Pick", ({ label }) => label === "Apps").props.value).toBe("now");
  // An hour that is wrong and not on the page any more holds up nothing.
  one(view.out, "Pick", ({ label }) => label === "Apps").props.onChange("daily");
  await settle();
  one(view.out, "Num", ({ label }) => label.startsWith("Hour")).props.onChange("99");
  await settle();
  one(view.out, "Pick", ({ label }) => label === "Apps").props.onChange("desk");
  await settle();
  one(view.out, "form").props.onSubmit({ preventDefault() {} });
  expect(api).toHaveBeenLastCalledWith("/api/ops/alerts", { method: "PUT", body: { ...usual, kinds: { ...usual.kinds, apps: "desk" } } });
  view.end();
});

it("says what an error means, that it came back, and that it is muted", () => {
  const open = page([error({ again: 2, muted: "solved", app: "gone", version: "7f3c2a10-94be" })]);
  for (const text of ["A call stopped.", "<code>bun run update</code>", "came back 2 times", "no mails until it", "an app that is gone", "Change the mute", "1 open"]) expect(open, text).toContain(text);
  expect(open).not.toContain("/ops/apps/gone");
  expect(open).not.toContain("Errors by the hour"); // There was none in all these hours.
  const solved = page([error({ solved: 5 })]);
  for (const text of ["none open", "1 solved"]) expect(solved, text).toContain(text);
  expect(solved).not.toContain("Mark solved");
  expect(page([])).toContain("No error is on record.");
  expect(page(Array.from({ length: 25 }, (_, i) => error({ cause: `c${i}` })))).toContain("5 more open");
  const high = page([error()], { hours: [{ hour: "2027-01-02T03", times: 40 }], usual: 4, high: true });
  for (const text of ["far more than usual", "01-02 03:00", "has about 4."]) expect(high, text).toContain(text);
});

it("asks one thing in the first setup, and keeps the pick when the test is skipped", async () => {
  answers = { "/api/ops/alerts": alerts({ hour: 20 }), "/api/ops/limits": undefined, "/api/ops/settings": undefined };
  const it = { mail: { state: "not_tested" }, owner: "owner@studio.example", alert_to: null, steps: ["plan", "mail", "who"], tests_left: 10 } as OpsMail;
  pressed = true;
  const view = mount(() => Setup({ it, step: "mail", reload: async () => {} }));
  const go = () => one(view.out, "Skip").props.go();
  one(view.out, "OneWay").props.onChange("desk");
  await settle();
  expect(all(view.out, ({ type }) => type?.name === "AlertMail")).toHaveLength(0); // Nothing to test for somebody who wants no mail.
  await go();
  expect(api.mock.calls.map(([path, { body }]) => [path, body])).toEqual([
    ["/api/ops/alerts", { ...usual, hour: 20, kinds: { limits: "desk", errors: "desk", jobs: "desk", apps: "desk", people: "desk" } }],
    ["/api/ops/settings", { first_setup: "who" }],
  ]);
  view.end();
});

it("has a number on the menu only while something is open", () => {
  expect(html(OpenErrors, { n: 0 })).toBe("");
  expect(html(OpenErrors, {})).toBe("");
  expect(words(OpenErrors({ n: 1 }))).toBe("1 open error");
});

it("tells where a page broke, and nothing that was typed", () => {
  const broke = (name: string, message: string, stack: string) => Object.assign(new Error(message), { name, stack: `${name}: ${message}\n${stack}` });
  const at = "    at Kt (https://scores.example.test/assets/index-B4x_9.js:12:3456)\n    at x (https://scores.example.test/assets/other.js:1:2)";
  expect(brokenAt(broke("TypeError", "eve typed /secret.js:1:1", at), "/app/eves-game/boards/daily")).toEqual({ page: "/app/:app/boards/:board", name: "TypeError", file: "index-B4x_9.js", line: 12, column: 3456 });
  expect(brokenAt(broke("Not a name 1", "x", "f@https://scores.example.test/assets/index-a.js:3:4"), "/ops/errors")).toMatchObject({ page: "/ops/*", name: "Error", file: "index-a.js" }); // As Firefox and Safari write it.
  expect(brokenAt(new TypeError("Failed to fetch dynamically imported module: https://scores.example.test/assets/ops-x.js"), "/ops")).toBeUndefined();
  expect(brokenAt("a text", "/app")).toBeUndefined();
});
