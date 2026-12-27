import { type Feature, noticeText } from "../worker/consent";
import type { Rewards } from "../worker/contract";
import { QUIET_PLAYER_DAYS } from "../worker/end-dates";

/** The first text of a notice, with the numbers of this app in it. The other brackets are for the developer. */
export const readyText = (names: Feature[], { guest_days, quiet_days, feedback_days }: Pick<Rewards, "guest_days" | "quiet_days" | "feedback_days">) =>
  noticeText(names)
    .replace("[guest_days]", String(guest_days))
    .replace("[24] months", quiet_days === QUIET_PLAYER_DAYS ? "24 months" : `${quiet_days} days`)
    .replace("after [180] days", `after ${feedback_days} days`);

/** The address must be one that anybody can open. The server looks at the rest of it. */
export const wrongNotice = (text: string) => (!text.trim() || /^https:\/\/[^\s/]+\.[^\s/]+/i.test(text.trim()) ? undefined : "Write the whole address, with https:// in front.");
