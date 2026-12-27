import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Account, AppLine, WorkspaceLine } from "../worker/contract";
import { search } from "../src/find";
import { checkPicture } from "../worker/pictures";
import { bytes, part, png, webp } from "./picture-files";
import { OWN } from "../worker/looks";
import { GROUNDS, OWN_NAMES, afterAccount, afterStudio, atStudio, faceOf, goesWith, listEvery, notesOf, studioAt, stripOf, sumOf } from "../src/studios";

/* What the pages say about studios: the strip, the logos, where one is, and what the search finds. */

const ui = await Object.values(import.meta.glob<Record<string, any>>("../src/ui.tsx"))[0]!();
const { placesOf } = await Object.values(import.meta.glob<Record<string, any>>("../src/shell.tsx"))[0]!();
const { onlyPicture, placeOn, redraw } = await Object.values(import.meta.glob<Record<string, any>>("../src/picture.ts"))[0]!();
const { api } = await Object.values(import.meta.glob<Record<string, any>>("../src/api.ts"))[0]!();
const { LogoField } = await Object.values(import.meta.glob<Record<string, any>>("../src/logo-field.tsx"))[0]!();
const style = Object.values(import.meta.glob<string>("../src/style.css", { query: "?raw", import: "default", eager: true }))[0]!;
const drawings = Object.keys(import.meta.glob("../src/logos/*.svg")).map((path) => path.replace(/^.*\/|\.svg$/g, ""));

const NOW = Date.UTC(2026, 11, 23, 12);
const DAY = 86_400_000;
const ALL = { boards: true, manage: true, clear: true, messages: true, own: true };
const studio = (more: Partial<WorkspaceLine> = {}): WorkspaceLine => ({ id: "s1", name: "Night Owl", logo: null, role: "owner", state: "active", state_until: null, frozen: false, may: ALL, most: 100, room: 100, owned: true, viewer_messages: false, offer: null, ...more });
const app = (id: string, workspace: string, more: Partial<AppLine> = {}) => ({ id, name: id, workspace, logo: null, status: "live", events: 0, ...more }) as AppLine;
const offer = (more = {}) => ({ desk: false, receiver: "x", from: NOW - DAY, until: NOW + 7 * DAY, ...more });

describe("the strip", () => {
  it("says the most urgent thing, and nothing about a plain studio", () => {
    expect(stripOf(studio(), NOW)).toBeNull();
    // Everything at once. Each round takes away what won.
    const all = { role: "admin", frozen: true, owned: false, state: "closing", state_until: NOW + 30 * DAY, offer: offer() } as const;
    const why = (more: Partial<WorkspaceLine>) => stripOf(studio({ ...all, ...more }), NOW)?.why;
    expect(why({})).toBe("stopped");
    expect(why({ frozen: false })).toBe("no_owner");
    expect(why({ frozen: false, owned: true })).toBe("offer");
    expect(why({ frozen: false, owned: true, offer: null })).toBeUndefined();
  });

  it("offers each person only what they can do", () => {
    const acts = (more: Partial<WorkspaceLine>) => stripOf(studio(more), NOW)?.acts;
    expect(acts({ owned: false, role: "admin" })).toEqual(["take"]);
    expect(acts({ owned: false, role: "viewer" })).toEqual([]);
    expect(acts({ role: "admin", offer: offer() })).toEqual(["accept", "decline"]);
    expect(acts({ role: "admin", offer: offer({ desk: true, from: NOW + 14 * DAY, until: NOW + 28 * DAY }) })).toEqual(["decline"]); // Too early for a yes.
    expect(acts({ offer: offer({ desk: true }) })).toEqual(["stop"]);
    expect(acts({ offer: offer() })).toBeUndefined(); // Their own offer is no news.
    expect(acts({ role: "admin", offer: offer({ until: NOW }) })).toBeUndefined();
  });

  it("names the day, and names none while our desk looks at the studio", () => {
    const says = (more: Partial<WorkspaceLine>) => stripOf(studio(more), NOW)!.says;
    expect(says({ owned: false, state: "closing", state_until: Date.UTC(2027, 1, 21, 23) })).toBe("This studio has no owner. We delete it on 21 February. Its games run until then.");
    for (const state_until of [null, NOW - DAY]) {
      const more = { owned: false, state: "closing", state_until } as const;
      expect(says(more)).toContain("We look at it");
      expect(says(more)).not.toMatch(/\d/);
    }
    expect(says({ offer: offer({ desk: true, from: Date.UTC(2027, 0, 6), until: Date.UTC(2027, 0, 20) }) })).toBe("We offered this studio to one of its admins. From 6 January they can say yes.");
  });
});

describe("a logo", () => {
  it("has a file for each of our drawings, and a token for each ground", () => {
    expect(drawings.sort()).toEqual([...OWN].sort());
    for (const ground of GROUNDS) expect(style).toContain(`--${ground}: oklch(`);
  });

  it("shows the picture, the drawing or the first letter, on a ground that stays", () => {
    const face = (name: string, logo: string | null = null, id = "a") => faceOf({ id, name, logo });
    expect(face("x", "/picture/abc")).toEqual({ picture: "/picture/abc" });
    expect(face("x", "own:0")).toMatchObject({ drawing: "feather" });
    expect(face("x", "own:11")).toMatchObject({ drawing: "lightning" });
    for (const odd of ["own:12", "own:-1", "https://evil.test/x.png"]) expect(face("x", odd), odd).toMatchObject({ letter: "X" });
    for (const [name, letter] of [["night owl", "N"], ["  «élan»", "É"], ["7 seas", "7"], ["ßa", "ß"], ["梟の巣", "梟"], ["بومة", "ب"], ["𐐨x", "𐐀"]]) expect(face(name!), name).toMatchObject({ letter });
    for (const name of ["", "🦉", "--"]) expect(face(name), name).toMatchObject({ drawing: "feather" });
    expect(face("New name")).toEqual({ ...face("Night Owl") });
    expect(new Set(["a", "b", "c", "d"].map((id) => (face("x", null, id) as { ground: string }).ground)).size).toBe(4);
    // A test app looks like its live app.
    expect(faceOf({ id: "b", name: "x", logo: null, test_of: "a" })).toEqual(face("x"));
    expect(faceOf({ id: "b", name: "x", logo: null, test_of: { id: "a" } })).toEqual(face("x"));
  });

  it("is a drawing for the eye only", () => {
    const html = renderToStaticMarkup(createElement(ui.Logo, { of: { id: "a", name: "Owl", logo: "/picture/abc" }, size: 40 }));
    expect(html).toContain('aria-hidden="true"');
    expect(html).toMatch(/<img (?=.*alt="")(?=.*loading="lazy")(?=.*width="40")/);
    expect(renderToStaticMarkup(createElement(ui.Logo, { of: { id: "a", name: "Owl", logo: "own:2" } }))).toContain("<path");
  });
});

describe("where a person is", () => {
  const two = [studio(), studio({ id: "s2", name: "Lagoon", role: "admin" })];
  const apps = [app("a1", "s1"), app("a2", "s2", { events: 5 }), app("t2", "s2", { test: true, events: 9 })];

  it("knows the studio by the address or by the open app", () => {
    expect(studioAt(two, apps, { studio: "s2" })?.id).toBe("s2");
    expect(studioAt(two, apps, { app: "a2" })?.id).toBe("s2");
    for (const at of [{}, { studio: "+new" }, { studio: "gone", app: "s" }, { app: "account" }]) expect(studioAt(two, apps, at)).toBeUndefined();
  });

  it("leads out of a studio, and never back into it", () => {
    expect(afterStudio(two, "s2")).toBe(atStudio("s1"));
    expect(afterStudio([two[0]!], "s1")).toBe("/app/s/+new");
    expect(afterStudio([...two, studio({ id: "s3" })], "s2")).toBe("/app");
  });

  it("counts without test apps", () => {
    expect(sumOf(apps, "s2")).toEqual({ apps: 1, events: 5 });
  });

  it("reads a long list of apps less often, so that a tab asks no more than 20 apps a minute", () => {
    expect([0, 1, 20].map(listEvery)).toEqual([60_000, 60_000, 60_000]);
    expect([21, 40, 41, 200].map(listEvery)).toEqual([120_000, 120_000, 180_000, 600_000]);
  });

  it("says something in the list only when there is something to say", () => {
    expect(notesOf(studio())).toEqual([]);
    expect(notesOf(studio({ role: "viewer", state: "closing" }))).toEqual(["viewer", "closing"]);
    expect(notesOf(studio({ role: "admin", frozen: true, state: "closing" }))).toEqual(["admin", "stopped"]);
    expect(notesOf(studio({ role: "admin", offer: offer() }))).toEqual(["admin", "an offer for you"]);
    expect(notesOf(studio({ offer: offer({ desk: true }) }))).toEqual(["an offer waits"]);
  });
});

describe("the search over studios", () => {
  const studios = [studio(), studio({ id: "s2", name: "Lagoon", role: "viewer", may: { boards: false, manage: false, clear: false, messages: false, own: false } })];
  const all = [app("a1", "s1", { name: "Sky Hopper" }), app("a2", "s2", { name: "Reef Run" })];
  const find = (text: string, at = studios[0]!) => search(placesOf({ all, studio: at, studios, ops: false }), text, []);

  it("finds every studio, and each app with the name of its studio", () => {
    expect(find("lagoon")[0]).toMatchObject({ label: "Lagoon", kind: "Go to another studio", to: "/app/s/s2", logo: { id: "s2" } });
    expect(find("reef")[0]).toMatchObject({ label: "Reef Run", kind: "Lagoon", to: "/app/a2" });
    const alone = search(placesOf({ all: [all[0]], studio: studios[0], studios: [studios[0]], ops: false }), "sky", []);
    expect(alone[0]).toMatchObject({ kind: "App" });
  });

  it("leads to the pages of the open studio, and adds people only where the person may", () => {
    expect(find("people")[0]).toMatchObject({ to: "/app/s/s1/people" });
    expect(find("people", studios[1])[0]).toMatchObject({ to: "/app/s/s2/people" });
    expect(find("add a person").some(({ to }) => to === "/app/s/s1/people#add")).toBe(true);
    expect(find("add a person", studios[1]).some(({ to }) => to?.includes("#add"))).toBe(false);
    // Somebody without a studio has no pages of one.
    expect(placesOf({ all: [], studios: [], ops: false }).map(({ to }: { to: string }) => to)).toEqual(["/app/s/+new", "/app/account"]);
  });
});

it("asks for a new sign-in in the same way everywhere, and comes back to the page", () => {
  const html = renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: ["/app/s/s1/people"] }, createElement(ui.SignInAgain)));
  expect(html).toContain('href="/signin?again&amp;next=%2Fapp%2Fs%2Fs1%2Fpeople"');
});

describe("a picture for a logo", () => {
  afterEach(() => void vi.unstubAllGlobals());

  /** A browser with a canvas that makes `made`, one file after the other. */
  function browser({ width = 4000, height = 3000, made = [new Blob([webp()], { type: "image/webp" })], opens = true, bitmap = true } = {}) {
    const seen = { made: [] as string[], back: [] as string[], drawn: [] as unknown[][], filled: [] as unknown[][], asked: [] as unknown[][], bitmaps: [] as unknown[][], closed: 0 };
    vi.stubGlobal("URL", class extends URL {
      static createObjectURL = () => (seen.made.push("blob:1"), "blob:1");
      static revokeObjectURL = (address: string) => void seen.back.push(address);
    });
    vi.stubGlobal("Image", class {
      naturalWidth = width;
      naturalHeight = height;
      onload = () => {};
      onerror = () => {};
      set src(_: string) {
        queueMicrotask(() => (opens ? this.onload() : this.onerror()));
      }
    });
    vi.stubGlobal("createImageBitmap", async (...all: unknown[]) => {
      seen.bitmaps.push(all);
      if (!bitmap) throw new Error("no");
      return { width, height, close: () => void seen.closed++ };
    });
    vi.stubGlobal("document", {
      createElement: () => ({
        getContext: () => ({
          fillStyle: "",
          fillRect(...at: unknown[]) {
            seen.filled.push([this.fillStyle, ...at]);
          },
          drawImage: (_: unknown, ...at: unknown[]) => void seen.drawn.push(at),
        }),
        toBlob: (done: (file: Blob | undefined) => void, ...how: unknown[]) => (seen.asked.push(how), done(made.length > 1 ? made.shift() : made[0])),
      }),
    });
    return seen;
  }
  const photo = new Blob(["GPS 52.1"], { type: "image/jpeg" });

  it("is drawn new, turned as its camera says, and its address is given back", async () => {
    const seen = browser();
    const { fill, whole } = await redraw(photo);
    for (const file of [fill, whole!]) expect(checkPicture(new Uint8Array(await file.arrayBuffer()), "logo")).toEqual({ type: "image/webp" });
    expect(seen.bitmaps).toEqual([[photo, { imageOrientation: "from-image" }]]);
    expect(seen.drawn).toHaveLength(2);
    expect(seen.back).toEqual(seen.made);
    expect(seen.closed).toBe(1);
  });

  it("has one version when it is square, and draws what only the image can open", async () => {
    const seen = browser({ width: 512, height: 512, bitmap: false });
    expect(await redraw(photo)).not.toHaveProperty("whole");
    expect(seen.drawn).toEqual([[0, 0, 256, 256]]);
  });

  it("stands whole in the shape that it has when it is a screenshot, between dark bars", async () => {
    for (const [width, height, shape, at] of [[1920, 1200, "wide", [64, 0, 1152, 720]], [900, 1950, "tall", [64.61538461538464, 0, 590.7692307692307, 1280]]] as const) {
      const seen = browser({ width, height, made: [new Blob(["x"], { type: "image/webp" })] });
      expect(await redraw(photo, "screenshot")).toEqual({ shape, fill: expect.any(Blob) });
      expect(seen.drawn).toEqual([at]);
      expect(seen.filled).toEqual([["#000", 0, 0, ...(shape === "wide" ? [1280, 720] : [720, 1280])]]);
    }
  });

  it("stops a huge one before its pixels are read, and one that does not open", async () => {
    for (const [how, code] of [[{ width: 10_000, height: 10_000 }, "picture_too_large"], [{ opens: false }, "not_a_picture"], [{ width: 0 }, "not_a_picture"]] as const) {
      const seen = browser(how);
      await expect(redraw(photo)).rejects.toMatchObject({ code });
      expect(seen.bitmaps).toEqual([]);
      expect(seen.back).toEqual(["blob:1"]);
    }
  });

  it("gets less fine until it is small enough, and says so when it never is", async () => {
    const big = new Blob([new Uint8Array(200 * 1024 + 1)], { type: "image/webp" });
    const seen = browser({ width: 9, height: 9, made: [big, new Blob([webp()], { type: "image/webp" })] });
    expect((await redraw(photo)).fill.size).toBeLessThan(1000);
    expect(seen.asked.map(([, quality]) => quality)).toEqual([0.92, 0.75]);
    const never = browser({ made: [big] });
    await expect(redraw(photo)).rejects.toMatchObject({ code: "picture_too_large" });
    expect(never.closed).toBe(1);
    expect(never.back).toEqual(["blob:1"]);
  });

  it("keeps no note in a PNG, as Safari writes one", async () => {
    const noted = png(256, 256, part("eXIf", [1, 2, 3]), part("tEXt", [65]));
    expect(checkPicture(noted, "logo")).toEqual({ no: "picture_extras" });
    expect(checkPicture(bytes(...onlyPicture(noted)), "logo")).toEqual({ type: "image/png" });
    browser({ made: [new Blob([noted], { type: "image/png" })] });
    expect(checkPicture(new Uint8Array(await (await redraw(photo)).fill.arrayBuffer()), "logo")).toEqual({ type: "image/png" });
  });

  it("fills the square from its middle, or stands in it whole", () => {
    expect(placeOn(512, 256, false)).toEqual([-128, 0, 512, 256]);
    expect(placeOn(512, 256, true)).toEqual([0, 64, 256, 128]);
    expect(placeOn(64, 128, true)).toEqual([64, 0, 128, 256]);
  });

  it("goes out as it is, and all else as JSON", async () => {
    const sent: RequestInit[] = [];
    vi.stubGlobal("fetch", async (_: string, how: RequestInit) => (sent.push(how), Response.json({})));
    await api("/api/x", { method: "POST", body: photo });
    await api("/api/x", { method: "POST", body: { own: 1 } });
    expect(sent.map(({ body }) => body)).toEqual([photo, '{"own":1}']);
    expect(sent.map(({ headers }) => headers)).toEqual([{}, { "Content-Type": "application/json" }]);
  });

  it("can be shown from the browser before it is sent", () => {
    const headers = Object.values(import.meta.glob<string>("../public/_h*", { query: "?raw", import: "default", eager: true }))[0]!;
    expect(headers).toContain("img-src 'self' blob:;");
  });
});

describe("the field for a logo", () => {
  const field = (logo: string | null, open = true) => renderToStaticMarkup(createElement(MemoryRouter, null, createElement(LogoField, { of: { id: "a", name: "Owl", logo }, what: "studio", at: "/x", open, onSaved: async () => {} })));

  it("has a name for each drawing", () => {
    expect(new Set(OWN_NAMES).size).toBe(OWN.length);
  });

  it("offers what can be done now, and nothing to save before a choice", () => {
    expect(field(null)).toContain("Choose a picture");
    expect(field(null)).not.toMatch(/Take it away|Save the logo/);
    expect(field("own:2")).toContain("Take it away");
    expect(field("own:2", false)).toContain("Take it away");
    expect(field("own:2", false)).not.toMatch(/Choose a picture|Use one of ours|We take out/);
  });
});

describe("what goes, and what can be handed over", () => {
  it("says what the end of the account does to each studio", () => {
    const says = (then?: { stays: boolean; apps: number; people: number }) => afterAccount({ then } as Account["studios"][number]);
    expect(says()).toBe("Goes on without you.");
    expect(says({ stays: true, apps: 2, people: 3 })).toContain("Stays 30 days for its admins.");
    expect(says({ stays: false, apps: 1, people: 1 })).toBe("Goes with your account: 1 app.");
    expect(says({ stays: false, apps: 2, people: 2 })).toBe("Goes with your account: 2 apps. 1 other person loses it too.");
  });

  it("lists only what a studio has", () => {
    expect(goesWith({ apps: 0, players: 0, people: 1 })).toEqual([]);
    expect(goesWith({ apps: 2, players: 1200, people: 3 })).toEqual(["2 apps, with boards, keys and scores", "At least 1,200 players", "The access of 2 other people"]);
  });
});
