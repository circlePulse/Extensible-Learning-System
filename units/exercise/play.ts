import type { Player } from "../../engine/play.ts";

const play: Player = async (page, unit, t) => {
  // an answer only changes some of the files, so every other one goes back to how it was. Tests are tried with code that works
  const editable = unit.files.filter((f: any) => f.editable), base = unit.ownTests ? unit.solutions[0].files : [], at = (files: any[], path: string) => files.find(f => f.path === path);
  const put = (a: any) => t.put(editable.map((f: any) => at(a.files, f.path) ?? at(base, f.path) ?? f).map((f: any) => ({ path: f.path, content: f.content })));
  const check = async () => {
    await page.locator("[data-action=check]").click();
    await page.locator("[data-verdict=passed],[data-verdict=failed],[data-verdict=problem]").waitFor({ timeout: 60_000 });
    const verdict = await page.locator("[data-verdict]").getAttribute("data-verdict");
    if (verdict !== "problem") await t.drawers(verdict === "passed");
    return verdict;
  };
  t.expect(await check() === "failed", "the starting code is not accepted");
  for (const r of unit.mustReject) {
    await put(r);
    t.expect(await check() === "failed", `rejected: ${r.title}`);
    const text = await page.locator(".results").innerText();
    if (/^E\d+$/.test(r.caughtBy ?? "")) t.expect(text.includes(r.caughtBy), `the learner sees ${r.caughtBy}`, text);
    t.expect(await t.status() !== "done", "not finished after a wrong answer");
    for (const v of unit.ownTests?.versions ?? []) t.expect(!text.includes(v.title) && !text.includes(v.why), "what is wrong with a version is not given away", text);
  }
  const [first] = unit.solutions;
  await put(first);
  await page.waitForTimeout(900);
  await page.reload();
  await page.locator(".cm-content").waitFor();
  t.expect(await t.written() === (at(first.files, editable[0].path) ?? editable[0]).content, "unfinished code survives a reload");
  for (const tool of unit.tools ?? []) {
    await page.locator(`[data-action=${tool}]`).click();
    await page.locator("[data-verdict=helped]").waitFor({ timeout: 60_000 });
    t.expect(await t.status() !== "done", `the button for "${tool}" does not finish the unit`);
  }
  for (const s of unit.solutions) {
    await put(s);
    t.expect(await check() === "passed", `accepted: ${s.title}`, await page.locator(".results").innerText());
  }
  // a result belongs to the code that was sent, also when the code changes while it is being checked
  for (const [sent, then] of [[unit.mustReject[0], first], [first, unit.mustReject[0]]]) {
    await put(sent);
    await page.locator("[data-action=check]").click();
    await put(then);
    await page.locator("[data-verdict=passed],[data-verdict=failed]").waitFor({ timeout: 60_000 });
    t.expect((await page.locator(".results").innerText()).includes("You changed the code since this result"), `a result is marked as old when the code changed during the check: ${sent.title}`);
  }
  await page.locator(".solutions").waitFor();
  if (unit.ownTests) t.expect(await page.getByText(/^(Right|Broken) version \d+: /).count() === unit.ownTests.versions.length, "the versions are explained afterwards");
  t.expect(await page.locator(".solutions details").count() === unit.solutions.length, "the solutions are shown afterwards");
  for (const q of unit.followUp) { await t.reveal(q); await page.locator(`[data-question="${q.id}"]`).getByRole("button", { name: "Try it yourself" }).click(); await t.answer(q, true); }
};
export default play;
