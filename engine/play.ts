// What a unit type gets when the automated browser plays it.
import type { Locator, Page } from "playwright-core";
import { join } from "./app/arguments.ts";
import type { Question } from "./schema.ts";
import type { CodeFile, SourceFile } from "./types.ts";

export type Player = (page: Page, unit: any, t: Stage) => Promise<void>;
export type Stage = {
  expect(ok: boolean, what: string, detail?: string): void;
  status(): Promise<string>; // "new", "started", "review" or "done"
  paste(text: string): Promise<void>; // replaces everything in the open editor, the way a person would
  code(starting: SourceFile[], answer: CodeFile[], base?: CodeFile[]): Promise<void>; // puts an answer into the editor: what it leaves out comes from base, or goes back to how it was. Adds the files that are new
  put(files: { path: string; content: string }[], where?: Locator): Promise<void>; // opens each file, or adds it, and replaces what is in it. where: when the page has more than one set of files
  written(where?: Locator): Promise<string>; // the whole text of the open file
  use(program: Locator, given: { args?: string[]; typed?: string }): Promise<string>; // starts a program, types into it and waits for its end. Returns everything on its screen
  answer(question: Question, right: boolean): Promise<void>;
  reveal(question: Question): Promise<void>; // gives wrong answers until the app offers to show the right one, and takes the offer
  stepThrough(steps: number, diagram?: number): Promise<void>; // diagram: which one on the page, counted from 0
  drawers(passed: boolean): Promise<void>; // looks at the tests of a check, if they are grouped by function
  whileFailing(address: string, then: () => Promise<void>): Promise<void>; // the app answers these requests with an error, as it does when the disk is full
  failing: boolean;
};

// all pages of a browser share one clipboard, so units that are played side by side take turns
let clipboard = Promise.resolve();

export function stage(page: Page, expect: Stage["expect"]): Stage {
  const article = page.locator("article.panel");
  const box = (q: Question) => page.locator(`[data-question="${q.id}"]`);
  // Everything that can be seen in a diagram, with cable ends in whole pixels. What has left it keeps its words, but nobody sees them.
  const picture = (diagram: number) => page.evaluate(diagram => {
    const s = document.querySelectorAll(".stepper .drawing")[diagram]!, o = s.getBoundingClientRect(), n = (v: number) => Math.round(v);
    // class names in a fixed order, without the ones that only scope styles
    const names = (e: Element) => [...e.classList].filter(c => !c.startsWith("svelte-")).sort().join(" ");
    const parts = [...s.querySelectorAll("[data-slot],[data-field],[data-block],[data-frame],[data-reading],[data-words]")].map(e => `${e.closest(".none") ? "none" : names(e)} ${getComputedStyle(e).opacity} ${e.closest(".none") ? "" : (e as HTMLElement).innerText}`);
    const placed = [...s.querySelectorAll("[data-item],[data-pipe],[data-stop]")].map(e => { const r = e.getBoundingClientRect(); return [e.getAttribute("data-item") ?? e.getAttribute("data-pipe") ?? e.getAttribute("data-stop"), names(e), getComputedStyle(e).opacity, (e as HTMLElement).innerText, n(r.x - o.x), n(r.y - o.y), n(r.width)]; });
    const cables = [...s.querySelectorAll("[data-cable]")].map(g => {
      const target = g.getAttribute("data-cable")!.split(">")[1], from = g.getAttribute("data-cable")!.split(">")[0];
      const plug = g.querySelector("[data-plug]")!.getBoundingClientRect(), start = g.querySelector("circle")!.getBoundingClientRect();
      const aim = s.querySelector(["cells", "slot", "field", "cell"].map(k => `[data-${k}="${target}"]`).join())!, to = (g.hasAttribute("data-range") ? aim : aim.querySelector(":scope > [data-cell]") ?? aim).getBoundingClientRect(), port = s.querySelector(`[data-port="${from}"]`)!.getBoundingClientRect();
      // what a block points to is plugged in from the right, at the end of the row
      const inBlock = s.querySelector(`[data-cell="${from}"]`) !== null, row = [...aim.children].map(c => c.getBoundingClientRect()).filter((r, i, all) => r.top === all[Number((g.getAttribute("data-range") ?? "0").split("-")[0])]?.top), end = aim.hasAttribute("data-cells") && row.length ? Math.max(...row.map(r => r.right)) : to.right;
      const lands = Math.abs(inBlock ? plug.left - end : plug.right - to.left) < 12 && plug.top > to.top - 8 && plug.bottom < (g.hasAttribute("data-range") ? aim : aim.closest("[data-cells]") ?? aim).getBoundingClientRect().bottom + 8;
      const leaves = Math.hypot(start.x + start.width / 2 - port.x - port.width / 2, start.y + start.height / 2 - port.y - port.height / 2) < 2;
      // a pointer to part of a block frames exactly the cells it reaches
      const [first, last] = (g.getAttribute("data-range") ?? "").split("-").map(Number), frames = [...g.querySelectorAll("[data-reach]")].map(e => e.getBoundingClientRect());
      const framed = [...s.querySelectorAll(`[data-cells="${target}"] > *`)].every((c, i) => {
        const r = c.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2, inside = frames.some(f => f.left < x && x < f.right && f.top < y && y < f.bottom);
        return !g.hasAttribute("data-range") || inside === (i >= first && i < last);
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
    // a cable never covers what is written in a variable or a block
    const written = (e: Element) => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect(); };
    const print = [...s.querySelectorAll<HTMLElement>("[data-frame] .head b,[data-frame] .now,[data-slot] b,[data-slot] em,[data-slot] .reading,[data-field] small,[data-block] small,[data-cells] u,[data-cells] em")].filter(e => e.innerText.trim() && e.checkVisibility({ opacityProperty: true, visibilityProperty: true })).map(e => ({ text: e.innerText, r: written(e) }));
    const overprinted = [...s.querySelectorAll("[data-cord]")].flatMap(g => {
      const line = g.querySelector("path")!, o = line.ownerSVGElement!.getBoundingClientRect(), long = line.getTotalLength(), [from, to] = (g.getAttribute("data-behind") ?? "0 0").split(" ").map(Number);
      const over = Array.from({ length: 90 }, (_, i) => line.getPointAtLength(long * i / 89)).filter(q => q.x <= from || q.x >= to); // without the part that runs behind a plate
      return print.filter(w => over.some(q => q.x + o.x > w.r.left - 3 && q.x + o.x < w.r.right + 3 && q.y + o.y > w.r.top + 2 && q.y + o.y < w.r.bottom - 2)).map(w => `the cable ${g.getAttribute("data-cord")} covers "${w.text}"`);
    });
    const tags = [...s.querySelectorAll("[data-tag]")].map(e => e.getBoundingClientRect()), hidden = tags.flatMap((a, i) => [
      ...(a.right > o.right || a.left < o.left ? ["a name tag sticks out"] : []),
      ...tags.slice(i + 1).filter(b => a.left < b.right && b.left < a.right && a.top < b.bottom - 1 && b.top < a.bottom - 1).map(() => "two name tags overlap"),
    ]);
    // words that are cut off, or that are written over other words, over a cord or over something that moves
    const seen = (e: Element) => getComputedStyle(e).opacity !== "0";
    const meet = (a: DOMRect, b: DOMRect) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 2 && b.top < a.bottom - 2;
    const words = [...s.querySelectorAll<HTMLElement>("[data-words]")].filter(seen).map(e => ({ e, text: e.innerText, r: written(e) })), items = [...s.querySelectorAll<HTMLElement>("[data-item]")].filter(seen).map(e => ({ e, text: e.innerText, r: e.getBoundingClientRect() }));
    const covered = [
      ...[...words, ...items].filter(({ e }) => e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1).map(w => `"${w.text}" is cut off`),
      ...words.flatMap((a, i) => words.slice(i + 1).filter(b => meet(a.r, b.r)).map(b => `"${a.text}" and "${b.text}" overlap`)),
      ...items.flatMap((a, i) => items.slice(i + 1).filter(b => meet(a.r, b.r)).map(b => `"${a.text}" and "${b.text}" overlap`)),
      ...[...s.querySelectorAll("[data-pipe] path:first-of-type")].flatMap(p => { const line = p as SVGPathElement, at = line.ownerSVGElement!.getBoundingClientRect(), long = line.getTotalLength(), over = Array.from({ length: 60 }, (_, i) => line.getPointAtLength(long * i / 59)); return words.filter(w => over.some(q => q.x + at.x > w.r.left - 2 && q.x + at.x < w.r.right + 2 && q.y + at.y > w.r.top + 2 && q.y + at.y < w.r.bottom - 2)).map(w => `a cord runs through "${w.text}"`); }),
    ];
    const uncovered = [...s.querySelectorAll("[data-uncovered]")].map(e => getComputedStyle(e).clipPath);
    return { text: JSON.stringify([parts, placed, uncovered, cables.map(c => [c.name, c.at])]), loose: cables.filter(c => !c.lands || !c.leaves).map(c => c.name), unclear: [...new Set([...crossed, ...overprinted, ...hidden, ...covered])] };
  }, diagram);
  type Given = (string | [string, string])[]; // the texts of the options, or the pairs
  const solution = (q: Question): Given => q.kind === "connect" ? q.pairs : q.options.filter(o => o.correct).map(o => o.text);
  // different wrong answers
  function mistakes(q: Question): Given[] {
    if (q.kind === "connect") return q.pairs.flatMap(([l, r], i) => q.right.filter(x => x !== r).map(x => q.pairs.map((p, j): [string, string] => i === j ? [l, x] : p)));
    const wrong = q.options.filter(o => !o.correct).map(o => [o.text]), right = solution(q);
    return right.length > 1 ? [...wrong, right.slice(1)] : wrong;
  }
  async function give(q: Question, answer: Given) {
    const b = box(q), named = (kind: string, text: string) => b.locator(`[data-${kind}${kind === "option" ? "" : "][data-text"}=${JSON.stringify(text)}]`);
    if (q.kind === "connect") for (const [l, r] of answer) { await named("left", l).click(); await named("right", r).click(); }
    else if (solution(q).length === 1) return named("option", answer[0] as string).click();
    else for (const o of q.options) if ((await named("option", o.text).getAttribute("aria-pressed") === "true") !== answer.includes(o.text)) await named("option", o.text).click();
    await b.getByRole("button", { name: "Check answer" }).click();
  }
  const added = new Set<string>();
  const t: Stage = {
    expect,
    failing: false,
    async whileFailing(address, then) {
      t.failing = true;
      await page.route(address, r => r.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "no space left on device" }) }));
      try { await then(); } finally { await page.unroute(address); t.failing = false; }
    },
    async drawers(passed) {
      const all = await page.locator("[data-group]").evaluateAll(e => (e as HTMLDetailsElement[]).map(d => ({ name: d.dataset.group!, open: d.open, count: d.querySelector("summary em")!.textContent, whole: /^(\d+) of \1 /.test(d.querySelector("summary em")!.textContent!) })));
      const shown = await page.locator("[data-score]").evaluateAll(e => (e as HTMLElement[]).map(l => ({ name: l.dataset.score!, count: l.querySelector("em")!.textContent })));
      expect(JSON.stringify(shown) === JSON.stringify(all.map(({ name, count }) => ({ name, count }))), "the display and the drawers say the same", JSON.stringify([shown, all]));
      if (!all.length) return;
      expect(all.length > 1 && all.every(d => d.open !== d.whole), "a drawer is open as long as its function is not finished", JSON.stringify(all));
      if (passed) expect(all.every(d => d.whole), "every function is finished", JSON.stringify(all));
      const closed = all.find(d => !d.open), drawer = page.locator(`[data-group="${closed?.name}"]`);
      if (!closed) return;
      await drawer.locator("summary").press("Enter");
      expect(await drawer.locator("[data-test]:visible").count() === parseInt(closed.count!), "a closed drawer can be opened, and holds its tests", closed.name);
      await drawer.locator("summary").press("Enter");
    },
    status: async () => await article.getAttribute("data-status") ?? "",
    paste: text => t.put([{ path: "", content: text }]),
    async code(starting, answer, base = []) {
      const theirs = starting.filter(f => f.editable), given = new Set(starting.map(f => f.path));
      for (const f of [...answer, ...base]) if (!given.has(f.path)) added.add(f.path);
      const from = (path: string) => (answer.find(f => f.path === path) ?? base.find(f => f.path === path))?.content;
      // a file that an earlier answer added cannot be removed, so it is emptied
      await t.put([...theirs.map(f => ({ path: f.path, content: from(f.path) ?? f.content })), ...[...added].map(path => ({ path, content: from(path) ?? "\n" }))]);
    },
    put(files, where = page.locator("body")) {
      return clipboard = clipboard.catch(() => {}).then(async () => {
        for (const f of files) {
          const tab = where.locator('[role="tab"]').filter({ hasText: new RegExp(`^${f.path.replace(/[.]/g, "\\.")}`) }).first(), add = where.getByRole("button", { name: "Add file" });
          if (f.path && !await tab.count() && await add.count()) {
            await add.click();
            await where.getByRole("textbox", { name: "Path of the new file" }).fill(f.path);
            await where.getByRole("button", { name: "Add", exact: true }).click();
          }
          if (f.path && await where.getByRole("tab").count()) await tab.click();
          await page.evaluate(x => navigator.clipboard.writeText(x), f.content);
          await where.locator(".cm-content").first().click();
          await page.keyboard.press("ControlOrMeta+a");
          await page.keyboard.press("ControlOrMeta+v");
        }
      });
    },
    // the editor only draws the lines that are in sight, so the whole text is copied out of it
    async written(where = page.locator("body")) {
      let text = "";
      await (clipboard = clipboard.catch(() => {}).then(async () => {
        await page.evaluate(() => navigator.clipboard.writeText(""));
        await where.locator(".cm-content").first().click();
        await page.keyboard.press("ControlOrMeta+a");
        await page.keyboard.press("ControlOrMeta+c");
        text = await page.evaluate(() => navigator.clipboard.readText());
      }));
      return text;
    },
    async use(program, { args, typed }) {
      const button = program.locator("[data-action=run]"), screen = program.locator(".console .output pre");
      if (args) await program.getByRole("textbox", { name: "Arguments" }).fill(join(args));
      await button.click();
      expect(await button.innerText() === "Stop" || await program.locator(".console").count() > 0, "a program that was started can be stopped"); // unless it is over at once, as when it does not build
      if (typed !== undefined) {
        // a program that reads nothing can be over before there is anything to type into
        const line = program.getByRole("textbox", { name: "Type into the program" }).and(page.locator(":not([readonly])")), ended = button.filter({ hasText: "Run" });
        await line.or(ended).first().waitFor({ timeout: 60_000 });
        if (typed || await line.count()) {
          for (const text of typed.split("\n").slice(0, -1)) { await line.fill(text); await line.press("Enter"); }
          await program.getByRole("button", { name: "End input" }).click({ timeout: typed ? undefined : 1000 }).catch(e => { if (typed) throw e; });
        }
      }
      await button.filter({ hasText: "Run" }).waitFor({ timeout: 60_000 });
      return await screen.count() ? screen.innerText() : "";
    },
    async answer(q, right) {
      const b = box(q), before = Number(await b.getAttribute("data-tries")), said = (await b.locator(".result").innerText()).trim();
      expect(before > 0 || await b.getAttribute("data-over") !== null || !said, `${q.id}: nothing is said before the first try`, said);
      await give(q, right ? solution(q) : mistakes(q)[before]);
      await (right ? b.and(page.locator("[data-over=right]")) : b.and(page.locator(`[data-tries="${before + 1}"]`))).waitFor({ timeout: 10_000 }).catch(() => {});
      expect(await b.getAttribute("data-correct") === String(right), `${q.id}: a ${right ? "right" : "wrong"} answer is marked ${right ? "right" : "wrong"}`);
      if (!right) expect(!await b.locator(".right, .because").count() && await b.getAttribute("data-over") === null, `${q.id}: a wrong answer does not give the right one away`);
    },
    async reveal(q) {
      const b = box(q), offer = b.getByRole("button", { name: "Show me the answer" }), enough = q.kind === "choice" && q.options.length === 2 ? 1 : 2;
      for (let i = Number(await b.getAttribute("data-tries")); i < enough; i++) {
        expect(!await offer.count(), `${q.id}: the answer is not offered after ${i} wrong`);
        await t.answer(q, false);
      }
      await offer.click();
      await b.and(page.locator("[data-over=shown]")).waitFor();
      const shown = q.kind === "connect" ? await b.locator(".joined li").count() : await b.locator(".right").count();
      expect(shown === solution(q).length, `${q.id}: the answer is shown when asked for`, `${shown} parts`);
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
      // Faster than the picture can follow, and every step twice, there and back. What leaves must look the same until it is gone.
      const drawn = stepper.locator(".drawing svg *"), parts = await drawn.count();
      const changed = await stepper.evaluate(async (s, steps) => {
        const press = (name: string) => [...s.querySelectorAll("button")].find(b => b.textContent.trim() === name)?.click(), changed: string[] = [];
        const there = () => new Map([...s.querySelectorAll<HTMLElement>("[data-block]:not(.none), [data-slot]:not(.none), [data-frame]:not(.none)")].map(e => [e, e.textContent]));
        for (const [on, off] of [["Next", "Back"], ["Back", "Next"]]) for (let i = 1; i < steps; i++) for (const name of [on, off, on]) {
          const was = there();
          press(name);
          await new Promise(r => setTimeout(r, 90));
          for (const [e, text] of was) if (e.classList.contains("none") && e.textContent !== text) changed.push(`${text} turned into ${e.textContent}`);
        }
        return changed;
      }, steps);
      await settle();
      expect(!changed.length, "what leaves the picture keeps its look until it is gone", changed.join("\n"));
      expect((await picture(diagram)).text === seen[0].text && await drawn.count() === parts, "stepping quickly ends at the same picture", `${parts} parts before, ${await drawn.count()} after`);
    },
  };
  return t;
}
