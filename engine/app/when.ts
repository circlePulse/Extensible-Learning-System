// A date and time the way the learner's computer writes them, the same on every page.
export const when = (at?: string) => at ? new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "never";
