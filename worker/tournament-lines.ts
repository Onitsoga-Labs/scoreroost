/** The code for a web page that shows one public tournament: its state, its matches by round, and its players. Texts go in with `textContent`, so no name turns into HTML. */
export const tournamentLines = (origin: string, key: string, tournament: string) => `<section id="tournament" aria-live="polite">Loading</section>
<script type="module">
const box = document.getElementById("tournament");
const read = async (path) => {
  const answer = await fetch(${JSON.stringify(`${origin}/v1/public/${key}/tournaments`)} + path);
  if (!answer.ok) throw new Error((await answer.json()).message);
  return answer.json();
};
const add = (to, tag, text) => {
  const made = document.createElement(tag);
  made.textContent = text;
  to.append(made);
  return made;
};
const nameOf = (side) => (side ? side.label ?? "A player" : "No opponent");
const STATE = { open: "Starts", running: "Started", done: "Played", cancelled: "Cancelled, planned for" };

async function show() {
  try {
    const { tournaments } = await read("");
    const editions = tournaments.find((one) => one.tournament === ${JSON.stringify(tournament)})?.editions ?? [];
    // The one that runs, else the one that takes sign-ups, else the last one.
    const now = editions.find((one) => one.state === "running") ?? editions.find((one) => one.state === "open") ?? editions[0];
    const cup = now && (await read("/" + now.id));
    box.replaceChildren();
    if (!cup) add(box, "p", "No tournament is planned.");
    else {
      add(box, "h2", cup.title);
      add(box, "p", STATE[cup.state] + " " + new Date(cup.starts_at).toLocaleString() + ". " + cup.players + " of " + cup.most + " players.");
      for (const round of new Set((cup.matches ?? []).map((one) => one.round))) {
        add(box, "h3", "Round " + round);
        const list = add(box, "ul", "");
        for (const { a, b, wins, winner } of cup.matches.filter((one) => one.round === round)) {
          const won = winner === "a" ? a : winner === "b" ? b : null;
          add(list, "li", nameOf(a) + " " + wins.join(":") + " " + nameOf(b) + (won ? ", " + nameOf(won) + " won" : winner === "draw" ? ", a draw" : ""));
        }
      }
      add(box, "h3", "Players");
      const list = add(box, "ul", "");
      for (const { place, label, score, points } of cup.players_list ?? []) {
        const result = score ?? points;
        add(list, "li", (place ? place + ". " : "") + label + (result === undefined || result === null ? "" : ", " + result));
      }
    }
  } catch (problem) {
    console.error(problem); // What is on the page stays, and the next read tries again.
  }
  setTimeout(show, 60_000);
}
show();
</script>`;
