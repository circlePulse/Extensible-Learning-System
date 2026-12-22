import type { Player } from "../../engine/play.ts";

const play: Player = async (page, unit, t) => {
  const main = unit.files.find((f: any) => f.editable).path;
  await page.getByRole("button", { name: "Start project" }).click();
  await page.locator(".cm-content").waitFor();
  const check = async (id: string) => {
    await page.locator(`[data-milestone="${id}"]`).click();
    await page.locator("[data-action=check]").click();
    await page.locator("[data-verdict=busy]").waitFor({ timeout: 5000 }).catch(() => {});
    await page.locator("[data-verdict=passed],[data-verdict=failed],[data-verdict=problem]").waitFor({ timeout: 60_000 });
    return page.locator("[data-verdict]").getAttribute("data-verdict");
  };
  for (const m of unit.milestones) for (const r of m.mustReject) {
    await t.paste(r.files.find((f: any) => f.path === main).content);
    t.expect(await check(m.id) === "failed", `${m.id} rejected: ${r.title}`);
  }
  for (const s of unit.solutions) {
    await t.paste(s.files.find((f: any) => f.path === main).content);
    for (const [i, m] of unit.milestones.entries()) {
      if (s === unit.solutions[0]) t.expect(await t.status() !== "done", `not finished before milestone ${i + 1}`);
      t.expect(await check(m.id) === "passed", `${m.id} accepted: ${s.title}`, await page.locator(".results").innerText());
      t.expect(await page.locator(`[data-milestone="${m.id}"]`).getAttribute("data-done") === "true", `${m.id} is marked as reached`);
    }
  }
  // code that cannot be saved must not be judged by the older version in the folder
  await t.whileFailing("**/save", async () => {
    await t.paste(unit.milestones[0].mustReject[0].files.find((f: any) => f.path === main).content);
    await page.locator("[data-action=check]").click();
    await page.getByText("no space left on device").first().waitFor();
    await page.waitForTimeout(1500);
    t.expect((await page.locator(".results").innerText()).includes("You changed the code since this result"), "no new result when the code could not be saved");
  });
  await t.paste(unit.solutions[0].files.find((f: any) => f.path === main).content);
  if (unit.run) {
    await page.locator("[data-action=run]").click();
    await page.locator("[data-verdict=ran]").waitFor({ timeout: 60_000 });
    t.expect(await page.locator(".results .output").count() === 1, "running it shows the output");
  }
};
export default play;
