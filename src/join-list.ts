import type { Kind } from "../site/list-words";
import { LIST, type ListSaid, WEBSITE } from "../worker/website";

/* The sign-up to the mailing list of ScoreRoost, for the desk of a copy and for the page /list of the website. Nothing here runs before a press. */

/** What the person typed and ticked. `topic` is the field that no person sees. */
export type Asked = { email: string; game: string; link: string; kinds: Kind[]; topic?: string };
/** "email" and "link": that field. "none": no tick. "blocked": Cloudflare's script did not load. "failed": everything that we cannot name, such as a website that is away, slow or newer than this copy. */
export type Said = ListSaid | "email" | "link" | "none" | "blocked" | "failed";

export const WORKING = "Checking that you're not a bot. If a box shows up for that, tick it.";
export const SAID: Record<Said, string> = {
  sent: "Check your inbox. If we can write to that address, a link arrives within a few minutes, and you're on the list once you've confirmed. We usually send one a day to each address, so if nothing comes, look in your spam folder or try again tomorrow.",
  email: "Type your whole email address.",
  link: "Type the whole link, such as https://example.com, or leave it empty.",
  none: "Choose at least one kind of email.",
  check: "Check your email address and the link, then try again.",
  robot: "We couldn't tell that you're a person. Nothing was sent, and your text is still here. Try again.",
  blocked: "The check for bots didn't load, so nothing was sent. An ad blocker or your network may have stopped it. Allow challenges.cloudflare.com and try again.",
  throwaway: "That's a temporary address. Use one that you'll keep.",
  full: "Too many people signed up today. Try again tomorrow.",
  closed: "The list is closed right now. You can look again later on our website.",
  failed: "That didn't work, and your copy is fine. You can sign up on our website instead.",
};

const A_REQUEST = 10_000;
const ALL_OF_IT = 90_000; // The check itself takes a minute at most: site/check.ts.

/** What the check for bots gave: a token, or a word of ours or of a newer website. */
export type Checked = { token?: unknown; list?: unknown };
const known = (list: unknown): Said => (typeof list === "string" && ["sent", "check", "robot", "blocked", "throwaway", "full", "closed"].includes(list) ? (list as Said) : "failed");

/** What the person has to put right first, from the top of the form. Nothing is sent for it. */
export function wrongIn({ email, link, kinds }: Asked): "email" | "link" | "none" | undefined {
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())) return "email";
  if (!/^(?:https?:\/\/\S+)?$/i.test(link.trim())) return "link";
  return kinds.length ? undefined : "none";
}

/** The check for bots, for a copy: Turnstile runs on our website only, so a small frame from there does it inside `box`. Nothing calls the website before this. The frame goes as soon as it gave its word. */
export const checkInFrame = (box: HTMLElement) => (stop: AbortSignal) =>
  new Promise<Checked>((resolve) => {
    const frame = document.createElement("iframe");
    const end = (said: Checked) => {
      clearTimeout(quiet);
      removeEventListener("message", hear);
      frame.remove();
      resolve(said);
    };
    const quiet = setTimeout(() => end({ list: "failed" }), A_REQUEST); // The website is away.
    const hear = ({ origin, source, data }: MessageEvent<Checked | null>) => {
      if (origin !== WEBSITE || source !== frame.contentWindow) return;
      clearTimeout(quiet);
      if (data?.list !== "here") end(data ?? {});
    };
    addEventListener("message", hear);
    stop.addEventListener("abort", () => end({ list: "failed" }));
    frame.title = "Check that you're not a bot";
    frame.className = "robot-frame"; // Not `robot`: the website has that one, and gets this style file too.
    frame.referrerPolicy = "no-referrer";
    frame.src = `${WEBSITE}${LIST.check}#${location.origin}`;
    box.append(frame);
  });

/**
 * Waits for the check for bots and sends the form. It never throws. `at` is the address of the website, or empty on the website itself.
 * No cookie goes along, no page address in `Referer`, and nothing follows a redirect to another place.
 */
export async function joinList(at: string, { email, game, link, kinds, topic = "" }: Asked, check: (stop: AbortSignal) => Promise<Checked>, signal?: AbortSignal): Promise<Said> {
  try {
    const stop = AbortSignal.any([AbortSignal.timeout(ALL_OF_IT), ...(signal ? [signal] : [])]); // Safari before 17.4 has no `any`, and throws here.
    const { token, list } = await check(stop);
    if (typeof token !== "string") return known(list);
    const ticks = Object.fromEntries(kinds.map((kind) => [kind, "yes"]));
    // Without a type of our own, so the browser asks no question before it.
    const body = new URLSearchParams({ email: email.trim(), game: game.trim(), link: link.trim(), ...ticks, from: at ? "copy" : "website", token, topic });
    const res = await fetch(at + LIST.join, { method: "POST", body, credentials: "omit", referrerPolicy: "no-referrer", redirect: "error", signal: AbortSignal.any([stop, AbortSignal.timeout(A_REQUEST)]) });
    return res.ok ? known(((await res.json()) as Checked).list) : "failed";
  } catch {
    return "failed";
  }
}
