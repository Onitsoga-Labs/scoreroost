import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";

/* The controls that every page of the app shares. What moves needs a browser. What they say and what they are is checked here. */

const ui = await Object.values(import.meta.glob<Record<string, any>>("../src/ui.tsx"))[0]!();
const html = (name: string, props: object, ...inside: string[]) => renderToStaticMarkup(createElement(ui[name], props, ...inside));

describe("a badge on the wall", () => {
  it("has one arc for each level, and lights only those that the player has", async () => {
    const { Token, OnWall } = await Object.values(import.meta.glob<Record<string, any>>("../src/badge.tsx"))[0]!();
    const token = (level: number, levels: number) => renderToStaticMarkup(createElement(Token, { icon: "crown", level, levels }));
    expect(token(0, 3)).not.toContain("arc lit");
    expect(token(2, 3)).toMatch(/class="token won" aria-hidden="true".*pathLength="3".*class="arc lit"/);
    // Only our own pictures, and never an address from elsewhere.
    expect(renderToStaticMarkup(createElement(Token, { icon: "https://evil.example/a.png" }))).not.toContain("<img");
    expect(renderToStaticMarkup(createElement(OnWall, { icon: "crown", level: 0, levels: 1, title: "Ten <b>", description: "Do ten." }))).toMatch(/<h3 class="long">Ten &lt;b&gt;<\/h3><p class="long">Do ten.<\/p>/);
  });
});

describe("the kit", () => {
  it("keeps the words of a button while it is busy, and says how it ended only when the page knows", () => {
    expect(html("Button", {}, "Save")).toBe('<button type="button" class="button   "><span class="face">Save</span></button>');
    const busy = html("Button", { busy: true }, "Save");
    expect(busy).toContain('aria-busy="true" data-is="busy"');
    expect(busy).toContain('<span class="face">Save</span>');
    expect(busy).not.toContain("Try again");
    expect(html("Button", { busy: false, failed: true }, "Save")).toMatch(/data-is="failed".*Try again/);
    expect(html("Button", { busy: false, failed: false }, "Save")).not.toContain("data-is=");
  });

  it("ties a field to its mistake", () => {
    const field = html("Field", { label: "Name", value: "x", onChange() {}, wrong: "Taken." });
    const id = /aria-describedby="([^"]+)"/.exec(field)![1];
    expect(field).toContain('aria-invalid="true"');
    expect(field).toContain(`id="${id}" data-is="wrong" aria-live="polite"`);
    expect(field).toContain("Taken.");
    expect(html("Field", { label: "Name", value: "x", onChange() {} })).not.toMatch(/aria-invalid|aria-describedby|data-is/);
  });

  it("keeps a list of choices out of the way of Tab, or the focus is lost when the list hides", () => {
    expect(html("Suggest", { label: "Item", value: "", onChange() {}, choices: [{ value: "hat" }] })).toMatch(/<ul role="listbox" tabindex="-1"/i);
  });

  it("says only the day of an event when only its day is known, by the real clock", () => {
    const midnight = (back: number) => new Date(Math.floor(Date.now() / 86_400_000 - back) * 86_400_000).toISOString();
    expect([0, 1, 3].map((back) => ui.lastCame(midnight(back), 5 * 86_400_000))).toEqual(["today", "yesterday", "3 days ago"]);
    expect(html("LastCame", { time: midnight(0) })).toMatch(/^<time dateTime="[\d-]{10}" title="[\d-]{10}, in UTC">today<\/time>$/);
    expect(ui.lastCame(new Date(Date.now() - 2 * 3_600_000 - 1).toISOString())).toBe("2 hours ago");
    expect(html("LastCame", { time: null })).toContain("never");
  });

  it("counts a KB as the published limits do", () => {
    expect([812, 1023, 1024, 1536, 65_536].map(ui.inKb)).toEqual(["812 bytes", "1,023 bytes", "1 KB", "1.5 KB", "64 KB"]);
  });

  it("says a number once, whole", () => {
    expect(html("Figure", { n: 1234 })).toContain('<span class="sr">1,234</span><span aria-hidden="true">');
    expect(html("Figure", { n: 83456, text: "1:23.456" })).toContain('<span class="sr">1:23.456</span>');
  });

  it("draws an egg only for a player on a wire, never in a control", () => {
    const wire = html("Wire", { at: 2 });
    expect(wire).toContain("--at:1");
    expect(wire).toContain('aria-hidden="true"');
    const pick = html("Pick", { label: "Look", value: "a", onChange() {}, options: [{ value: "a", label: "A" }, { value: "b", label: "B" }] });
    expect(pick).toContain('<span class="mark" aria-hidden="true"><span>A</span><span>B</span></span>');
    const controls = [pick, html("Switch", { label: "On", checked: true, onChange() {} }), html("Check", { label: "On", checked: true, onChange() {} }), html("Button", { busy: true, failed: false }, "Go"), html("Meter", { at: 0.5 })];
    for (const control of controls) expect(control).not.toMatch(/class="(wire|eggs)/);
  });

  it("draws one egg for each step that was done, and many steps as a way along a wire", () => {
    expect(html("Steps", { done: 2, of: 5 }).match(/class="did"/g)).toHaveLength(2);
    expect(html("Steps", { done: 5, of: 5 })).toContain("eggs lit");
    const many = html("Steps", { done: 20, of: 100 });
    expect(many).toContain("--at:0.2");
    expect(many).not.toContain("did");
  });
});

describe("the page of every control", () => {
  it("has each control, in its states", async () => {
    const { default: KitPage } = await Object.values(import.meta.glob<Record<string, any>>("../src/kit-page.tsx"))[0]!();
    vi.stubGlobal("document", { activeElement: null }); // A question looks up where the keyboard is.
    const page = renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: ["/kit?ask"] }, createElement(KitPage)));
    vi.unstubAllGlobals();
    const controls: Record<string, RegExp> = {
      "a button": /class="button  /, "the main button": /class="button main /, "a plain button": /class="button plain /, "a button that removes": /class="button danger /,
      "a busy button": /data-is="busy"/, "a failed button": /data-is="failed"/, "a disabled button": /class="button [^>]*disabled=""/,
      "an empty field": /<input[^>]*class="input [^>]*value=""/, "a filled field": /value="Night of the owls"/, "a wrong field": /aria-invalid="true"/, "a disabled field": /<input[^>]*disabled=""[^>]*class="input /,
      "one of a few in a row": /class="seg"/, "one of a few in a list": /class="choice"/, "any of a few": /class="seg many"/, "a box": /class="choice many"/, "a switch": /role="switch"/,
      "a list of what fits": /role="combobox"/, "a question": /<dialog/, "the menu": /aria-label="Open the menu"/, "a table": /<table class="table"/, "a message": />Show a message</,
      "an empty part": /class="empty"/, "a part that loads": /class="loading"/, "a part in trouble": /class="note bad"/, "bars and lines": /class="chart"[\s\S]*class="chart"/,
      "a state": /class="state good"/, "an id": /class="id"/, "a code": /class="code"/, "a tag": /class="tag"/, "a wire": /class="wire /, "steps": /class="eggs/, "a meter": /class="meter"/,
      "a logo": /class="logo"/, "a figure": /class="figure"/, "the Stage": /class="stage /, "a new key": /class="fresh /,
    };
    expect(Object.keys(controls).filter((name) => !controls[name]!.test(page))).toEqual([]);
  });
});

describe("the style of the app", () => {
  const sheets = import.meta.glob<string>("../src/**/*.css", { query: "?raw", import: "default", eager: true });
  /** What a sheet says outside its notes, its typefaces and the block of tokens. */
  const rules = (css: string) => css.replace(/\/\*[\s\S]*?\*\/|@font-face\s*\{[^}]*\}|:root\s*\{(?:[^{}]|\{[^{}]*\})*\}/g, "");
  const COLOR = /#[\da-f]{3,8}\b|(?<![\w-])(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(|(?<![\w-])(?:white|black|red|green|blue|gr[ae]y|yellow|orange|purple|pink|brown)(?![\w-])/i;
  const literal = (name: string, value: string) =>
    COLOR.test(value) ||
    (name.endsWith("radius") && /[1-9]/.test(value.replace(/calc\(var\(--r-\d\) - \d+px\)|var\([^)]*\)|(?<![\d.])50%/g, ""))) ||
    /\bround\s+[1-9]/.test(value) ||
    (name === "font-family" && !/^(var\(--(sans|mono)\)|inherit)$/.test(value)) ||
    (name === "font" && value !== "inherit" && !/var\(--(sans|mono)\)/.test(value));

  it("takes every color, corner and typeface from a token", () => {
    expect(Object.keys(sheets).length).toBeGreaterThan(9);
    const found = Object.entries(sheets).flatMap(([file, css]) =>
      [...rules(css).matchAll(/(?<![\w-])([a-z-]+)\s*:\s*([^;{}]+?)\s*(?=[;}])/g)].filter(([, name, value]) => literal(name!, value!)).map(([line]) => `${file}  ${line}`),
    );
    expect(found).toEqual([]);
  });
});
