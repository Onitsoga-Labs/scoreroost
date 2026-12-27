import { achievements } from "./achievements";
import { agents } from "./agents";
import { arcadeGames } from "./arcade-games";
import { lootlockerAlternative, playfabAlternative, trophyAlternative } from "./compare";
import { currencies } from "./currencies";
import { dailyPuzzles } from "./daily-puzzles";
import { deploy } from "./deploy";
import { embeds } from "./embeds";
import { everything } from "./features";
import { fairPlay } from "./fair-play";
import { invites } from "./invites";
import { items } from "./items";
import { leaderboards } from "./leaderboards";
import { leagues } from "./leagues";
import { learningApps } from "./learning-apps";
import { liveOps } from "./live-ops";
import { multiplayer } from "./multiplayer";
import { notifications } from "./notifications";
import { playerLevels } from "./player-levels";
import { showcase } from "./showcase";
import { simulator } from "./simulator";
import { streaks } from "./streaks";
import { tournaments } from "./tournaments";
import { why } from "./why";
import { yourCloud } from "./your-cloud";
import type { Show } from "./frame";

/** Every page of the website besides the home page and the docs. */
export const SHOWS: Show[] = [leaderboards, streaks, achievements, currencies, leagues, fairPlay, simulator, embeds, agents, everything, tournaments, multiplayer, items, notifications, invites, playerLevels, liveOps, dailyPuzzles, arcadeGames, learningApps, showcase, why, yourCloud, deploy, playfabAlternative, lootlockerAlternative, trophyAlternative];
