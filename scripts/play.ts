import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { serve } from "@hono/node-server";
import { chromium } from "playwright-core";
import { allUnits, findCourses, isBroken, loadCourse } from "../engine/load.ts";
import { stage, type Player } from "../engine/play.ts";
import { endOnSignals } from "../engine/process.ts";
import { root } from "../engine/registry.ts";
import { createApp } from "../engine/server.ts";
import { openStorage } from "../engine/storage.ts";

endOnSignals();
// npm run play -- path/to/course [unit ...]
// Opens the built app in a real browser and plays every unit from start to end, with right and wrong answers.
const [given, ...only] = process.argv.slice(2);
const freePort = () => new Promise<number>(resolve => { const s = createServer().listen(0, "127.0.0.1", () => { const { port } = s.address() as AddressInfo; s.close(() => resolve(port)); }); });
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: "chrome" });
let bad = 0, total = 0;
const expect = (ok: boolean, what: string, detail = "") => { total++; if (!ok) bad++; if (!ok || process.env.VERBOSE) console.log(`    ${ok ? "✓" : "✗"} ${what}${ok || !detail ? "" : `\n        ${detail.replaceAll("\n", "\n        ")}`}`); };

for (const folder of findCourses(given ? [given] : [])) {
  const loaded = loadCourse(folder);
  if (isBroken(loaded)) { console.log(loaded.errors.join("\n")); process.exit(1); }
  const units = allUnits(loaded.course).filter(u => !only.length || only.includes(u.id));
  // each lane is a separate learner, so the units can be played side by side
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(3, units.length) }, async () => {
    const data = mkdtempSync(join(tmpdir(), "els-play-")), port = await freePort(), storage = openStorage(data);
    const server = serve({ fetch: createApp({ folders: [folder], storage, port }).fetch, port, hostname: "127.0.0.1" });
    const context = await browser.newContext({ viewport: { width: 1360, height: 900 } });
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: `http://localhost:${port}` });
    for (let u = units[next++]; u; u = units[next++]) {
      const page = await context.newPage();
      let failed = false;
      const check = (ok: boolean, what: string, detail?: string) => { failed ||= !ok; expect(ok, `${u.id}: ${what}`, detail); };
      page.on("pageerror", e => check(false, "no errors in the page", e.message));
      const t = stage(page, check);
      page.on("console", m => { if (m.type() === "error" && !t.failing) check(false, "no errors in the console", m.text()); });
      page.setDefaultTimeout(20_000);
      try {
        await page.goto(`http://localhost:${port}/#/${loaded.course.id}/unit/${u.id}`);
        await page.locator(`article[data-type="${u.type}"]`).waitFor();
        // from the top, because the button "More" of a long task comes and goes with the position
        const shown = async () => { await page.evaluate(() => scrollTo(0, 0)); await page.waitForTimeout(400); return page.locator("article .body").innerText(); }, fresh = await shown();
        if (u.optional) {
          const skip = page.locator("[data-action=skip]"), turns = async (status: string) => { await page.locator(`article[data-status=${status}]`).waitFor(); await page.waitForTimeout(100); return openStorage(data).progress(loaded.course.id)[u.id] as string | undefined ?? "new"; };
          await skip.click();
          t.expect(await turns("skipped") === "skipped" && await page.locator("nav.turn .button.main").count() === 1, "it can be skipped, and the next unit is offered");
          await page.reload(); await skip.click();
          t.expect(await turns("new") === "new" && await shown() === fresh, "skipping it can be taken back");
          if (await page.locator(".lacks").count()) { console.log(`· ${u.id} could only be skipped, because a tool that it needs is not installed here`); await page.close(); continue; }
        }
        await ((await import(pathToFileURL(join(root, "units", u.type, "play.ts")).href)).default as Player)(page, u, t);
        t.expect(await t.status() === "done", "finished at the end");
        t.expect(openStorage(data).progress(loaded.course.id)[u.id] === "done", "the progress is saved");
        await page.reload();
        const finished = await shown(), button = page.locator("[data-reset=unit] button");
        await button.click();
        await page.locator("dialog[open]").getByRole("button", { name: "Reset unit" }).click();
        await page.locator("[data-reset=unit] .undo:enabled").waitFor();
        t.expect(await shown() === fresh && await t.status() === "new", "a reset shows the unit as it was at first", `${fresh}\n---\n${await shown()}`);
        await button.click();
        await page.locator("[data-reset=unit] button:not(.undo):enabled").waitFor();
        t.expect(await shown() === finished && await t.status() === "done", "undo brings the finished unit back", `${finished}\n---\n${await shown()}`);
      } catch (e) {
        check(false, "plays to the end", (e as Error).message);
        if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `${u.id}.png`), fullPage: true });
      }
      console.log(`${!failed ? "✓" : "✗"} ${u.id}`);
      await page.close();
    }
    await context.close();
    server.close();
    storage.close();
    rmSync(data, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); // something may still be written there
  }));
}
await browser.close();
console.log(`${total - bad} of ${total} browser checks passed.`);
process.exit(bad ? 1 : 0);
