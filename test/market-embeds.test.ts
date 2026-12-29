import { env, exports } from "cloudflare:workers";
import { beforeAll, expect, it } from "vitest";
import { CARD_SIZES, PERIOD, card } from "../site/market/cards";
import { type Asked, BAD, BEGIN, COLORS, FONTS, MINE, OF, TITLE, dress, lines, mended, secondsAt, settingsOf, timeAt } from "../site/market/dressed";
import { type Actor, createApp } from "../worker/apps";
import { birdName } from "../worker/bird-name";
import { periodName } from "../worker/card";
import { addPublicKey, sealCard } from "../worker/public-keys";
import { madeStudio, secretFor } from "./agent";

/* /embeds draws a frame and a score card in the page. Here the real pages answer the same questions, and every color, line and shape must agree. */

const SITE = "https://scoreroost.test";
const ask = async (path: string, init: RequestInit = {}) => {
  const res = await exports.default.fetch(`${SITE}${path}`, init);
  return { status: res.status, text: await res.text() };
};
const actor: Actor = { user: "owner of market-embeds", workspace: "market-embeds", role: "owner" };
let app: NonNullable<Awaited<ReturnType<typeof createApp>>>;
let key: string;
beforeAll(async () => {
  await madeStudio(actor.workspace);
  app = (await createApp(env.DB, actor, "Game"))!;
  const secret = await secretFor(actor, app);
  const send = async (path: string, body: object) => JSON.parse((await ask(`/v1${path}`, { method: "POST", headers: { Authorization: `Bearer ${secret}` }, body: JSON.stringify(body) })).text);
  expect((await send("/boards", { boards: [{ key: "daily", title: TITLE, mode: "best", order: "low", public: true, shown: { as: "time" } }] })).saved).toBe(true);
  const entries = Array.from({ length: 30 }, (_, i) => ({ player: `p${i + 1}`, occurred_at: new Date().toISOString(), score: secondsAt(i + 1) }));
  expect((await send("/import", { board: "daily", entries })).counted).toBe(30);
  key = ((await addPublicKey(env.DB, actor, app, { name: "website", origins: ["https://game.example"] })) as { key: string }).key;
});

const colorsOf = (css: string) => Object.fromEntries([...css.matchAll(/--([\w-]+):#([0-9a-f]{6});/g)].map(([, name, color]) => [name, color]));

it("gives a frame the colors that the real one gets, whatever somebody asks for", async () => {
  const asked: Asked[] = [BEGIN, ...BAD];
  for (const [, bg] of COLORS.bg) for (const [, text] of COLORS.text) for (const [, accent] of COLORS.accent) asked.push({ bg, text, accent });
  // Middle greys are the hard ones: there neither the text of the dark look nor its background reads.
  for (let i = 0; i < 256; i += 15) asked.push({ bg: i.toString(16).padStart(2, "0").repeat(3), text: "777777", accent: "808080" });
  for (const { bg, text, accent } of asked) {
    const { text: css } = await ask(`/embed/theme.css?bg=${bg}&text=${text}&accent=${accent}`);
    expect([bg, text, accent, colorsOf(css)]).toEqual([bg, text, accent, dress({ bg, text, accent })]);
  }
  // What the button asks for has to give way each time, and what the page starts with has not.
  expect(BAD.map((one) => mended(one).changed)).toEqual(BAD.map(() => true));
  expect(mended(BEGIN).changed).toBe(false);
});

it("shows the first lines, and a visitor who signed in between their neighbors", () => {
  for (let rows = 3; rows <= 20; rows++) {
    const first = Array.from({ length: rows }, (_, i) => i + 1);
    expect(lines(rows, false).map(({ place }) => place)).toEqual(first);
    const near = Math.min(5, rows - 1);
    const mine = lines(rows, true);
    expect(mine.map(({ place }) => place)).toEqual([...first.slice(0, rows - near), ...Array.from({ length: near }, (_, i) => MINE - Math.floor(near / 2) + i)]);
    expect(mine.filter(({ skips }) => skips).map(({ place }) => place)).toEqual([MINE - Math.floor(near / 2)]);
    expect(mine.filter(({ me }) => me).map(({ place }) => place)).toEqual([MINE]);
  }
});

it("places the eggs, writes the times and takes the settings as the real frame does", async () => {
  for (const rows of [3, 5, 12, 20])
    for (const font of Object.keys(FONTS) as (keyof typeof FONTS)[]) {
      const { status, text } = await ask(`/embed/${key}/daily?${settingsOf({ ...BEGIN, rows, font, radius: 24 }).join("&")}`);
      expect(status).toBe(200);
      const real = [...text.matchAll(/<td class="place">(\d+)<\/td>[\s\S]*?<ellipse cx="([\d.]+%)" cy="[\d.]+" rx="[\d.]+" ry="([\d.]+)"[\s\S]*?<td class="score">([^<]+)</g)].map(([, place, at, high, score]) => [Number(place), at, high === "7.5", score]);
      expect(real).toEqual(lines(rows, false).map(({ place, at, large, score }) => [place, at, large, score]));
    }
});

it("draws a score card as the real one, in each size and for each kind of place", async () => {
  expect(PERIOD).toBe(periodName("day", "2026-12-22"));
  for (const place of [1, 2, 11, 23, MINE, OF - 1, OF]) {
    const now = Date.now();
    const said = { title: TITLE, period: PERIOD, place, of: OF, score: timeAt(place), name: birdName(`handle ${place}`) };
    const sealed = sealCard([app.id, now, TITLE, "day", "2026-12-22", place, OF, secondsAt(place), said.name, "none", { as: "time", decimals: 0, unit: null }]);
    const { status, text } = await ask(`/card/${sealed}`);
    expect(status).toBe(200);
    for (const size of CARD_SIZES) {
      const real = new RegExp(`<svg class="card ${size}"[\\s\\S]*?</svg>`).exec(text)![0];
      const mine = card(size, said);
      expect(real).toContain(`viewBox="0 0 ${mine.w} ${mine.h}"`);
      expect(real).toContain(`d="${mine.wire}"`);
      expect(real).toContain(`d="${mine.egg}" transform="${mine.stands}"`);
      expect(real.split(`transform="${mine.mark}"`)).toHaveLength(3); // Both shapes of our mark.
      const words = [...real.matchAll(/<text x="([\d.]+)" y="([\d.]+)" font-size="([\d.]+)"[^>]*text-anchor="(\w+)"[^>]*>([^<]+)<\/text>/g)].map(([, x, y, size, anchor, text]) => ({ x: Number(x), y: Number(y), size: Number(size), anchor, text }));
      expect(words).toEqual(mine.words.map(({ x, y, size, anchor, text }) => ({ x, y, size, anchor, text })));
    }
  }
});
