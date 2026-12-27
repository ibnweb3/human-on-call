// The price of a case, shared by the server and the screens. Same rule as the contract:
// an hourly rate, split into seconds of a call or words of a chat (40 typed words a minute).
export const UNITS_PER_HOUR = { second: 3600, word: 2400 };

export const cost = (units, { per, perHour, maxUnits }) => (Math.min(units, maxUnits) * perHour) / UNITS_PER_HOUR[per];
