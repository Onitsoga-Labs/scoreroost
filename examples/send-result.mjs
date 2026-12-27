// Sends one result. Run it on your server: the secret key stays there. A key for sending is enough.
//   SCOREROOST_URL=... SCOREROOST_KEY=... node examples/send-result.mjs

const { SCOREROOST_URL, SCOREROOST_KEY } = process.env;
if (!SCOREROOST_URL || !SCOREROOST_KEY) throw new Error("Set SCOREROOST_URL and SCOREROOST_KEY.");

// Use your own id for the finished game. The same id sent again counts once.
const gameId = `game-${Date.now()}`;

const answer = await fetch(`${SCOREROOST_URL}/v1/events`, {
  method: "POST",
  headers: { Authorization: `Bearer ${SCOREROOST_KEY}`, "Content-Type": "application/json", "Idempotency-Key": gameId },
  body: JSON.stringify({
    player: "u_1001",
    occurred_at: new Date().toISOString(),
    scores: [{ board: "high-score", score: 1500 }],
  }),
});
const body = await answer.json();
if (!answer.ok) throw new Error(`${answer.status} ${body.error}: ${body.message}`);
console.log(body.scores);
