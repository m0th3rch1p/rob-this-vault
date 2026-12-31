/** The pages other people open, each from a link. None of them holds a key of the owner. */
export const WATCH = "#watch/";
export const RESCUE = "#recover/";
export const GUARDIAN = "#guardian/";
export const CHECK = "#check/";
export const FORCED = "#forced";
export const LATCH = "#latch";
/** The wallet somebody has already, with an alarm. */
export const OWN = "#own";
/** A payment from that wallet, for real. */
export const SEND = "#send";
export const SPOT = "#spot";
/** The claims, checked in the reader's browser. */
export const PROOF = "#proof";
/** The game, further down on the first page. */
export const ROB = "#rob";
const link = (kind: string, rest: string) => `${location.origin}${location.pathname}${kind}${rest}`;
export const watchLink = (address: string) => link(WATCH, address);
export const rescueLink = (address: string) => link(RESCUE, address);
export const guardianLink = (request: string) => link(GUARDIAN, request);
