// What a unit type gets when the automated browser plays it.
import type { Page } from "playwright-core";
import type { Question } from "./schema.ts";

export type Player = (page: Page, unit: any, t: Stage) => Promise<void>;
export type Stage = {
  expect(ok: boolean, what: string, detail?: string): void;
  status(): Promise<string>; // "new", "started", "review" or "done"
  paste(text: string): Promise<void>; // replaces everything in the open editor, the way a person would
  answer(question: Question, right: boolean): Promise<void>;
  stepThrough(steps: number): Promise<void>;
  whileFailing(address: string, then: () => Promise<void>): Promise<void>; // the app answers these requests with an error, as it does when the disk is full
  failing: boolean;
};

// all pages of a browser share one clipboard, so units that are played side by side take turns
let clipboard = Promise.resolve();

export function stage(page: Page, expect: Stage["expect"]): Stage {
  const article = page.locator("article.panel");
  const box = (q: Question) => page.locator(`[data-question="${q.id}"]`);
  // everything that can be seen in a memory diagram, with cable ends in whole pixels
  const picture = () => page.evaluate(() => {
    const s = document.querySelector(".stage")!, o = s.getBoundingClientRect(), n = (v: number) => Math.round(v);
    // class names in a fixed order, without the ones that only scope styles
    const names = (e: Element) => [...e.classList].filter(c => !c.startsWith("svelte-")).sort().join(" ");
    const parts = [...s.querySelectorAll("[data-slot],[data-block],[data-frame]")].map(e => `${names(e)} ${getComputedStyle(e).opacity} ${(e as HTMLElement).innerText}`);
    const cables = [...s.querySelectorAll("[data-cable]")].map(g => {
      const target = g.getAttribute("data-cable")!.split(">")[1], from = g.getAttribute("data-cable")!.split(">")[0];
      const plug = g.querySelector("[data-plug]")!.getBoundingClientRect(), start = g.querySelector("circle")!.getBoundingClientRect();
      const to = s.querySelector(`[data-cells="${target}"],[data-slot="${target}"]`)!.getBoundingClientRect(), port = s.querySelector(`[data-port="${from}"]`)!.getBoundingClientRect();
      const lands = Math.abs(plug.right - to.left) < 12 && plug.top > to.top - 8 && plug.bottom < to.bottom + 8;
      const leaves = Math.hypot(start.x + start.width / 2 - port.x - port.width / 2, start.y + start.height / 2 - port.y - port.height / 2) < 2;
      return { name: g.getAttribute("data-cable")!, lands, leaves, at: [n(plug.x - o.x), n(plug.y - o.y), n(start.x - o.x), n(start.y - o.y)].join(",") };
    });
    return { text: JSON.stringify([parts, cables.map(c => [c.name, c.at])]), loose: cables.filter(c => !c.lands || !c.leaves).map(c => c.name) };
  });
  const t: Stage = {
    expect,
    failing: false,
    async whileFailing(address, then) {
      t.failing = true;
      await page.route(address, r => r.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "no space left on device" }) }));
      try { await then(); } finally { await page.unroute(address); t.failing = false; }
    },
    status: async () => await article.getAttribute("data-status") ?? "",
    paste(text) {
      return clipboard = clipboard.catch(() => {}).then(async () => {
        await page.evaluate(x => navigator.clipboard.writeText(x), text);
        await page.locator(".cm-content").first().click();
        await page.keyboard.press("ControlOrMeta+a");
        await page.keyboard.press("ControlOrMeta+v");
      });
    },
    async answer(q, right) {
      const b = box(q);
      if (q.kind === "connect") {
        // a wrong answer is the right one with the first two cables swapped
        const pairs = q.pairs.map(p => [...p]);
        if (!right) [pairs[0][1], pairs[1][1]] = [pairs[1][1], pairs[0][1]];
        for (const [l, r] of pairs) { await b.locator(`[data-left][data-text=${JSON.stringify(l)}]`).click(); await b.locator(`[data-right][data-text=${JSON.stringify(r)}]`).click(); }
        await b.getByRole("button", { name: "Check answer" }).click();
      } else {
        const good = q.options.filter(o => o.correct), pick = right ? good : [q.options.find(o => !o.correct)!];
        for (const o of pick) await b.locator(`[data-option=${JSON.stringify(o.text)}]`).click();
        if (good.length > 1) await b.getByRole("button", { name: "Check answer" }).click();
      }
      await b.locator(".result b").waitFor();
      expect(await b.getAttribute("data-correct") === String(right), `${q.id}: a ${right ? "right" : "wrong"} answer is marked ${right ? "right" : "wrong"}`);
    },
    async stepThrough(steps) {
      const next = page.getByRole("button", { name: "Next", exact: true }), back = page.getByRole("button", { name: "Back", exact: true }), settle = () => page.waitForTimeout(850);
      await settle();
      const seen = [await picture()];
      for (let i = 1; i < steps; i++) {
        if (i === steps - 1) expect(await t.status() !== "done", "not finished before the last step");
        await next.click(); await settle(); seen.push(await picture());
      }
      expect(seen.every(p => !p.loose.length), "every cable lands on its target", seen.map((p, i) => `${i + 1}: ${p.loose}`).join("; "));
      const differs: string[] = [];
      for (let i = steps - 2; i >= 0; i--) { await back.click(); await settle(); const now = await picture(); if (now.text !== seen[i].text) differs.push(`step ${i + 1}\n  was ${seen[i].text}\n  is  ${now.text}`); }
      expect(!differs.length, "stepping back gives the same pictures", differs.join("\n"));
    },
  };
  return t;
}
