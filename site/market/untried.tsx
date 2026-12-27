import type { ReactNode } from "react";

/*
 * What nobody has tried on real Cloudflare, a real phone or in a real store yet. Each page of such a part shows its sentence in plain sight.
 * On the day after a real test, change or remove the sentence here.
 */
const SAYS = {
  messages: "Push and the inbox haven't run on a real Cloudflare account or a real phone yet, only in our own tests, and we've never sent a real push. Try them with a test game first.",
  rooms: "Rooms haven't run on a real Cloudflare account or a real phone yet, only in our own tests. Try them with a test game first.",
  tournaments: (
    <>
      Tournaments haven't run on a real Cloudflare account yet, only in our own tests, and no real players have entered one. Run the first one in a <a href="/docs/test-app">test app</a>, where you can move the clock forward.
    </>
  ),
  items: "Items, gift codes and purchase checks haven't run on a real Cloudflare account or a real phone yet, only in our own tests. No real purchase or refund has gone through them. Try test purchases in both stores before you release.",
  invites: "Invites, groups and player cards haven't run on a real Cloudflare account or a real phone yet, only in our own tests. Try them with a test game first.",
  levels: "Level sharing hasn't run on a real Cloudflare account or a real phone yet, only in our own tests. Try it with a test game first.",
  health: "Crash reports, A/B tests and version checks haven't run on a real Cloudflare account or a real phone yet, only in our own tests. Try them with a test game first.",
} satisfies Record<string, ReactNode>;

export const Untried = ({ of }: { of: keyof typeof SAYS }) => <p className="untried">{SAYS[of]}</p>;
