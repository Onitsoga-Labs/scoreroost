import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mount, settle } from "./hooks";

/* A page that somebody comes back to shows the last answer at once (src/api.ts), pressed without a browser. */

vi.mock("react", async (original) => ({ ...(await original<object>()), ...(await import("./hooks")).hooks }));
const [load] = Object.values(import.meta.glob<Record<string, any>>("../src/api.ts"));

let answer: () => unknown;
const views: { end: () => void }[] = [];
const read = async (path: string) => {
  const { useData } = await load!();
  const view = mount<any>(() => useData(path));
  views.push(view);
  return view;
};
beforeEach(async () => {
  vi.stubGlobal("document", { visibilityState: "visible", addEventListener: () => {}, removeEventListener: () => {}, querySelector: () => null });
  vi.stubGlobal("location", { pathname: "/app", search: "", assign: vi.fn() });
  vi.stubGlobal("fetch", async () => {
    const said = await answer();
    return said instanceof Response ? said : Response.json(said);
  });
  (await load!()).keepAnswers();
});
afterEach(() => {
  for (const view of views.splice(0)) view.end();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the last answers", () => {
  it("are never kept for an address that a form starts from", async () => {
    answer = () => ({ n: 1 });
    for (const path of ["/api/apps/a/setup", "/api/apps/a/items", "/api/apps/a/profile", "/api/apps/a/messages", "/api/apps/a/segments", "/api/apps/a/experiments", "/api/apps/a/player-accounts", "/api/apps/a/public-keys", "/api/ops/settings", "/api/ops/limits", "/api/ops/studios/s", "/api/apps"]) {
      await read(path);
      await settle();
      expect((await read(path)).out.data, path).toBeUndefined();
      await settle();
    }
  });

  it("do not come back at any age when a page stops reading an address for a while", async () => {
    const { useData } = await load!();
    let path: string | null = "/api/setup";
    answer = () => ({ n: 1 });
    const view = mount<any>(() => useData(path));
    views.push(view);
    await settle();
    expect(view.out.data).toEqual({ n: 1 });
    for (path of [null, "/api/setup"]) (view.draw(), expect(view.out.data).toBeUndefined());
    await settle();
    expect(view.out.data).toEqual({ n: 1 });
  });

  it("let a save end that waits for a page which is gone", async () => {
    answer = () => ({ n: 1 });
    const page = await read("/api/x/events");
    await settle();
    answer = () => new Promise(() => {});
    const saved = page.out.reload();
    page.end();
    await saved;
    await page.out.reload(); // Also when they left before the save came back.
  });

  it("show at once on the way back, and the page reads again behind them", async () => {
    answer = () => ({ n: 1 });
    const first = await read("/api/x/events");
    expect(first.out.data).toBeUndefined();
    await settle();
    first.end();
    answer = () => ({ n: 2 });
    const again = await read("/api/x/events");
    expect(again.out.data).toEqual({ n: 1 });
    expect((await read("/api/y/events")).out.data).toBeUndefined();
    await settle();
    expect(again.out.data).toEqual({ n: 2 });
  });

  it("go after 30 seconds, and with every change, also one whose answer was lost", async () => {
    const { api } = await load!();
    answer = () => ({ n: 1 });
    for (const end of [
      () => void vi.setSystemTime(Date.now() + 30_001),
      () => api("/api/z", { method: "POST", body: {} }),
      () => ((answer = () => Promise.reject(new Error("no line"))), api("/api/z", { method: "DELETE" }).catch(() => {})),
    ]) {
      answer = () => ({ n: 1 });

      await read("/api/x/events");
      await settle();
      expect((await read("/api/x/events")).out.data).toEqual({ n: 1 });
      await settle();
      await end();
      expect((await read("/api/x/events")).out.data).toBeUndefined();
      await settle();
    }
  });

  it("are not kept from a read that a change passed on its way", async () => {
    const { api } = await load!();
    let go!: (said: unknown) => void;
    answer = () => new Promise((done) => (go = done));
    await read("/api/slow/stats");
    answer = () => ({});
    await api("/api/z", { method: "POST", body: {} });
    go({ n: "old" });
    await settle();
    expect((await read("/api/slow/stats")).out.data).toBeUndefined();
  });

  it("go away when the new read is refused, so nobody works on with a page that is closed to them", async () => {
    answer = () => ({ n: 1 });
    await read("/api/x/events");
    await settle();
    answer = () => Response.json({ error: "no_app", message: "x" }, { status: 404 });
    const back = await read("/api/x/events");
    await settle();
    expect(back.out).toMatchObject({ data: undefined, problem: { code: "no_app" } });
  });
});
