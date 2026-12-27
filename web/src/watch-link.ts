export const WATCH = "#watch/";
export const watchLink = (address: string) => `${location.origin}${location.pathname}${WATCH}${address}`;
