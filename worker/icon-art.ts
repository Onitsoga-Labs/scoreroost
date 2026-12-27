import { drawn } from "./drawn";

/** Our drawings for icons: Phosphor duotone (MIT, src/drawings/LICENSE), each as what stands inside its svg. The pages load this file only when an icon shows. */
export const ICON_ART = drawn(import.meta.glob<string>("../src/drawings/*.svg", { query: "?raw", import: "default", eager: true }));
/** Our drawings for the logo of an app. */
export const LOGO_ART = drawn(import.meta.glob<string>("../src/logos/*.svg", { query: "?raw", import: "default", eager: true }));
/** The lines alone, for one that a player does not have yet. */
export const linesOf = (art: string) => art.replace(/<path[^>]*opacity="0.2"[^>]*\/>/, "");
/** The signs of the embed (MIT, src/icons/LICENSE). */
export const SIGNS = drawn(import.meta.glob<string>("../src/icons/{flame,stairs,medal,flag-banner,handshake,lock-simple}.svg", { query: "?raw", import: "default", eager: true }));
