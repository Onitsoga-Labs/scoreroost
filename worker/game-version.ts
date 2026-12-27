import type { GameVersions } from "./schemas";
import { textIn } from "./texts";
import { stateOf } from "./versions";

export { compareVersions } from "./versions";

/** What a game hears when it starts. `fine`: go on. `offer`: there is a newer one. `must`: this one is too old. */
export type Update = { state: "fine" | "offer" | "must"; newest: string | null; text: string | null; store: string | null };
/** `rules` is the setting `game_versions`, `languages` that of the app, and `store` the address of this platform in the profile. */
export function updateFor(rules: GameVersions | null, asked: { platform: string; version: string; language?: string | null }, languages: string[], store: string | null): Update {
  const { newest } = (rules?.platforms as Record<string, { newest?: string } | undefined> | undefined)?.[asked.platform] ?? {};
  const state = stateOf(rules, asked.platform, asked.version);
  const texts = state === "fine" ? undefined : rules![state];
  return { state, newest: newest ?? null, text: texts === undefined ? null : textIn(texts, asked.language ?? null, languages), store: state === "fine" ? null : store };
}
