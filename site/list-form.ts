import { SAID, type Said, WORKING, joinList, wrongIn } from "../src/join-list";
import { checkIn } from "./check";
import { KINDS } from "./list-words";

/* The form of /list. The button is off until this runs, so that a browser without scripts never puts an address into the address of a page. */

/** What this page says in other words than the desk of a copy. */
const HERE: Partial<Record<Said, string>> = {
  closed: "The list is closed right now. You can look again later.",
  failed: "That didn't work. Try again in a few minutes.",
};

const form = document.querySelector<HTMLFormElement>("#join");
const button = form?.querySelector("button");
const line = document.getElementById("said")!;
if (form && button) {
  const check = checkIn(form.querySelector<HTMLElement>(".robot")!, "list");
  form.addEventListener("focusin", ({ target }) => (target as Element).matches("input, select, textarea") && check.start()); // Not a link, and not a finger that only scrolls past.
  button.disabled = false;
  let busy = false;
  const say = (said?: Said) => {
    line.textContent = said ? (HERE[said] ?? SAID[said]) : busy ? WORKING : "";
    line.dataset.is = said === "sent" ? "good" : said ? "bad" : "busy";
    if (said) line.focus();
  };
  const asked = () => {
    const typed = new FormData(form);
    const text = (name: string) => String(typed.get(name) ?? "");
    return { email: text("email"), game: text("game"), link: text("link"), kinds: KINDS.filter((kind) => typed.has(kind)), topic: text("topic") };
  };
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (busy) return;
    const wrong = wrongIn(asked());
    if (wrong) return say(wrong);
    busy = true;
    button.setAttribute("aria-busy", "true");
    say();
    const token = await check.take();
    // Read again, because somebody can put a typo right while the check runs.
    const said = await joinList("", asked(), async () => (token ? { token } : { list: token === null ? "blocked" : "robot" }));
    busy = false;
    button.removeAttribute("aria-busy");
    say(said);
    if (said === "sent") form.hidden = true;
    else check.again();
  });
}
