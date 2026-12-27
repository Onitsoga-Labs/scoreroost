import { CHECK, onThisMachine } from "../worker/website";

/* Cloudflare Turnstile on a page of ours, for site/form.ts, site/list-form.ts and site/check-frame.ts. site/ask.ts looks at the token. Nothing of Cloudflare is loaded before `start` or `take`. */

type Turnstile = { render: (box: HTMLElement, options: Record<string, unknown>) => string; reset: (widget: string) => void };
const theirs = () => (globalThis as unknown as { turnstile: Turnstile }).turnstile;

const load = () =>
  new Promise<void>((done, failed) => {
    const script = document.createElement("script");
    script.src = `${CHECK.host}/turnstile/v0/api.js?render=explicit`;
    script.onload = () => done();
    script.onerror = () => (script.remove(), failed());
    document.head.append(script);
  });

const LONGEST = 60_000;

/**
 * The check inside `box`. `action` is the name of the form, and the server wants the same one.
 * `take` waits for a token: "" when the check failed or took a minute, and null when Cloudflare's script did not load. A token works once, so `again` asks for the next one.
 */
export function checkIn(box: HTMLElement, action: string) {
  let loading: Promise<void> | undefined;
  let widget: string | undefined;
  let token = "";
  let failed = false; // Before a press too, so that the press doesn't wait a minute for it.
  let tell = (_: string | null) => {};
  const got = (one: string) => ((failed = !one), tell((token = one)));
  const draw = () => {
    box.replaceChildren();
    widget = theirs().render(box, {
      sitekey: onThisMachine(location.hostname) ? CHECK.test : CHECK.key,
      action,
      theme: "dark",
      size: box.clientWidth < 300 ? "compact" : "flexible", // The wide one needs 300 pixels.
      "refresh-expired": "auto",
      "response-field": false,
      callback: got,
      "expired-callback": () => (token = ""),
      "error-callback": () => (got(""), true), // It tries again by itself.
      "unsupported-callback": () => got(""),
    });
  };
  const start = () => {
    loading ??= load().then(draw);
    loading.catch(() => ((loading = undefined), tell(null))); // The next field or press tries again.
  };
  return {
    start,
    take: () =>
      new Promise<string | null>((done) => {
        if (token || failed) return done(token);
        const end = setTimeout(() => tell(widget ? "" : null), LONGEST);
        tell = (one) => (clearTimeout(end), done(one));
        start();
      }),
    again: () => {
      token = "";
      failed = false;
      if (widget) theirs().reset(widget);
    },
  };
}
