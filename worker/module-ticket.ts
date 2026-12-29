import { PROTOCOL } from "./app-object";
import type { Ticket } from "./module-room-shapes";
import { openTicket, sealTicket as seal } from "./public-keys";

/*
 * The ticket of one player for one module room: worker/calls/module-rooms.ts. The developer's server asks for it, and the page of the game gives it back when it connects.
 * All that the connection needs is sealed in it, so nobody is asked and no row is read. The room itself says whether it still counts.
 * It has no end of its own: a page that lost its line comes back with the same one, as long as the room lives.
 */

const FORM = /^sr_mt_([A-Za-z0-9_-]{40,8000})$/;

export const sealTicket = (ticket: Ticket) => `sr_mt_${seal(JSON.stringify(ticket))}`;

/** Whether a page asked for our protocol. A browser drops a connection whose answer names one that it never asked for. */
export const asksOurs = (protocols: string | undefined) => (protocols ?? "").split(",").some((one) => one.trim() === PROTOCOL);

/** The ticket from `scoreroost, sr_mt_...`, as a browser sends `new WebSocket(url, ["scoreroost", ticket])`. Null when it was changed or never ours. */
export function ticketIn(protocols: string | undefined): Ticket | null {
  const [protocol, ticket, ...rest] = (protocols ?? "").split(",").map((one) => one.trim());
  const text = protocol === PROTOCOL && ticket && !rest.length ? openTicket(FORM.exec(ticket)?.[1] ?? "") : null;
  return text === null ? null : (JSON.parse(text) as Ticket);
}
