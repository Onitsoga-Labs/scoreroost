import { checkIn } from "./check";

/* The forms of /contact, /showcase and /docs/license: the check for bots, and an answer on the page, so that nothing typed is lost. The button is off until this runs. The parts of the page are in site/form-parts.tsx, and site/ask.ts answers. */

const form = document.querySelector<HTMLFormElement>("form[data-check]");
if (form) {
  const button = form.querySelector("button")!;
  const line = form.querySelector<HTMLElement>("[role=status]")!;
  const check = checkIn(form.querySelector<HTMLElement>(".robot")!, form.dataset.check!);
  let busy = false;
  form.addEventListener("focusin", ({ target }) => (target as Element).matches("input, select, textarea") && check.start()); // Not a link, and not a finger that only scrolls past.
  button.disabled = false;

  /** Gives the id of the answer to show. */
  const send = async () => {
    const token = await check.take();
    if (!token) return token === null ? "blocked" : "robot";
    line.textContent = "Sending your message.";
    const body = new URLSearchParams([...new FormData(form)] as [string, string][]); // Read now, because somebody can put a typo right while the check runs.
    body.set("token", token);
    try {
      const response = await fetch(form.action, { method: "POST", body, signal: AbortSignal.timeout(30_000) });
      return ((await response.json()) as { said: string }).said;
    } catch {
      return "lost";
    }
  };
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (busy) return;
    busy = true;
    button.setAttribute("aria-busy", "true");
    for (const old of document.querySelectorAll<HTMLElement>(".answer")) old.hidden = true;
    line.textContent = "Checking that you're not a bot. If a box shows up for that, tick it. Your message goes out by itself after that.";
    const said = await send();
    const answer = document.getElementById(said) ?? document.getElementById("lost")!;
    line.textContent = "";
    button.removeAttribute("aria-busy");
    busy = false;
    form.hidden = said === "sent";
    if (!form.hidden) check.again();
    answer.hidden = false;
    answer.focus();
  });
}
