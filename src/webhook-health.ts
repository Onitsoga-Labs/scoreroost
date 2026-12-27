import type { MessageLine, WebhookLine } from "../worker/contract";

/*
 * Does a webhook arrive, and what to do when it does not. All of it comes from the webhook's line and from the last messages,
 * which stand newest first. worker/app-object/outbox.ts has the rules.
 */

/** `stopped`: we turned it off. `off`: the developer did. `waiting`: something was sent to it and nothing has arrived. */
export type Health = "on" | "failing" | "stopped" | "off" | "waiting" | "quiet";

export function healthOf(hook: WebhookLine, messages: MessageLine[]) {
  const mine = messages.filter((one) => one.webhook === hook.id);
  const arrived = mine.find((one) => one.state === "sent");
  // The newest one that was tried and did not arrive says why.
  const failed = mine.find((one) => one.state !== "sent" && one.tries > 0);
  const lost = mine.filter((one) => one.state === "failed").length;
  const is: Health = hook.off ? (hook.failing_since ? "stopped" : "off") : hook.failing_since ? "failing" : arrived ? "on" : mine.length ? "waiting" : "quiet";
  return { is, arrived, failed, lost };
}

/** What the server said, and what to do about it. Null: there was no answer in time. */
export function advice(status: number | null) {
  if (status === null) return "We got no answer. Check that your server is up and answers within 10 seconds.";
  const todo =
    status >= 300 && status < 400
      ? "We follow no redirect, so give the final address."
      : status === 401 || status === 403
        ? "Let the request in without a login, and check its signature."
        : status === 404 || status === 405 || status === 410
          ? "Check the path of the address, and that it takes a POST."
          : status >= 500
            ? "Look for the error in your server's log."
            : "Answer with a status from 200 to 299.";
  return `Your server answered ${status}. ${todo}`;
}
