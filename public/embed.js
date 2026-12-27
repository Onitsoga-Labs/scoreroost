// Asks for the board, or for a player's progress, again every 30 seconds while it is seen, and stops after an hour in which nothing changed.
// A player token stands after # in the address of this page. It goes into the Authorization header and nowhere else.
const EVERY = 30_000;
const QUIET = 60 * 60_000;
const board = document.getElementById("board");
const note = document.getElementById("note");
const { what, own } = board.dataset; // "scores" and "place" on a board.
const still = matchMedia("(prefers-reduced-motion: reduce)");
/** What the foot says. With `old`, the eggs step back: what is here is not new. */
const say = (text, old = false) => {
  note.textContent = text;
  document.body.classList.toggle("stale", old);
  grow();
};
const offline = () => say(`Offline. These are the last ${what} we got.`, true);

/* The page around the frame can give it the height that it needs. It hears a bare number, and only a website of the key hears it. */
const around = location.ancestorOrigins?.[0]; // An old browser does not say, and a page can hide it. Then each website of the key is tried, and the browser gives it to the right one.
const hears = (document.body.dataset.hears ?? "").split(" ").filter((origin) => origin && (!around || around === "null" || around === origin));
let told;
function grow() {
  if (parent === window || !hears.length) return;
  // Without its least height, which is the frame's own. So a frame can also get lower.
  document.body.classList.toggle("measured", true);
  const height = Math.ceil(document.body.getBoundingClientRect().height);
  document.body.classList.toggle("measured", false);
  if (!height || height === told) return;
  told = height;
  for (const origin of hears) parent.postMessage(height, origin);
}

const pass = () => /^#(sr_pt_[\w-]+)$/.exec(location.hash)?.[1];

let token = pass();
let ended = false;
let drawn = board.innerHTML;
let asked = token ? 0 : Date.now(); // With a token, the page that arrived does not show the player's own place yet.
let changed = Date.now();
let inView = true;

async function ask() {
  asked = Date.now();
  const sent = token;
  let status, next;
  try {
    const answer = await fetch(location.pathname + location.search, sent ? { headers: { Authorization: `Bearer ${sent}` } } : {});
    status = answer.status;
    next = new DOMParser().parseFromString(await answer.text(), "text/html").getElementById("board");
  } catch {
    return sent === token ? offline() : undefined;
  }
  // A newer pass came in meanwhile, and has its own request.
  if (sent !== token) return;
  // A pass that has ended: the board stays, without the player's own place.
  if (status === 401 && token) {
    token = undefined;
    ended = true;
    return ask();
  }
  // Busy or broken for a moment: what is here stays. Any other refusal takes the board away, such as a board that is private now.
  if (!next || status === 429 || status >= 500) {
    return say(`No new ${what} right now.`, true);
  }
  say(ended ? `Reload the page to see your own ${own}.` : "");
  if (next.innerHTML !== drawn) draw(next);
}

const FIGURES = ".place, .score, .value";
const number = (text) => Number(text.replace(/\D/g, ""));

/** Each line of the page by who or what it is for, with where it stands and what it shows. */
const lines = () =>
  new Map(
    [...board.querySelectorAll("[data-who], [data-key]")].map((line) => [
      line.dataset.who ?? line.dataset.key,
      {
        line,
        top: line.getBoundingClientRect().top - board.getBoundingClientRect().top,
        figures: [...line.querySelectorAll(FIGURES)].map((figure) => figure.textContent),
        at: [...line.querySelectorAll("ellipse")].map((egg) => egg.getAttribute("cx")),
        width: line.querySelector("rect + rect")?.getAttribute("width"),
      },
    ]),
  );

/** From the old place to the new one, along the wire: the style sheet moves it. */
function slide(it, name, from) {
  const to = it.getAttribute(name);
  if (!from || from === to) return;
  it.setAttribute(name, from);
  it.getBoundingClientRect();
  it.setAttribute(name, to);
}

const come = (it, frames) => it.animate(frames, { duration: 320, easing: "cubic-bezier(0.16, 1, 0.3, 1)", fill: "backwards" });

/** A badge whose picture is gone shows the drawing behind it, and a board stands without its picture. Those of a board can fail before this file runs. */
for (const one of board.querySelectorAll("img")) one.hidden = one.complete && !one.naturalWidth;
board.addEventListener("error", ({ target }) => target.matches("img") && ((target.hidden = true), grow()), true);

/** The new lines are there at once. The movement shows what changed: lines go to their places, eggs slide, new figures rise. */
function draw(next) {
  const before = lines();
  drawn = next.innerHTML;
  changed = Date.now();
  board.replaceChildren(...next.childNodes);
  offer();
  grow();
  if (still.matches) return;
  const first = [...before.values()].flatMap(({ line, figures }) => (figures[0] === "1" ? [line.dataset.who] : []));
  for (const [key, { line, top, figures, at }] of lines()) {
    const was = before.get(key);
    // Somebody new comes in quietly.
    if (!was) {
      come(line, { opacity: [0, 1] });
      continue;
    }
    // A line that goes down stays faint while it passes the ones that go up.
    if (was.top !== top) come(line, { translate: [`0 ${was.top - top}px`, "0 0"], opacity: [was.top > top ? 1 : 0.15, 1] });
    line.querySelectorAll(FIGURES).forEach((figure, i) => {
      if (figures[i] !== was.figures[i]) come(figure, { opacity: [0, 1], translate: ["0 0.5em", "0 0"] });
    });
    line.querySelectorAll("ellipse").forEach((egg, i) => (i < was.at.length ? slide(egg, "cx", was.at[i]) : come(egg, { opacity: [0, 1], translate: ["0 -0.75rem", "0 0"] })));
    const fill = line.querySelector("rect + rect");
    if (fill) slide(fill, "width", was.width);
    // A new first place. It gets one short moment.
    if (first.length && figures[0] === "1" && !first.includes(key)) line.classList.add("shine", "won");
    // The player's own place got better, or their own progress went on.
    else if (line.matches(".me") ? number(figures[0]) < number(was.figures[0]) : Number(line.dataset.level) > Number(was.line.dataset.level)) line.classList.add("shine", "won");
    else if (line.dataset.key && number(figures[0]) > number(was.figures[0])) line.classList.add("shine");
  }
}

/* ---- Report a name, to the game's developer. The button is there only while a line has a name that the developer sent. ---- */

const report = document.getElementById("report"); // None on a player's own progress, and in our directory.
const dialog = document.getElementById("names");

const named = () =>
  [...board.querySelectorAll("[data-who]")].flatMap((line) => {
    const name = line.querySelector("bdi");
    return name ? [{ handle: line.dataset.who, name: name.textContent, tag: line.querySelector(".tag")?.textContent ?? "" }] : [];
  });

function offer() {
  if (report) report.hidden = !named().length;
}

if (report) {
  const [question, list, said, close] = [".ask", "ul", "[role=status]", ".close"].map((part) => dialog.querySelector(part));
  let sending = false;

  async function tell({ handle, name }) {
    if (sending) return;
    sending = true;
    const sent = await fetch(location.pathname.replace(/[^/]*$/, "+report"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ handle, name }) }).then(
      (answer) => answer.ok,
      () => false,
    );
    sending = false;
    said.textContent = sent ? "Thank you. The game's developer will look at it." : "The report did not go out. Try again.";
    if (!sent) return;
    question.hidden = list.hidden = true;
    close.textContent = "Close";
    close.focus();
  }

  report.addEventListener("click", () => {
    list.replaceChildren(
      ...named().map((one) => {
        const [item, button, name, tag] = ["li", "button", "bdi", "span"].map((kind) => document.createElement(kind));
        button.type = "button";
        name.textContent = one.name;
        tag.className = "tag";
        tag.textContent = one.tag;
        button.append(name, tag);
        button.addEventListener("click", () => tell(one));
        item.append(button);
        return item;
      }),
    );
    question.hidden = list.hidden = false;
    said.textContent = "";
    close.textContent = "Cancel";
    dialog.showModal();
  });
  close.addEventListener("click", () => dialog.close());
  // Back to where the person was. The button can be gone, when no name is left.
  dialog.addEventListener("close", () => (report.hidden ? document.querySelector("footer a") : report)?.focus());
}
offer();

function tick() {
  if (!inView || document.visibilityState !== "visible") return;
  if (own === "progress" && !token) return; // Without a pass there is nothing new to ask for.
  if (Date.now() - changed >= QUIET) say(`Not updating any more. Reload for new ${what}.`, true);
  else if (Date.now() - asked >= EVERY) ask();
}

/** Somebody came back to look, so the hour starts again. */
function back() {
  changed = Date.now();
  tick();
}

setInterval(tick, 5000);
document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && back());
// Inside a frame this also tells when the board is scrolled out of the page around it.
new IntersectionObserver(([entry]) => {
  const returned = entry.isIntersecting && !inView;
  inView = entry.isIntersecting;
  if (returned) back();
  else tick();
}).observe(document.body);
new ResizeObserver(grow).observe(document.body);
document.fonts.ready.then(grow);
addEventListener("online", ask);
addEventListener("offline", offline);
// The page around the frame can hand in a new pass without loading it anew.
addEventListener("hashchange", () => {
  token = pass();
  ended = false;
  ask();
});
