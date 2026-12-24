import type { Player } from "../../engine/play.ts";

const play: Player = async (page, unit, t) => {
  const editable = unit.files.filter((f: any) => f.editable), at = (files: any[], path: string) => files.find(f => f.path === path);
  // a wrong answer to a later milestone, about tests, comes with code that works
  const put = (a: any, base: any[] = []) => t.put(editable.map((f: any) => at(a.files, f.path) ?? at(base, f.path) ?? f).map((f: any) => ({ path: f.path, content: f.content })));
  await page.getByRole("button", { name: "Start project" }).click();
  await page.locator(".cm-content").waitFor();
  const check = async (id: string) => {
    await page.locator(`[data-milestone="${id}"]`).click();
    await page.locator("[data-action=check]").click();
    await page.locator("[data-verdict=busy]").waitFor({ timeout: 5000 }).catch(() => {});
    await page.locator("[data-verdict=passed],[data-verdict=failed],[data-verdict=problem]").waitFor({ timeout: 60_000 });
    const verdict = await page.locator("[data-verdict]").getAttribute("data-verdict");
    if (verdict !== "problem") await t.drawers(verdict === "passed");
    return verdict;
  };
  for (const m of unit.milestones) for (const r of m.mustReject) {
    await put(r, m.ownTests ? unit.solutions[0].files : []);
    t.expect(await check(m.id) === "failed", `${m.id} rejected: ${r.title}`);
  }
  for (const s of unit.solutions) {
    await put(s);
    for (const [i, m] of unit.milestones.entries()) {
      if (s === unit.solutions[0]) t.expect(await t.status() !== "done", `not finished before milestone ${i + 1}`);
      t.expect(await check(m.id) === "passed", `${m.id} accepted: ${s.title}`, await page.locator(".results").innerText());
      t.expect(await page.locator(`[data-milestone="${m.id}"]`).getAttribute("data-done") === "true", `${m.id} is marked as reached`);
    }
  }
  // code that cannot be saved must not be judged by the older version in the folder
  await t.whileFailing("**/save", async () => {
    await put(unit.milestones[0].mustReject[0]);
    await page.locator("[data-action=check]").click();
    await page.getByText("no space left on device").first().waitFor();
    await page.waitForTimeout(1500);
    t.expect((await page.locator(".results").innerText()).includes("You changed the code since this result"), "no new result when the code could not be saved");
  });
  await put(unit.solutions[0]);
  for (const tool of unit.tools ?? []) {
    await page.locator(`[data-action=${tool}]`).click();
    await page.locator("[data-verdict=helped]").waitFor({ timeout: 60_000 });
  }
  if (unit.run) {
    const screen = await t.use(page.locator("article .two"), { args: unit.run.args ?? [], typed: unit.run.stdin ?? "" });
    t.expect(!!screen.trim() && !screen.includes("It printed nothing") && await page.locator("[data-verdict=ran] .console").count() === 1, "running it shows the output", screen);
  }
};
export default play;
