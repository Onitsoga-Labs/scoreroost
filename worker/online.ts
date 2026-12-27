import { appObject } from "./app-object";
import type { App } from "./apps";
import { report } from "./report";

type Place = Pick<App, "id" | "jurisdiction">;

/**
 * Closes the open connections of these apps, or those of one public key. What is closed in D1 stops the next call by itself, and an open connection makes no call: so everything that stops an app or a public key
 * calls this after its write. When an object does not answer, the write still holds: nobody connects again, and after an hour whoever is still connected counts as offline.
 */
export const closeOnline = (env: Env, apps: Place[], key?: string) =>
  Promise.all(apps.map((app) => appObject(env, app).closeOnline(key).catch((error: Error) => report({ event: "online_not_closed", app: app.id, name: error.name, message: error.message }))));

/** The same for every app that a studio has, or all studios of a query. */
export async function closeStudios(env: Env, which: string, ...values: string[]) {
  const { results } = await env.DB.prepare(`SELECT id, jurisdiction FROM app WHERE workspace IN (${which})`).bind(...values).all<Place>();
  await closeOnline(env, results);
}
