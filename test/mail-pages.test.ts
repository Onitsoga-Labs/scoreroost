import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { beforeEach, expect, it, vi } from "vitest";
import type { MailNow, OpsMail } from "../worker/contract";
import { ALL, COPY, PRODUCTS } from "../worker/guard-words";
import { whyOf } from "../worker/mail-state";
import { LIST } from "../worker/website";
import { all, mount, one, settle, words } from "./hooks";

/* The pages about email on the desk: the first setup, who gets the alerts, and which limits send no mail. */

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
vi.mock("../src/shell", () => ({ useMe: () => ({ ops: true }), useStudio: () => ({}), useApps: () => ({}) }));
const from = async (files: Record<string, () => Promise<unknown>>) => (await Object.values(files)[0]!()) as Record<string, any>;
const { AlertMail, MailContext } = await from(import.meta.glob("../src/ops/mail.tsx"));
const { Home } = await from(import.meta.glob("../src/ops/overview.tsx"));
const { SpendingLimits } = await from(import.meta.glob("../src/ops/limits.tsx"));
const { MailFails } = await from(import.meta.glob("../src/strip.tsx"));

const now = (state: MailNow["state"], more: Partial<MailNow> = {}): MailNow => ({ state, since: 1, code: null, says: `It is ${state}.`, next: "Run `bun run setup`.", link: { name: "Email Sending", url: "https://dash.example.test/" }, codes: null, ...more });
const mail = (more: Partial<OpsMail> = {}): OpsMail => ({ mail: now("not_tested"), from: "scores@studio.example", players_from: null, owner: "owner@studio.example", alert_to: null, alert_to_fails: null, alerts: "on", first_setup: null, steps: ["plan", "mail", "who"], tests_left: 10, ...more });
const html = (page: unknown, props: object = {}, read: OpsMail = mail(), at = "/") => renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: [at] }, createElement(MailContext, { value: { data: read, reload: async () => {} } }, createElement(page as never, props))));
const form = (it: OpsMail, more: object = {}) => html(AlertMail, { it, reload: async () => {}, ...more });
const copy = { ...COPY, copy: {} };

beforeEach(() => {
  pressed = false;
  api.mockReset();
  answers = {
    "/api/ops/limits": { settings: copy, defaults: copy, begins: "2027-01-01", ends: "2027-02-01", rows_per_score: 9, mail: true, backups: { fewer: [], none: [] }, lines: ALL.map((product) => ({ product, known: "counted", per: PRODUCTS[product].per.free, used: 1, used_today: 1, used_month: 1, limit: 100, usual: 100, dollars: 0, full: null, reaches: null })) },
    "/api/ops/settings": { run_by: "", run_by_contact: "", run_by_notice: "", alerts: "on", intake: "on" },
  };
});

it("opens a new copy with the step that comes next, each with a way past it", () => {
  const plan = html(Home, {}, mail({ first_setup: "plan" }));
  for (const text of ["Set up this copy", "Workers Paid", "100,000 rows a day", "Save and go on", "Skip for now"]) expect(plan, text).toContain(text);
  const step = html(Home, {}, mail({ first_setup: "mail" }));
  for (const text of ["Send a test mail", "Skip for now", "owner@studio.example"]) expect(step, text).toContain(text);
  const who = html(Home, {}, mail({ first_setup: "who" }));
  for (const text of [LIST.open ? "Save and go on" : "Save and finish", "Skip for now", "Skipped. It waits under"]) expect(who, text).toContain(text);
  // It says where the name shows, that it is one for all studios, and what other people here change.
  for (const text of ["Your name and contact", "People who sign in", "one name for all your studios", "data processing agreement"]) expect(who, text).toContain(text);
  answers["/api/ops/settings"] = { ...(answers["/api/ops/settings"] as object), alone: true };
  const alone = html(Home, {}, mail({ first_setup: "who" }));
  for (const [text, there] of [["until you add someone", true], ["data processing agreement", false]] as const) expect(alone.includes(text), text).toBe(there);
  expect(html(Home, {}, mail({ first_setup: "who", mail: now("works") }))).not.toContain("Skipped.");
  for (const page of [plan, step, who]) expect(page.match(/aria-current="step"/g)).toHaveLength(1);
  expect(html(Home)).not.toContain("Set up this copy");
  // A copy from the deploy button, until Cloudflare guards its sign-in.
  vi.stubGlobal("location", { host: "scores.example.com" });
  const steps: OpsMail["steps"] = ["login", "plan", "mail", "who"];
  const login = html(Home, {}, mail({ first_setup: "login", steps }));
  for (const text of ["Four short steps", "scores.example.com", "auth/cloudflare", "owner@studio.example", "Skip for now"]) expect(login, text).toContain(text);
  expect(html(Home, {}, mail({ first_setup: "plan", steps }))).toContain("turn it on later");
  vi.unstubAllGlobals();
});

it("says what each state of email needs", () => {
  // The page takes the sender itself, with an idea from the address of the copy. Cloudflare is named only once a mail did not go out.
  for (const [hostname, value] of [["scoreroost.studio.example", "scores@studio.example"], ["studio.example", "scores@studio.example"], ["studio.co.example", ""], ["games.studio.co.example", "scores@studio.co.example"], ["scoreroost.me.workers.dev", ""], ["127.0.0.1", ""], ["localhost", ""]]) {
    vi.stubGlobal("location", { hostname });
    const none = form(mail({ mail: now("no_sender"), from: null }));
    for (const text of ["Send from", `value="${value}"`, "Save and send a test mail", "Without a domain at Cloudflare"]) expect(none, `${hostname} ${text}`).toContain(text);
    for (const text of ["dash.", "wrangler", "bun run", "Mail comes from", "I have a code"]) expect(none, text).not.toContain(text);
  }
  vi.unstubAllGlobals();
  const off = form(mail({ mail: now("fails", whyOf("E_SENDER_DOMAIN_NOT_AVAILABLE", "scores@studio.example")) }));
  for (const text of ["Cloudflare doesn&#x27;t send mail for studio.example yet", "Pick studio.example", "Open Email Sending"]) expect(off, text).toContain(text);
  const free = whyOf("E_RECIPIENT_PLAN_RESTRICTED", "scores@studio.example");
  const fails = form(mail({ mail: now("fails", free) }));
  for (const text of [free.says, "Destination addresses", "Send a test mail"]) expect(fails, text).toContain(text);
  expect(form(mail({ tests_left: 0 }))).toContain("after midnight UTC");
  expect(form(mail())).not.toContain("Use my sign-in address");
  expect(form(mail({ alert_to: "team@studio.example" }))).toContain("Use my sign-in address");
  const refused = form(mail({ mail: now("works"), alert_to: "team@studio.example", alert_to_fails: { code: "E_X", says: "It bounced.", next: "Look there.", link: { name: "Email Sending", url: "https://dash.cloudflare.com/" } } }));
  for (const text of ["The last alert didn", "It bounced.", "Look there."]) expect(refused).toContain(text);
  // Where email works, the first setup leads on without a test.
  expect(form(mail({ mail: now("works") }), { onward: async () => {} })).toContain("Go on");
});

it("shows on every page that email fails, and nothing else", () => {
  expect(html(MailFails, { mail: now("fails") })).toContain("/ops/settings/mail");
  for (const state of ["no_sender", "not_tested", "works"] as const) expect(html(MailFails, { mail: now(state) })).toBe("");
});

it("marks a limit that sends no mail", () => {
  expect(html(SpendingLimits)).not.toContain("Sends you no mail");
  (answers["/api/ops/limits"] as any).settings = { ...copy, quiet: ["neurons"] };
  expect(html(SpendingLimits).match(/Sends you no mail/g)).toHaveLength(1);
  expect(html(SpendingLimits, {}, mail(), "/ops/limits/plan")).toContain("Limits that send you no mail");
});

it("takes an address only with its code, and tells an old code from a wrong one", async () => {
  pressed = true;
  const onward = vi.fn(async () => {});
  const it = mail();
  const view = mount(() => AlertMail({ it, reload: async () => {}, onward }));
  all(view.out, ({ type }) => type?.name === "Field")[1]!.props.onChange("Team@studio.example");
  await settle();
  api.mockResolvedValueOnce({ sent: true, why: null, now: it });
  one(view.out, "form").props.onSubmit({ preventDefault() {} });
  await settle();
  expect(api).toHaveBeenLastCalledWith("/api/ops/mail/test", { method: "POST", body: { to: "team@studio.example" } });
  const step = () => one(view.out, "CodeStep").props;
  step().onCode(" 111111 ");
  await settle();
  const wrong = { code: "wrong_code", message: "That code is wrong." };
  api.mockRejectedValueOnce(wrong);
  await step().check.act();
  await settle();
  expect(step().check.problem.message).toBe("That code is wrong.");
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 11 * 60_000);
  api.mockRejectedValueOnce(wrong);
  await step().check.act();
  await settle();
  expect(step().check.problem.message).toContain("too old");
  clock.mockRestore();
  expect(onward).not.toHaveBeenCalled();
  api.mockResolvedValueOnce(it);
  await step().check.act();
  await settle();
  expect(api).toHaveBeenLastCalledWith("/api/ops/mail/confirm", { method: "POST", body: { to: "team@studio.example", code: "111111" } });
  expect(onward).toHaveBeenCalledOnce();
  view.end();
});

it("shows why a test mail did not go out, and asks for no code", async () => {
  pressed = true;
  const view = mount(() => AlertMail({ it: mail(), reload: async () => {} }));
  api.mockResolvedValueOnce({ sent: false, why: whyOf("E_DELIVERY_FAILED", "scores@studio.example"), now: mail() });
  one(view.out, "form").props.onSubmit({ preventDefault() {} });
  await settle();
  expect(one(view.out, "Why").props.why.code).toBe("E_DELIVERY_FAILED");
  expect(all(view.out, ({ type }) => type?.name === "CodeStep")).toHaveLength(0);
  expect(words(view.out)).toContain("owner@studio.example");
  view.end();
});

it("saves a new sender with its test mail, and says which one still counts when that fails", async () => {
  pressed = true;
  const it = mail({ mail: now("works") });
  const view = mount(() => AlertMail({ it, reload: async () => {} }));
  const fields = () => all(view.out, ({ type }) => type?.name === "Field");
  fields()[0]!.props.onChange(" New@Other.example ");
  await settle();
  expect(words(view.out)).toContain("Save and send a test mail");
  api.mockResolvedValueOnce({ sent: false, why: whyOf("E_SENDER_DOMAIN_NOT_AVAILABLE", "new@other.example"), now: it });
  one(view.out, "form").props.onSubmit({ preventDefault() {} });
  await settle();
  expect(api).toHaveBeenLastCalledWith("/api/ops/mail/test", { method: "POST", body: { to: "owner@studio.example", from: "new@other.example" } });
  expect(one(view.out, "Why").props.why.next).toContain("Pick other.example");
  expect(words(one(view.out, "Why").props.children)).toContain("mail still comes from scores@studio.example");
  view.end();
});

it("gives the codes to players a sender of their own in the settings only", async () => {
  expect(form(mail())).toContain("Codes to players from another address");
  expect(form(mail(), { onward: async () => {} })).not.toContain("Codes to players");
  expect(form(mail())).not.toContain("Use the usual sender");
  const own = form(mail({ players_from: "codes@play.example" }));
  for (const text of ["<details open", "Use the usual sender", "codes@play.example"]) expect(own, text).toContain(text);
});
