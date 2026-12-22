// Light or dark. Follows the computer until the learner flips the switch, and then remembers that.
const key = "els-lights", root = document.documentElement;
const kept = () => { try { return localStorage.getItem(key); } catch { return null; } };

export const restore = () => { const v = kept(); if (v) root.dataset.lights = v; };
export const lit = () => root.dataset.lights ? root.dataset.lights === "on" : !matchMedia("(prefers-color-scheme: dark)").matches;
export function flip() {
  root.dataset.lights = lit() ? "off" : "on";
  try { localStorage.setItem(key, root.dataset.lights); } catch { /* it still works until the page is closed */ }
}
