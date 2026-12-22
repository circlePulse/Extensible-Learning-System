import type { Player } from "../../engine/play.ts";

const play: Player = async (page, unit, t) => {
  const main = unit.files.find((f: any) => f.editable).path;
  const check = async () => {
    await page.locator("[data-action=check]").click();
    await page.locator("[data-verdict=passed],[data-verdict=failed],[data-verdict=problem]").waitFor({ timeout: 60_000 });
    return page.locator("[data-verdict]").getAttribute("data-verdict");
  };
  t.expect(await check() === "failed", "the starting code is not accepted");
  for (const r of unit.mustReject) {
    await t.paste(r.files.find((f: any) => f.path === main).content);
    t.expect(await check() === "failed", `rejected: ${r.title}`);
    const text = await page.locator(".results").innerText();
    if (/^E\d+$/.test(r.caughtBy ?? "")) t.expect(text.includes(r.caughtBy), `the learner sees ${r.caughtBy}`, text);
    t.expect(await t.status() !== "done", "not finished after a wrong answer");
  }
  const [first] = unit.solutions;
  await t.paste(first.files.find((f: any) => f.path === main).content);
  await page.waitForTimeout(900);
  await page.reload();
  await page.locator(".cm-content").waitFor();
  t.expect((await page.locator(".cm-content").innerText()).replace(/\s+/g, "") === first.files[0].content.replace(/\s+/g, ""), "unfinished code survives a reload");
  for (const s of unit.solutions) {
    await t.paste(s.files.find((f: any) => f.path === main).content);
    t.expect(await check() === "passed", `accepted: ${s.title}`, await page.locator(".results").innerText());
  }
  // a result belongs to the code that was sent, also when the code changes while it is being checked
  for (const [sent, then] of [[unit.mustReject[0], first], [first, unit.mustReject[0]]]) {
    const code = (a: any) => a.files.find((f: any) => f.path === main).content;
    await t.paste(code(sent));
    await page.locator("[data-action=check]").click();
    await t.paste(code(then));
    await page.locator("[data-verdict=passed],[data-verdict=failed]").waitFor({ timeout: 60_000 });
    t.expect((await page.locator(".results").innerText()).includes("You changed the code since this result"), `a result is marked as old when the code changed during the check: ${sent.title}`);
  }
  await page.locator(".solutions").waitFor();
  t.expect(await page.locator(".solutions details").count() === unit.solutions.length, "the solutions are shown afterwards");
  for (const q of unit.followUp) { await t.reveal(q); await page.locator(`[data-question="${q.id}"]`).getByRole("button", { name: "Try it yourself" }).click(); await t.answer(q, true); }
};
export default play;
