import type { Player } from "../../engine/play.ts";

const play: Player = async (page, unit, t) => {
  for (const q of unit.questions) await t.answer(q, false);
  t.expect(await t.status() !== "done", "a round of wrong answers does not finish the quiz");
  await page.reload();
  await page.getByRole("button", { name: "New round" }).waitFor();
  t.expect((await page.locator(".score").innerText()).startsWith("0 of"), "the score survives a reload");
  for (const q of unit.questions) await t.reveal(q);
  t.expect((await page.locator(".score").innerText()).startsWith("0 of") && await t.status() !== "done", "an answer that was shown does not count");
  await page.getByRole("button", { name: "New round" }).click();
  for (const [i, q] of unit.questions.entries()) {
    t.expect(await t.status() !== "done", `not finished with ${i} of ${unit.questions.length} answered`);
    await t.answer(q, true);
  }
};
export default play;
