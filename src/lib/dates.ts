/** Cairo calendar day (YYYY-MM-DD). Building an Intl.DateTimeFormat is slow, so it is made once and reused. */
export const cairoDateFormat = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" });

export const cairoDay = (iso: string) => cairoDateFormat.format(new Date(iso));
