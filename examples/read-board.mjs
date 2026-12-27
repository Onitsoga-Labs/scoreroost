// Reads a board with one player's place. A secret key for reading is enough.
//   SCOREROOST_URL=... SCOREROOST_KEY=... node examples/read-board.mjs

const { SCOREROOST_URL, SCOREROOST_KEY } = process.env;
if (!SCOREROOST_URL || !SCOREROOST_KEY) throw new Error("Set SCOREROOST_URL and SCOREROOST_KEY.");

const answer = await fetch(`${SCOREROOST_URL}/v1/boards/high-score/view?player=u_1001`, {
  headers: { Authorization: `Bearer ${SCOREROOST_KEY}` },
});
const body = await answer.json();
if (!answer.ok) throw new Error(`${answer.status} ${body.error}: ${body.message}`);

console.log(`Place ${body.place} of ${body.of}`);
for (const line of body.list) console.log(line.place, line.player, line.score);
