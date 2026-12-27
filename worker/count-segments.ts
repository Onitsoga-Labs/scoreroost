import { appObject } from "./app-object";
import type { Count } from "./app-object/segment";
import type { App } from "./apps";

/** Counts what is due, piece by piece, and gives the list. For the API, our pages and agents. */
export async function countSegments(env: Env, app: App) {
  const object = appObject(env, app);
  let count: Count | null = null;
  do {
    const said: Awaited<ReturnType<typeof object.countSegments>> = await object.countSegments(count, app.room);
    if ("refused" in said) return said;
    count = said.next;
  } while (count);
  return object.segments();
}
