import { describe, expect, it } from "vitest";
import { cleanCrash, maskText, sameness, titleOf } from "../worker/crash-text";
import { CRASHES } from "../worker/numbers";
import { type GameCrash, gameCrash } from "../worker/schemas";

/* What is taken out of a crash before it is stored, and what makes two reports the same crash. All names and ids are made up. */

const mask = (text: string) => maskText(text, 4000);
const ID = "0f8fad5b-d9cd-469f-a165-70867728950e";
const crash = (more: Partial<GameCrash>): GameCrash => ({ kind: "error", version: "1.0.0", platform: "web", ...more });

describe("the masks", () => {
  it.each([
    ["to ann.lee@example.test now", "to <email> now"],
    ["ann.lee%40example.test", "<email>"],
    ["ａｎｎ@example.test", "<email>"],
    ["an\u200bn@example.test", "<email>"],
    ["from 192.0.2.17:443", "from <ip>:443"],
    ["from １９２.０.２.１７", "from <ip>"],
    ["from 2001:db8::7f0a", "from <ip>"],
    ["player 5551234567", "player <number>"],
    [`user ${ID} left`, "user <id> left"],
    ["00:1a:2b:3c:4d:5e", "<id>"],
    ["Bearer aB3dE6gH9jK2mN5pQ8sT1vW4", "Bearer <token>"],
    ["eyJhbGciOi.eyJzdWIiOi.c2lnbmF0dXJl", "<token>"],
    ["/home/annlee/game/save.dat", "/home/<user>/game/save.dat"],
    ["/Users/Ann Lee/Library/x", "/Users/<user>/Library/x"],
    ["C:\\Users\\annlee\\game", "C:\\Users\\<user>\\game"],
    ["https://ann:pw@game.example/a.js?token=abc:41:7", "https://game.example/a.js:41:7"],
  ])("take out %s", (text, masked) => expect(mask(text)).toBe(masked));

  it.each(["at crash.then (Enemy.cs:41)", `move${"@"}app.js:41`, "0x7fff12ab", "at UnityEngine.Rendering.RenderPipelineManager2D.Render", "std::vector::at", "12:30:45 level 12", "Assets/Scripts/Enemy.cs:41"])("leave %s", (text) => expect(mask(text)).toBe(text));

  it("cut what is too long, and never half a letter", () => {
    const cut = maskText(`${"a ".repeat(149)}a\u{1F600}`, 300);
    expect([cut.length, cut.isWellFormed()]).toEqual([300, true]);
    const kept = cleanCrash(crash({ message: "m ".repeat(900), stack: Array.from({ length: 90 }, (_, i) => `at f${i} ()`).join("\n"), engine: "Godot 4.3 (stable)" }));
    expect(kept.message!.length).toBeLessThanOrEqual(CRASHES.message);
    expect(kept.stack!.split("\n")).toHaveLength(CRASHES.lines);
    expect(kept.engine).toBe("Godot 4.3 stable");
  });

  it("take a hostile text in a few milliseconds", () => {
    const parts = ["a", "a.", "a@", "1", "1.", ":", "/", "eyJ", "-", "\ufdfa", "<", " ", "a-", "http://", "/home/", "-----BEGIN ", "0:", "%40", "\\"];
    for (const part of parts) for (const end of ["", "!", "@"]) {
      const text = part.repeat(Math.ceil(CRASHES.bytes / part.length)).slice(0, CRASHES.bytes - 1) + end;
      const runs = [0, 1, 2].map(() => {
        const start = performance.now();
        sameness(cleanCrash(crash({ name: text, message: text, stack: text })));
        return performance.now() - start;
      });
      expect(Math.min(...runs), part).toBeLessThan(100);
    }
  });
});

describe("the same crash", () => {
  const same = (one: Partial<GameCrash>, other: Partial<GameCrash>) => sameness(cleanCrash(crash(one))) === sameness(cleanCrash(crash(other)));
  const stack = (top: string, line = 41, at = "0x1f") => `NullReferenceException: gone\n  at ${top} () [${at}] in Enemy.cs:${line}\n  at Game.Tick () in Game.cs:${line + 1}`;
  it("is one with other lines and addresses, and not one with another function on top", () => {
    const one = { name: "NullReferenceException", message: "gone", stack: stack("Enemy.Move") };
    expect(same(one, { ...one, stack: stack("Enemy.Move", 99, "0xabc"), version: "2.0.0", platform: "ios" })).toBe(true);
    expect(same(one, { ...one, message: "other" })).toBe(true);
    expect(same(one, { ...one, stack: stack("Enemy.Jump") })).toBe(false);
    expect(same(one, { ...one, kind: "crash" })).toBe(false);
  });
  it("goes by its message when the stack says nothing", () => {
    expect(same({ name: "Error", message: "No level 4" }, { name: "Error", message: "No level 12" })).toBe(true);
    expect(same({ name: "Error", message: "No level 4" }, { name: "Error", message: "No sound" })).toBe(false);
  });
  it("has a title without the message", () => {
    const told = (more: Partial<GameCrash>) => titleOf(cleanCrash(crash(more)));
    const message = "Cannot load profile of Anna Meyer";
    expect(told({ name: "Error", message, stack: `Error: ${message}\n    at load (app.js:4:1)` })).toBe("Error: at load (app.js:4:1)");
    expect(told({ name: "Error", stack: `Error: ${message}\n    at load (app.js:4:1)` })).toBe("Error: at load (app.js:4:1)");
    expect(told({ name: `Error ${message}`, message })).toBe("Error");
    expect(told({ message })).toBe(null);
    // JavaScript repeats the whole message, also its other lines.
    for (const line of ["at Anna Meyer, Long Street 5", "anna.meyer/slot:12"]) {
      const long = `Cannot load the profile\n${line}`;
      expect(told({ name: "Error", message: long, stack: `Error: ${long}\n    at load (app.js:4:1)` })).toBe("Error: at load (app.js:4:1)");
      // Past what we keep of a message, and past what the game sent of it.
      const longer = `${"word ".repeat(100)}\n${line}`;
      expect(told({ name: "Error", message: longer, stack: `Error: ${longer}\n    at load (app.js:4:1)` })).toBe("Error: at load (app.js:4:1)");
      for (const cut of [450, longer.length - 6]) expect(told({ name: "Error", message: longer.slice(0, cut), stack: `Error: ${longer}\n    at load (app.js:4:1)` })).toBe("Error");
    }
  });
});

it("takes no field for a player, no fourth number and no empty report", () => {
  expect(gameCrash.safeParse(crash({ name: "Error" })).success).toBe(true);
  for (const wrong of [{ name: "Error", player: "ann" }, { name: " " }, {}, { name: "Error", version: "1.2.3.4" }, { name: "Error", platform: "fridge" as never }]) expect(gameCrash.safeParse(crash(wrong)).success, JSON.stringify(wrong)).toBe(false);
});
