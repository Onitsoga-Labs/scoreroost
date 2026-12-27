import { type Context, Hono } from "hono";
import { toNextHour } from "../app-object/day";
import { appObject } from "../app-object";
import { type NoVerdict, lookAtPicture, lookAtText } from "../clef";
import { type Checked, type Wording, testPicture, testText } from "../clef-words";
import { whatIs } from "../pictures";
import { CHECK_LIMITS, textToCheck } from "../schemas";
import { type Api, json, read, refuse, toMidnight, upTo } from "../wire";

type Wordings = Pick<Wording, "texts" | "pictures">;

/*
 * A text or a picture that the game keeps itself, such as an avatar or a bio: an AI model looks at it, and the answer says what it found. Nothing of it is stored or logged.
 * The same one again counts again. A picture keeps its notes, such as where it was taken, because we do not keep the file. worker/v1.ts mounts this behind its gate.
 */
export const check = new Hono<Api>();

check.post("/check", upTo(CHECK_LIMITS.bytes), async (c) => {
  const { app } = c.var;
  const file = new Uint8Array(await c.req.arrayBuffer());
  // JSON starts with "{", and no picture does. So no header has to say which of the two this is.
  const isText = new TextDecoder().decode(file.subarray(0, 64)).trimStart().startsWith("{");
  let run: (words: Wordings) => Checked | NoVerdict | Promise<Checked | NoVerdict>;
  if (isText) {
    const body = read(c, textToCheck, await json(c));
    if ("no" in body) return body.no;
    const { text } = body.ok;
    if (text.length > CHECK_LIMITS.text) return refuse(c, "too_large");
    run = ({ texts }) => (app.test_of !== null ? testText(text) : lookAtText(c.env, app.id, text, texts));
  } else {
    const seen = whatIs(file, true);
    if ("no" in seen) return refuse(c, seen.no);
    const { width, height, type } = seen;
    const { least, most, pixels } = CHECK_LIMITS;
    if (!(Math.min(width, height) >= least && Math.max(width, height) <= most && width * height <= pixels)) return refuse(c, "picture_sides");
    run = ({ pictures }) => (app.test_of !== null ? testPicture(seen) : lookAtPicture(c.env, app.id, file, type, pictures));
  }
  const words = await appObject(c.env, app).checksCalls();
  if (!words) return refuse(c, "check_off");
  const said = await run(words);
  return typeof said === "object" ? c.json(said) : noVerdict(c, said);
});

/** The refusal for a check without an answer, also for a wording that is tried on the page: worker/pages.ts. */
export function noVerdict(c: Context, said: NoVerdict) {
  // Our limit opens a little more with each hour, and Cloudflare's free part only at midnight UTC.
  const now = Date.now();
  if (said === "full" || said === "spent") return refuse(c, "checks_used_up", { retry_after: said === "full" ? toNextHour(now) : toMidnight() });
  return refuse(c, "check_unavailable", { retry_after: 60 });
}
