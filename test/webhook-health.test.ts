import { describe, expect, it } from "vitest";
import { advice, healthOf } from "../src/webhook-health";
import type { MessageLine, WebhookLine } from "../worker/contract";

const hook = (more: Partial<WebhookLine> = {}): WebhookLine => ({ id: "a", url: "https://hooks.game.example/in", events: ["level.up"], off: false, failing_since: null, ...more });
const message = (number: number, state: MessageLine["state"], more: Partial<MessageLine> = {}): MessageLine => ({ number, webhook: "a", type: "level.up", created_at: "2026-12-22T00:00:00.000Z", state, tries: 1, status: 200, next_try_at: null, ...more });
const since = "2026-12-22T00:00:00.000Z";

describe("whether a webhook arrives", () => {
  it("says so from its line and its own messages only", () => {
    expect(healthOf(hook(), []).is).toBe("quiet");
    expect(healthOf(hook(), [message(1, "sent", { webhook: "b" })]).is).toBe("quiet");
    expect(healthOf(hook(), [message(1, "waiting", { tries: 0, status: null })]).is).toBe("waiting");
    expect(healthOf(hook(), [message(2, "sent"), message(1, "failed", { status: 500 })])).toMatchObject({ is: "on", arrived: { number: 2 }, failed: { number: 1 }, lost: 1 });
    expect(healthOf(hook({ failing_since: since }), [message(3, "waiting", { status: 500 }), message(2, "sent")])).toMatchObject({ is: "failing", failed: { number: 3 }, lost: 0 });
    // A message that was never tried gives no reason.
    expect(healthOf(hook({ off: true, failing_since: since }), [message(2, "failed", { tries: 0, status: null }), message(1, "failed", { status: 404 })])).toMatchObject({ is: "stopped", failed: { number: 1 }, lost: 2 });
    expect(healthOf(hook({ off: true }), [message(1, "sent")]).is).toBe("off");
  });

  it("says what to do about each kind of answer", () => {
    expect(advice(null)).toContain("no answer");
    for (const [status, word] of [[302, "redirect"], [401, "signature"], [403, "signature"], [404, "path"], [405, "POST"], [500, "log"], [503, "log"], [418, "200 to 299"]] as const) {
      expect(advice(status), String(status)).toContain(`answered ${status}`);
      expect(advice(status), String(status)).toContain(word);
    }
  });
});
