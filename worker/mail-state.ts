import { createHash } from "node:crypto";
import type { MailNow, MailWhy } from "./contract";

/*
 * Whether email works in this copy. It comes from real sends only: a deploy does not check the sender, and neither do we.
 * One row of ops_setting, `mail_state`, which a send changes only when it learned something new. It holds no address.
 */

/** Of the sender, as it was. A new MAIL_FROM is not tested, whatever the old one did. */
const markOf = (address: string) => createHash("sha256").update(address.trim().toLowerCase()).digest("base64url").slice(0, 22);

/** `own`: the address of the owner is what failed. A mail to somebody else then says nothing about it. `plan`: since when Cloudflare refuses codes to other people because of the plan. */
type Saved = { sender: string; state: "not_tested" | "works" | "fails"; since: number; code?: string; own?: true; plan?: number };

/** The page of Cloudflare's dashboard. `:account` stands there as it is: Cloudflare puts the account of the person in. */
const page = (name: string, path: string) => ({ name, url: `https://dash.cloudflare.com/?to=/:account/${path}` });
const SENDING = page("Email Sending", "email-service/sending");
const ADDRESSES = page("Destination addresses", "email-service/routing");
const LOGS = page("Workers & Pages", "workers-and-pages");

const DOMAIN = { says: "The domain of the sender is not set up for Email Sending in this Cloudflare account.", next: "Open Email Sending, choose Onboard Domain and pick the domain. Then send the test again.", link: SENDING };
const VERIFY = { says: "On the Free plan your address must be verified at Cloudflare first.", next: "Open Email Routing, then Destination addresses. Add your address and press the link in Cloudflare's mail. Then send the test again. The paid Workers plan needs no verified address.", link: ADDRESSES };
const TOO_MANY = "Too many mails for now.";
/** What the owner reads for each code of Cloudflare's `send()`, read in its docs on 2026-12-25: email-service/api/send-emails/workers-api. The codes about attachments, headers and size cannot come from our mails. */
const CODES: Record<string, Omit<MailWhy, "code">> = {
  E_SENDER_DOMAIN_NOT_AVAILABLE: DOMAIN,
  E_SENDER_DOMAIN_NOT_CONFIGURED: DOMAIN,
  E_EMAIL_SENDING_NOT_READY: { says: "Cloudflare is still setting the domain of the sender up.", next: "Send the test again later. It can take up to a day.", link: SENDING },
  E_SENDER_NOT_VERIFIED: { says: "This copy may not send from that address.", next: "Look at allowed_sender_addresses under send_email in the settings of the Worker, or choose another sender.", link: SENDING },
  E_RECIPIENT_PLAN_RESTRICTED: VERIFY,
  E_RECIPIENT_NOT_ALLOWED: { ...VERIFY, says: "Cloudflare may send to this address only after it is verified." },
  E_RECIPIENT_SUPPRESSED: { says: "Cloudflare holds mail to this address back, after a bounce or a complaint.", next: "Open Email Sending, then Suppressions, and remove the address there. Then send the test again.", link: SENDING },
  E_ACCOUNT_SUSPENDED: { says: "Cloudflare paused sending for this account.", next: "Open Email Sending and read why.", link: SENDING },
  E_DAILY_LIMIT_EXCEEDED: { says: `${TOO_MANY} The account used up what Cloudflare lets it send in a day.`, next: "Mail goes on when Cloudflare allows more. Mail to an address that is verified at Cloudflare does not count, so verify yours.", link: ADDRESSES },
  E_RATE_LIMIT_EXCEEDED: { says: `${TOO_MANY} Cloudflare slows down many mails at once.`, next: "Send the test again in some minutes.", link: SENDING },
  E_DELIVERY_FAILED: { says: "The mail server of this address did not take the mail.", next: "Check the address, or use another one. Then send the test again.", link: SENDING },
  E_INTERNAL_SERVER_ERROR: { says: "Cloudflare's email did not work at that moment.", next: "Send the test again in some minutes.", link: SENDING },
};
export const whyOf = (code: string): MailWhy => ({ code, ...(CODES[code] ?? { says: `Cloudflare did not send the mail. Its code is ${code}.`, next: "Open this Worker at Cloudflare and read its logs under Observability.", link: LOGS }) });

/** These fail for every receiver. All others are about one address, or about one moment. */
const OF_SENDER = new Set(["E_SENDER_DOMAIN_NOT_AVAILABLE", "E_SENDER_DOMAIN_NOT_CONFIGURED", "E_EMAIL_SENDING_NOT_READY", "E_SENDER_NOT_VERIFIED", "E_ACCOUNT_SUSPENDED"]);
/** These are about the address. After any other failure, such as too many mails at one moment, each mail that goes out shows that email works. */
const isOfAddress = (code: string) => code.startsWith("E_RECIPIENT_") || code === "E_DELIVERY_FAILED";
const PLAN = "E_RECIPIENT_PLAN_RESTRICTED";

const savedIn = (text: string | null, sender: string): Saved | null => {
  const saved = text ? (JSON.parse(text) as Saved) : null;
  return saved?.sender === sender ? saved : null;
};
/** What one send changes. `code`: null when Cloudflare took the mail. `ours`: it went to the owner, or to where the alerts go. */
export function learn(old: Saved | null, sender: string, { code, ours }: { code: string | null; ours: boolean }, now: number): Saved | null {
  const plan = ours ? old?.plan : code === null ? undefined : code === PLAN ? (old?.plan ?? now) : old?.plan;
  const rest = plan === undefined ? {} : { plan };
  if (code === null && (ours || !(old?.state === "fails" && old.own))) return { sender, state: "works", since: old?.state === "works" ? old.since : now, ...rest };
  if (code !== null && (ours || OF_SENDER.has(code))) return { sender, state: "fails", since: old?.state === "fails" ? old.since : now, code, ...(isOfAddress(code) && { own: true as const }), ...rest };
  if (!old) return plan === undefined ? null : { sender, state: "not_tested", since: now, ...rest };
  const { plan: _, ...kept } = old;
  return { ...kept, ...rest };
}

const ROW = "SELECT value FROM ops_setting WHERE name = 'mail_state'";
/** Writes down how a send went, when that is news. It never throws: a mail that went out stays sent. */
export async function noteSend(env: Env, went: { code: string | null; ours: boolean }) {
  try {
    const text = await env.DB.prepare(ROW).first<string>("value");
    const sender = markOf(env.MAIL_FROM);
    const next = JSON.stringify(learn(savedIn(text, sender), sender, went, Date.now()));
    if (next !== "null" && next !== text) await env.DB.prepare("INSERT INTO ops_setting (name, value) VALUES ('mail_state', ?) ON CONFLICT DO UPDATE SET value = excluded.value").bind(next).run();
  } catch {}
}

/** Where the sender is written: in a copy from the deploy button in its repo, and in any other in the file of the setup. */
const WHERE = (env: Env) =>
  env.SETUP_PASSWORD
    ? 'In the repo of your copy, open wrangler.jsonc. Under "vars", remove the two slashes before MAIL_FROM, write the address and commit.'
    : 'In the folder of your copy, write the address as "from" into install.json and run `bun run setup`.';

/** The state in words, for each page of the desk and for the first setup. */
export async function mailNow(env: Env): Promise<MailNow> {
  if (!env.MAIL_FROM)
    return {
      state: "no_sender",
      since: null,
      code: null,
      says: "This copy has no sender address, so it cannot send any email.",
      next: `Email needs a domain in this Cloudflare account that is set up for Email Sending. ${WHERE(env)} On the Free plan, mail reaches only addresses that are verified at Cloudflare. Without a domain no email is possible: look at this page from time to time. Cloudflare has budget alerts of its own for pay-as-you-go accounts.`,
      link: SENDING,
      codes: null,
    };
  const saved = savedIn(await env.DB.prepare(ROW).first<string>("value"), markOf(env.MAIL_FROM));
  const codes = saved?.plan === undefined ? null : "Cloudflare refuses codes to other people. Mail to an address that is not verified at Cloudflare needs the paid Workers plan.";
  if (saved?.state === "works") return { state: "works", since: saved.since, code: null, says: "Email works. A mail went out.", next: null, link: null, codes };
  if (saved?.state === "fails") return { state: "fails", since: saved.since, ...whyOf(saved.code!), codes };
  return { state: "not_tested", since: null, code: null, says: "Nobody has tested yet whether email from this copy arrives.", next: "Send yourself the test mail.", link: null, codes };
}

/* Where the alerts of the copy go. */

/** The row `alert_to`: the address, and for which owner it was chosen. After a new owner it counts no more, or the old one would go on to read the alerts. */
export const ownerMark = (env: Pick<Env, "OPS_ROOT_EMAIL">) => markOf(env.OPS_ROOT_EMAIL ?? "");
/** The address that somebody proved with a code, or null: then the alerts go to the sign-in address of the owner. `failed`: the code of Cloudflare when the last alert did not go there. */
export async function alertTo(env: Env): Promise<{ to: string; failed: string | null } | null> {
  return env.DB.prepare("SELECT value ->> 'to' AS \"to\", value ->> 'failed' AS failed FROM ops_setting WHERE name = 'alert_to' AND value ->> 'owner' = ?").bind(ownerMark(env)).first();
}
/** Keeps how the last alert to that address went. Without it the desk would say that email works, while the sign-in address gets everything. */
export const noteAlertTo = (env: Env, to: string, failed: string | null) =>
  env.DB.prepare("UPDATE ops_setting SET value = json_set(value, '$.failed', ?1) WHERE name = 'alert_to' AND value ->> 'to' = ?2 AND value ->> 'failed' IS NOT ?1").bind(failed, to).run();
