// What a unit type gets when the automated browser plays it.
import type { Page } from "playwright-core";
import type { Question } from "./schema.ts";

export type Player = (page: Page, unit: any, t: Stage) => Promise<void>;
export type Stage = {
  expect(ok: boolean, what: string, detail?: string): void;
  status(): Promise<string>; // "new", "started", "review" or "done"
  paste(text: string): Promise<void>; // replaces everything in the open editor, the way a person would
  answer(question: Question, right: boolean): Promise<void>;
  stepThrough(steps: number, diagram?: number): Promise<void>; // diagram: which one on the page, counted from 0
  whileFailing(address: string, then: () => Promise<void>): Promise<void>; // the app answers these requests with an error, as it does when the disk is full
  failing: boolean;
};

// all pages of a browser share one clipboard, so units that are played side by side take turns
let clipboard = Promise.resolve();

export function stage(page: Page, expect: Stage["expect"]): Stage {
  const article = page.locator("article.panel");
  const box = (q: Question) => page.locator(`[data-question="${q.id}"]`);
  // everything that can be seen in a diagram, with cable ends in whole pixels
  const picture = (diagram: number) => page.evaluate(diagram => {
    const s = document.querySelectorAll(".stepper .drawing")[diagram]!, o = s.getBoundingClientRect(), n = (v: number) => Math.round(v);
    // class names in a fixed order, without the ones that only scope styles
    const names = (e: Element) => [...e.classList].filter(c => !c.startsWith("svelte-")).sort().join(" ");
    const parts = [...s.querySelectorAll("[data-slot],[data-field],[data-block],[data-frame],[data-reading]")].map(e => `${names(e)} ${getComputedStyle(e).opacity} ${(e as HTMLElement).innerText}`);
    const cables = [...s.querySelectorAll("[data-cable]")].map(g => {
      const target = g.getAttribute("data-cable")!.split(">")[1], from = g.getAttribute("data-cable")!.split(">")[0];
      const plug = g.querySelector("[data-plug]")!.getBoundingClientRect(), start = g.querySelector("circle")!.getBoundingClientRect();
      const aim = s.querySelector(["cells", "slot", "field", "cell"].map(k => `[data-${k}="${target}"]`).join())!, to = (g.hasAttribute("data-range") ? aim : aim.querySelector(":scope > [data-cell]") ?? aim).getBoundingClientRect(), port = s.querySelector(`[data-port="${from}"]`)!.getBoundingClientRect();
      const lands = Math.abs(plug.right - to.left) < 12 && plug.top > to.top - 8 && plug.bottom < (g.hasAttribute("data-range") ? aim : aim.closest("[data-cells]") ?? aim).getBoundingClientRect().bottom + 8;
      const leaves = Math.hypot(start.x + start.width / 2 - port.x - port.width / 2, start.y + start.height / 2 - port.y - port.height / 2) < 2;
      // a pointer to part of a block frames exactly the cells it reaches
      const [first, end] = (g.getAttribute("data-range") ?? "").split("-").map(Number), frames = [...g.querySelectorAll("[data-reach]")].map(e => e.getBoundingClientRect());
      const framed = [...s.querySelectorAll(`[data-cells="${target}"] > *`)].every((c, i) => {
        const r = c.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2, inside = frames.some(f => f.left < x && x < f.right && f.top < y && y < f.bottom);
        return !g.hasAttribute("data-range") || inside === (i >= first && i < end);
      });
      return { name: g.getAttribute("data-cable")!, lands: lands && framed, leaves, at: [n(plug.x - o.x), n(plug.y - o.y), n(start.x - o.x), n(start.y - o.y)].join(",") };
    });
    // a cable that runs over somebody else's plug seems to go there
    const plugs = [...s.querySelectorAll("[data-cable]")].map(g => ({ name: g.getAttribute("data-cable")!, r: g.querySelector("[data-plug]")!.getBoundingClientRect() }));
    const crossed = [...s.querySelectorAll("[data-cord]")].flatMap(g => {
      const line = g.querySelector("path")!, name = g.getAttribute("data-cord")!, own = plugs.find(p => p.name === name)!.r, o = line.ownerSVGElement!.getBoundingClientRect(), long = line.getTotalLength();
      const over = plugs.filter(p => p.name.split(">")[1] !== name.split(">")[1] && Math.abs(p.r.y - own.y) > 20 && Array.from({ length: 60 }, (_, i) => line.getPointAtLength(long * i / 59)).some(q => q.x + o.x > p.r.left && q.x + o.x < p.r.right && q.y + o.y > p.r.top && q.y + o.y < p.r.bottom));
      return over.map(p => `${name} runs over the plug of ${p.name}`);
    });
    const tags = [...s.querySelectorAll("[data-tag]")].map(e => e.getBoundingClientRect()), hidden = tags.flatMap((a, i) => [
      ...(a.right > o.right || a.left < o.left ? ["a name tag sticks out"] : []),
      ...tags.slice(i + 1).filter(b => a.left < b.right && b.left < a.right && a.top < b.bottom - 1 && b.top < a.bottom - 1).map(() => "two name tags overlap"),
    ]);
    const uncovered = [...s.querySelectorAll("[data-uncovered]")].map(e => getComputedStyle(e).clipPath);
    return { text: JSON.stringify([parts, uncovered, cables.map(c => [c.name, c.at])]), loose: cables.filter(c => !c.lands || !c.leaves).map(c => c.name), unclear: [...crossed, ...hidden] };
  }, diagram);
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
    async stepThrough(steps, diagram = 0) {
      const stepper = page.locator(".stepper").nth(diagram), next = stepper.getByRole("button", { name: "Next", exact: true }), back = stepper.getByRole("button", { name: "Back", exact: true }), settle = () => page.waitForTimeout(850);
      await settle();
      const seen = [await picture(diagram)];
      for (let i = 1; i < steps; i++) {
        if (i === steps - 1) expect(await t.status() !== "done", "not finished before the last step");
        await next.click(); await settle(); seen.push(await picture(diagram));
      }
      expect(seen.every(p => !p.loose.length), "every cable lands on its target", seen.map((p, i) => `${i + 1}: ${p.loose}`).join("; "));
      expect(seen.every(p => !p.unclear.length), "nothing in the picture hides something else", seen.map((p, i) => `${i + 1}: ${p.unclear}`).join("; "));
      const differs: string[] = [];
      for (let i = steps - 2; i >= 0; i--) { await back.click(); await settle(); const now = await picture(diagram); if (now.text !== seen[i].text) differs.push(`step ${i + 1}\n  was ${seen[i].text}\n  is  ${now.text}`); }
      expect(!differs.length, "stepping back gives the same pictures", differs.join("\n"));
    },
  };
  return t;
}
