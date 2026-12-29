import { env } from "cloudflare:workers";
import { APP, type App, placed } from "../worker/apps";
import { type Room, judge } from "../worker/guard";

/** The room of an app, for a test that calls its object or one of its functions itself: `parts` times 30 rows for a day, of which strangers may write 7 of 9. It never reports to D1. */
export const room = (parts: number): Room => ({
  rows: parts * 30,
  strangers: (parts * 30 * 7) / 9,
  once: Math.min(50_000, Math.max(5000, (parts * 30) / 18)),
  step: { rows: Infinity, requests: Infinity, reads: Infinity },
  requests: Infinity,
  groups: 1_250_000,
  own: parts * 30,
  plan: "free",
  level: "app",
  stops: [],
});

/** Gives an app a number of its own for the rows of a day, as its settings do. With 0 it takes nothing. */
export async function limitRows(app: string, rows: number) {
  await env.DB.prepare("UPDATE app SET limits_json = ? WHERE id = ?").bind(JSON.stringify({ rows_written: { n: rows, per: "day" } }), app).run();
  await judge(env.DB);
}

/** An app as a call finds it, with its room of now. */
export const appNow = async (id: string) => placed((await env.DB.prepare(`SELECT ${APP} FROM app WHERE id = ?`).bind(id).first<{ guards: string }>())!) as unknown as App;
