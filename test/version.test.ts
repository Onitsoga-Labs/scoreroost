import { expect, it } from "vitest";
import { OFFSET, shown, versionOf } from "../scripts/version";

it("counts the commits, and each way to sort gives the same order", () => {
  expect([237, 999, 1000, 1005, 11_345].map((commits) => shown(versionOf(commits)))).toEqual(["v1.237", "v1.999", "v2.000", "v2.005", "v12.345"]);
  expect(versionOf(1005)).toBe("2.5.0"); // package.json takes no zero in front.
  expect(shown("dev")).toBe("dev");
});

it("jumps to the next first number as the comment in the file says", () => {
  const commits = 300;
  const raised = 2000 - (commits + 1);
  expect(shown(versionOf(commits + 1 - OFFSET + raised))).toBe("v2.000");
  expect(raised).toBeGreaterThan(OFFSET);
});
