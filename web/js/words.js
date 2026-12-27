// The one place that decides what a paid word is. The server bills with it and the
// expert's screen shows it, so both always agree. Punctuation and emoji alone don't count.
export const countWords = (text) => String(text ?? '').split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
