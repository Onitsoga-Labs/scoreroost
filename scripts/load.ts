/**
 * A load test of your own copy. It sends made-up players to the board `load`, so use the key of an app that you made only for this, and delete the app after.
 * Each event counts against the spending limits of the app, and on a paid Cloudflare plan it can cost money.
 *
 *   SCOREROOST_KEY=... bun scripts/load.ts <address of your copy> [--rate 100] [--seconds 30] [--batch] [--players 1000]
 *
 * The key is a secret key with full rights. It comes from SCOREROOST_KEY only, so that it is never in a command.
 * --rate: events a second. --seconds: for how long. --batch: 50 events in each request. --players: how many made-up players take turns.
 */
const USAGE = "Use it like this: SCOREROOST_KEY=... bun scripts/load.ts <address of your copy> [--rate 100] [--seconds 30] [--batch] [--players 1000]";
/** The most requests that wait for a response at once. When a copy is slower than the rate, the run takes longer. */
const AT_ONCE = 200;

export async function load(args: string[], key: string | undefined, send: (url: string, init: RequestInit) => Promise<Response> = fetch, say: (line: string) => void = console.log) {
  const given = { rate: "100", seconds: "30", players: "1000" };
  const addresses: string[] = [];
  let batch = false;
  for (let at = 0; at < args.length; at++) {
    const name = /^--(rate|seconds|players)$/.exec(args[at]!)?.[1] as keyof typeof given | undefined;
    if (name) given[name] = args[++at] ?? "";
    else if (args[at] === "--batch") batch = true;
    else addresses.push(args[at]!);
  }
  const [address] = addresses;
  const [rate, seconds, players] = [Number(given.rate), Number(given.seconds), Number(given.players)];
  if (!address || addresses.length > 1 || !key || !(rate > 0 && seconds > 0 && players >= 1)) throw new Error(USAGE);
  const url = new URL(address);
  if (url.protocol !== "https:" && url.hostname !== "localhost" && url.hostname !== "127.0.0.1") throw new Error("Use an https address. Over http your key can be read on the way.");

  const size = batch ? 50 : 1;
  const requests = Math.ceil((rate * seconds) / size);
  say(`This makes ${requests + 2} calls to ${url.origin}: ${requests} that send ${requests * size} events, one that saves the board and one that reads it.`);

  const call = (path: string, body?: unknown, more?: Record<string, string>) =>
    send(`${url.origin}/v1${path}`, { method: body ? "POST" : "GET", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...more }, body: body ? JSON.stringify(body) : undefined });
  const must = async (path: string, body?: unknown) => {
    const response = await call(path, body);
    const said = (await response.json().catch(() => ({}))) as { error?: string; of?: number };
    if (!response.ok) throw new Error(`${path}: ${response.status} ${said.error ?? ""}`);
    return said;
  };
  await must("/boards", { boards: [{ key: "load", title: "Load test", mode: "best" }] });

  const run = Date.now().toString(36); // So that a second run has event keys of its own.
  const times: number[] = [];
  const reasons: Record<string, number> = {};
  const saved = new Set<string>();
  let [events, slowDown, busy] = [0, 0, 0];
  const not = (reason: string, times = 1) => (reasons[reason] = (reasons[reason] ?? 0) + times);
  const one = async (request: number) => {
    const lines = Array.from({ length: size }, (_, i) => {
      const n = request * size + i;
      return { key: `load-${run}-${n}`, player: `load-${n % players}`, occurred_at: new Date().toISOString(), scores: [{ board: "load", score: Math.floor(Math.random() * 1e6) }] };
    });
    const { key: eventKey, ...event } = lines[0]!;
    const start = performance.now();
    try {
      const response = batch ? await call("/events/batch", { events: lines }) : await call("/events", event, { "Idempotency-Key": eventKey });
      const said = (await response.json().catch(() => ({}))) as { error?: string; results?: { error?: string }[] };
      times.push(performance.now() - start);
      slowDown += response.status === 429 ? 1 : 0;
      busy += response.status === 503 ? 1 : 0;
      if (!response.ok) return void not(`${response.status} ${said.error ?? ""}`, size);
      (said.results ?? [said]).forEach(({ error }, i) => {
        if (error) return void not(error);
        events++;
        saved.add(lines[i]!.player);
      });
    } catch {
      not("no response", size);
    }
  };

  const open = new Set<Promise<void>>();
  const began = performance.now();
  for (let request = 0; request < requests; request++) {
    const wait = began + (request * size * 1000) / rate - performance.now();
    if (wait > 0) await new Promise((done) => setTimeout(done, wait));
    while (open.size >= AT_ONCE) await Promise.race(open);
    const sent: Promise<void> = one(request).finally(() => open.delete(sent));
    open.add(sent);
  }
  await Promise.all(open);
  const took = (performance.now() - began) / 1000;

  times.sort((a, b) => a - b);
  const at = (part: number) => Math.round(times[Math.floor((times.length - 1) * part)] ?? 0);
  say(`Saved ${events} of ${requests * size} events in ${took.toFixed(1)} seconds: ${Math.round(events / took)} events a second.`);
  say(`Time of a request: ${at(0.5)} ms in the middle, ${at(0.95)} ms at the 95th percentile.`);
  say(`Requests refused with 429: ${slowDown}. With 503: ${busy}.`);
  for (const [reason, times] of Object.entries(reasons)) say(`Not saved, ${reason.trim()}: ${times} events.`);
  const { of } = await must("/boards/load/view");
  say(`Players on the board "load": ${of}. Players whose events this run saved: ${saved.size}. On a new app both are the same.`);
}

if (import.meta.main)
  await load(process.argv.slice(2), process.env.SCOREROOST_KEY).catch((error: Error) => {
    console.error(error.message);
    process.exit(1);
  });
