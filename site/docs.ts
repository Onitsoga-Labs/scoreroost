import { type Entry, find, wordsOf } from "./find";
import { SAYS, answerOf, classOf, inWords, runOf } from "./streak";

/*
 * The one script of the docs: copy, the choice of a language, the part that is read, the streak to try, and search.
 * Every page is complete without it. It works on what the page has, and on one list that it loads when the search opens.
 */

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const all = <T extends HTMLElement>(what: string, from: ParentNode = document) => [...from.querySelectorAll<T>(what)];
const make = <K extends keyof HTMLElementTagNameMap>(tag: K, more: Partial<HTMLElementTagNameMap[K]> = {}, ...inside: (string | Node)[]) => {
  const one = Object.assign(document.createElement(tag), more);
  one.append(...inside);
  return one;
};
const page = document.documentElement;
const live = $("docs-live");
/** For a screen reader. The same words twice in a row are said twice. */
const say = (words: string) => {
  live.textContent = "";
  setTimeout(() => (live.textContent = words), 50);
};

/* ---- Copy ---- */

const DRAWN = '<svg class="icon" viewBox="0 0 256 256" fill="currentColor" aria-hidden="true"><path class="sheet" d="M216,32H88a8,8,0,0,0-8,8V80H40a8,8,0,0,0-8,8V216a8,8,0,0,0,8,8H168a8,8,0,0,0,8-8V176h40a8,8,0,0,0,8-8V40A8,8,0,0,0,216,32ZM160,208H48V96H160Zm48-48H176V88a8,8,0,0,0-8-8H96V48H208Z"/><path class="tick" pathLength="1" d="M40 144l56 56L224 72"/></svg>';
/** Shows on the button how it went. Its width stays, so that nothing beside it moves. */
async function copy(button: HTMLButtonElement, work: () => Promise<void>, instead: () => string) {
  const word = button.querySelector("span")!;
  const was = (button.dataset.word ??= word.textContent!);
  let said = "Copied";
  try {
    await work();
    button.classList.add("done");
  } catch {
    said = instead();
  }
  word.textContent = said;
  say(said);
  clearTimeout(Number(button.dataset.timer));
  button.dataset.timer = `${setTimeout(() => {
    button.classList.remove("done");
    word.textContent = was;
  }, 2000)}`;
}
/** With the picture, and with the widest word that it will show under it. */
function dress(button: HTMLButtonElement) {
  const word = make("span", {}, button.textContent!);
  button.innerHTML = DRAWN;
  button.append(word);
}

for (const figure of all("figure.code")) {
  const code = figure.querySelector("pre")!;
  const button = make("button", { type: "button", className: "copy" }, "Copy");
  button.setAttribute("aria-label", `Copy: ${figure.querySelector("figcaption")!.textContent}`);
  dress(button);
  figure.querySelector("figcaption")!.append(button);
  button.addEventListener("click", () =>
    copy(button, () => navigator.clipboard.writeText(code.textContent!), () => {
      getSelection()!.selectAllChildren(code); // The browser said no. Then the person only has to press the keys.
      return "Selected";
    }),
  );
}
for (const button of all<HTMLButtonElement>("[data-copy]")) {
  dress(button);
  const text = async () => {
    const answer = await fetch(button.dataset.copy!);
    if (!answer.ok) throw new Error();
    return new Blob([await answer.text()], { type: "text/plain" });
  };
  // Safari only lets a page copy inside the click, so it gets the promise.
  button.addEventListener("click", () => copy(button, () => navigator.clipboard.write([new ClipboardItem({ "text/plain": text() })]), () => "Did not load. Try again"));
}

/* ---- One language for the whole page ---- */

const LANGUAGES = [["js", "JavaScript"], ["sh", "curl"]] as const;
for (const figure of all(".either > figure")) {
  const choice = make("span", { className: "langs" });
  choice.setAttribute("role", "group");
  choice.setAttribute("aria-label", "Language of the samples");
  for (const [language, name] of LANGUAGES) {
    const button = make("button", { type: "button" }, name);
    button.setAttribute("aria-pressed", String(figure.classList.contains(language)));
    button.addEventListener("click", () => {
      const top = figure.getBoundingClientRect().top;
      page.dataset.lang = language;
      const now = figure.parentElement!.querySelector<HTMLElement>(`.${language}`)!;
      // The two samples have different heights. The one that the reader looks at stays where it is.
      scrollBy({ top: now.getBoundingClientRect().top - top, behavior: "instant" });
      all<HTMLButtonElement>(".langs button", now).find((one) => one.textContent === name)!.focus({ preventScroll: true });
    });
    choice.append(button);
  }
  figure.querySelector(".copy")!.before(choice);
}

/* ---- The part that is read ---- */

const rail = $("docs-rail");
const links = all<HTMLAnchorElement>(".parts a");
const heads = links.map((link) => $(decodeURIComponent(link.hash.slice(1))));
const bar = make("span", { className: "read" });
bar.setAttribute("aria-hidden", "true");
let part = -2;
let waiting = false;
function where() {
  waiting = false;
  const end = page.scrollHeight - innerHeight;
  const now = end > 0 && scrollY >= end - 2 ? heads.length - 1 : heads.findLastIndex((head) => head.getBoundingClientRect().top < innerHeight * 0.3);
  if (now === part) return;
  links.forEach((link, i) => (i === now ? link.setAttribute("aria-current", "location") : link.removeAttribute("aria-current")));
  $("docs-here").textContent = links[now]?.textContent ?? "";
  place(now);
}
/** The bar stretches: the edge that goes first is quick, and the other follows. */
function place(now = part) {
  const item = links[now]?.parentElement;
  const list = links[0]!.closest("ol")!;
  bar.classList.toggle("up", now < part);
  part = now;
  bar.style.top = `${item?.offsetTop ?? 0}px`;
  bar.style.bottom = `${item ? list.clientHeight - item.offsetTop - item.offsetHeight : list.clientHeight}px`;
  if (!item || !rail.clientHeight) return;
  const [box, frame] = [item.getBoundingClientRect(), rail.getBoundingClientRect()];
  if (box.top < frame.top + 60 || box.bottom > frame.bottom - 60) rail.scrollTop += box.top - frame.top - frame.height * 0.4;
}
if (links.length) {
  links[0]!.closest("ol")!.append(make("li", { ariaHidden: "true", className: "track" }, bar));
  const look = () => {
    if (!waiting) requestAnimationFrame(where);
    waiting = true;
  };
  addEventListener("scroll", look, { passive: true });
  addEventListener("resize", () => {
    look();
    place();
  });
  where();
} else all("[aria-current=page]", rail)[0]?.scrollIntoView({ block: "nearest" });
rail.addEventListener("toggle", () => links.length && place());
rail.addEventListener("click", (event) => (event.target as Element).closest("a") && rail.matches(":popover-open") && rail.hidePopover());

/* ---- A field and its place in the code beside it light up together ---- */

const article = document.querySelector("article")!;
const nameOf = (field: Element) => field.querySelector("dt code")!.textContent!.split(".").at(-1)!;
function light(event: Event) {
  for (const one of all(".lit", article)) one.classList.remove("lit");
  const target = event.type === "pointerleave" ? null : (event.target as Element);
  const from = target?.closest(".fields > div, .code .k");
  const near = from?.closest(".call, .part");
  if (!near) return;
  const name = from!.matches(".k") ? from!.textContent!.slice(1, -1) : nameOf(from!);
  const both = [...all(".code .k", near).filter((key) => key.textContent === `"${name}"`), ...all(".fields > div", near).filter((field) => nameOf(field) === name)];
  if (both.some((one) => one.matches(".k")) && both.some((one) => !one.matches(".k"))) for (const one of both) one.classList.add("lit");
}
for (const kind of ["pointerover", "pointerleave", "focusin"]) article.addEventListener(kind, light);

/* ---- The streak to try ---- */

const run = document.querySelector<HTMLElement>(".try");
if (run) {
  const days = all("label", run);
  const boxes = all<HTMLInputElement>("input", run);
  const code = run.querySelector("code:not(p code)")!;
  const count = () => {
    const now = runOf(boxes.map((box) => box.checked));
    days.forEach((day, i) => {
      day.className = classOf(now.days, i);
      if (now.days[i]!.run) day.querySelector("b")!.textContent = `${now.days[i]!.run}`;
      day.querySelector(".what")!.textContent = SAYS[now.days[i]!.is];
    });
    run.querySelector(".tell")!.textContent = inWords(now);
    // Only the lines that changed are new, and each of them lights up once.
    const was = [...code.childNodes].map((line) => line.textContent);
    code.replaceChildren(...answerOf(now).split("\n").map((line, i, lines) => make("span", { className: was.length === lines.length && was[i] !== line + (i < lines.length - 1 ? "\n" : "") ? "new" : "" }, line + (i < lines.length - 1 ? "\n" : ""))));
  };
  run.querySelector("fieldset")!.disabled = false;
  for (const box of boxes) box.checked = box.defaultChecked; // A browser keeps the boxes when the page loads again.
  count();
  run.addEventListener("change", count);
  run.querySelector(".told .button")!.addEventListener("click", () => {
    for (const box of boxes) box.checked = box.defaultChecked;
    count();
  });
}

/* ---- Search ---- */

const dialog = $<HTMLDialogElement>("docs-search");
const ask = $<HTMLInputElement>("docs-ask");
const hits = $("docs-hits");
const none = $("docs-none");
let list: Entry[] | null = null;
let chosen = 0;
/** What stands there before anybody types. */
const FIRST = ["/docs", "/docs/results", "/docs/reading", "/docs/streaks", "/docs/errors"];

async function open() {
  if (rail.matches(":popover-open")) rail.hidePopover();
  if (!dialog.open) dialog.showModal();
  ask.select();
  if (!list) await load();
  if (list) rank();
}
async function load() {
  none.hidden = true;
  hits.setAttribute("aria-busy", "true");
  hits.replaceChildren(...FIRST.map(() => make("div", { className: "hit wait" })));
  try {
    const answer = await fetch("/docs/search.json");
    if (!answer.ok) throw new Error();
    list = await answer.json();
  } catch {
    nothing("The search did not load. You may be offline.", true);
  }
  hits.removeAttribute("aria-busy");
}
function nothing(words: string, again: boolean) {
  hits.replaceChildren();
  none.hidden = false;
  none.querySelector("p")!.textContent = words;
  none.querySelector("button")!.hidden = !again;
  ask.setAttribute("aria-expanded", "false");
  ask.removeAttribute("aria-activedescendant");
  say(words);
}
/** The text with the words marked. It goes in as text, never as HTML. */
function marked(text: string, words: string[]) {
  if (!words.length) return [text];
  return text.split(new RegExp(`(${words.join("|")})`, "gi")).map((piece, i) => (i % 2 ? make("mark", {}, piece) : piece));
}
/** The part of a text around the first of the words. */
function around(text: string, words: string[]) {
  const at = Math.min(...words.map((word) => text.toLowerCase().indexOf(word)).filter((at) => at >= 0));
  const from = at < 60 || at === Infinity ? 0 : text.indexOf(" ", at - 40) + 1;
  return (from ? "… " : "") + text.slice(from, from + 160);
}
/** The sign of the page that a hit is on, as the list of pages has it. */
const signOf = (to: string) => [...document.querySelectorAll(`#docs-rail nav a[href="${to.split("#")[0]}"] > .icon`)].map((icon) => icon.cloneNode(true));
function rank() {
  const words = wordsOf(ask.value);
  const found = words.length ? find(list!, words) : list!.filter(([kind, , , to]) => kind === "Page" && FIRST.includes(to));
  if (!found.length) return nothing("Nothing in the docs has all of these words. Try fewer, or paste the code of an error.", false);
  none.hidden = true;
  hits.replaceChildren(
    ...found.map(([kind, page, title, to, text], i) => {
      const where = kind === "Page" ? "" : kind === "Part" ? `in ${page}` : kind === "Error" ? "Error" : page;
      const row = make("a", { id: `docs-hit-${i}`, className: `hit ${kind}`, href: to, tabIndex: -1 }, make("b", {}, ...signOf(to), ...marked(title, words)), make("span", {}, where), make("p", {}, ...marked(around(text, words), words)));
      row.setAttribute("role", "option");
      return row;
    }),
  );
  hits.scrollTop = 0;
  ask.setAttribute("aria-expanded", "true");
  if (words.length) say(`${found.length} found`);
  choose(0);
}
function choose(n: number, follow = true) {
  const rows = all("a", hits);
  if (!rows.length) return;
  chosen = (n + rows.length) % rows.length;
  rows.forEach((row, i) => row.setAttribute("aria-selected", String(i === chosen)));
  ask.setAttribute("aria-activedescendant", rows[chosen]!.id);
  if (follow) rows[chosen]!.scrollIntoView({ block: "nearest" });
}

for (const button of all("[data-search]")) button.addEventListener("click", open);
none.querySelector("button")!.addEventListener("click", open);
ask.addEventListener("input", () => list && rank());
ask.addEventListener("keydown", (event) => {
  if (event.isComposing) return;
  if (event.key === "ArrowDown") choose(chosen + 1);
  else if (event.key === "ArrowUp") choose(chosen - 1);
  else if (event.key === "Enter") all("a", hits)[chosen]?.click();
  else return;
  event.preventDefault();
});
hits.addEventListener("pointermove", (event) => {
  const n = all("a", hits).indexOf((event.target as Element).closest("a")!);
  if (n >= 0 && n !== chosen) choose(n, false);
});
// A press beside the box closes it, and so does a hit on this same page.
dialog.addEventListener("click", (event) => (event.target === dialog || (event.target as Element).closest(".hit")) && dialog.close());
addEventListener("keydown", (event) => {
  const typing = (event.target as Element).closest?.("input:not([type=checkbox]), textarea");
  const key = event.key.toLowerCase();
  if ((key === "k" && (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey) || (key === "/" && !typing && !event.ctrlKey && !event.metaKey && !event.altKey)) {
    event.preventDefault();
    open();
  }
});
