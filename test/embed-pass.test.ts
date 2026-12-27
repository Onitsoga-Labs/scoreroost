import { afterAll, expect, it, vi } from "vitest";

/* public/embed.js runs here in a page of stubs: a new player pass can arrive while a request with the old one is still on its way. */

const sent: (string | undefined)[] = [];
const answers: ((status: number, board: string) => void)[] = [];
const heard: Record<string, () => void> = {};
const foot = { textContent: "" };
const board = { innerHTML: "nobody", dataset: { what: "scores", own: "place" }, addEventListener() {}, querySelectorAll: () => [], getBoundingClientRect: () => ({ top: 0 }), replaceChildren: (text: string) => void (board.innerHTML = text) };
const stubs = {
  document: { getElementById: (id: string) => (id === "board" ? board : id === "note" ? foot : null), body: { dataset: {}, classList: { toggle() {} } }, fonts: { ready: Promise.resolve() }, addEventListener() {}, visibilityState: "visible" },
  matchMedia: () => ({ matches: true }),
  location: { hash: "#sr_pt_old", pathname: "/embed/key/daily", search: "" },
  parent: {},
  window: {},
  // The answer is the words of the board, as a page that the script reads them from.
  DOMParser: class {
    parseFromString = (words: string) => ({ getElementById: () => ({ innerHTML: words, childNodes: [words] }) });
  },
  IntersectionObserver: class {
    observe() {}
  },
  ResizeObserver: class {
    observe() {}
  },
  setInterval: () => 0,
  addEventListener: (name: string, run: () => void) => void (heard[name] = run),
  fetch: (_: string, { headers }: { headers?: { Authorization: string } } = {}) => {
    sent.push(headers?.Authorization);
    return new Promise((done) => answers.push((status, words) => done({ status, text: async () => words })));
  },
};
afterAll(() => void vi.unstubAllGlobals());

it("keeps a new pass when the request with the old one is refused afterwards", async () => {
  for (const [name, stub] of Object.entries(stubs)) vi.stubGlobal(name, stub);
  // @ts-expect-error A script of a page, with no types and nothing to export.
  await import("../public/embed.js");
  heard.online!(); // Asks with the old pass.
  stubs.location.hash = "#sr_pt_new";
  heard.hashchange!(); // A new one is handed in, and asks too.
  expect(sent).toEqual(["Bearer sr_pt_old", "Bearer sr_pt_new"]);
  answers[1]!(200, "mine");
  await vi.waitFor(() => expect(board.innerHTML).toBe("mine"));
  answers[0]!(401, "nobody");
  await new Promise((done) => setTimeout(done, 20));
  expect([board.innerHTML, foot.textContent, sent.length]).toEqual(["mine", "", 2]);
  heard.online!();
  expect(sent[2]).toBe("Bearer sr_pt_new");
});
