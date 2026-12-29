import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { load } from "../scripts/load";
import { createApp } from "../worker/apps";
import { madeStudio, secretFor } from "./agent";

/* The load test script, against the real API of this copy. */

const send = (url: string, init: RequestInit) => exports.default.fetch(url, init);

describe("the load test", () => {
  it("sends what it says, one by one and in batches, and its totals are those of the board", async () => {
    await madeStudio("load");
    const actor = { user: "owner of load", workspace: "load", role: "owner" } as const;
    const secret = await secretFor(actor, (await createApp(env.DB, actor, "Load"))!);
    const run = async (...more: string[]) => {
      const said: string[] = [];
      await load(["https://scoreroost.test", "--rate", "1000", ...more], secret, send, (line) => said.push(line));
      return said.join("\n");
    };

    const single = await run("--seconds", "0.02");
    expect(single).toContain("This makes 22 calls to https://scoreroost.test: 20 that send 20 events");
    expect(single).toContain("Saved 20 of 20 events");
    expect(single).toContain("Requests refused with 429: 0. With 503: 0.");
    expect(single).toContain('Players on the board "load": 20. Players whose events this run saved: 20.');
    // A second run has keys of its own, so its events count too.
    const batch = await run("--seconds", "0.06", "--batch", "--players", "80");
    expect(batch).toContain("Saved 100 of 100 events");
    expect(batch).toContain('Players on the board "load": 80. Players whose events this run saved: 80.');
  });

  it("starts only with an address and a key, and sends the key over https only", async () => {
    const never = () => Promise.reject(new Error("It sent."));
    await expect(load([], "sr_sk_x", never)).rejects.toThrow("Use it like this");
    await expect(load(["https://scoreroost.test"], undefined, never)).rejects.toThrow("Use it like this");
    await expect(load(["http://scoreroost.test"], "sr_sk_x", never)).rejects.toThrow("https");
  });
});
