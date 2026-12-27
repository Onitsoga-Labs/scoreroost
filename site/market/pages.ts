import { achievements } from "./achievements";
import { agents } from "./agents";
import { arcadeGames } from "./arcade-games";
import { currencies } from "./currencies";
import { dailyPuzzles } from "./daily-puzzles";
import { deploy } from "./deploy";
import { embeds } from "./embeds";
import { everything } from "./features";
import { fairPlay } from "./fair-play";
import { leaderboards } from "./leaderboards";
import { leagues } from "./leagues";
import { learningApps } from "./learning-apps";
import { showcase } from "./showcase";
import { simulator } from "./simulator";
import { streaks } from "./streaks";
import { why } from "./why";
import { yourCloud } from "./your-cloud";
import type { Show } from "./frame";

/** Every page of the website besides the home page and the docs. */
export const SHOWS: Show[] = [leaderboards, streaks, achievements, currencies, leagues, fairPlay, simulator, embeds, agents, everything, dailyPuzzles, arcadeGames, learningApps, showcase, why, yourCloud, deploy];
