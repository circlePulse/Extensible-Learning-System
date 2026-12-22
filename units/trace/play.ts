import type { Player } from "../../engine/play.ts";

const play: Player = async (page, unit, t) => {
  await t.stepThrough(unit.diagram.steps.length);
  const last = unit.diagram.steps.at(-1);
  if (unit.outcome?.builds === false) {
    await page.getByRole("button", { name: "Show the compiler's message" }).click();
    await page.locator(".answer .diagnostics").waitFor();
    t.expect((await page.locator(".answer").innerText()).includes(unit.outcome.errorCode ?? "Compiler error"), "the learner sees the compiler's own message");
  }
  await page.locator('input[type="range"]').fill(String(unit.diagram.steps.length - 1));
  if (last.output) t.expect((await page.locator(".out").innerText()).includes((last.output ?? "").trim()), "the last step shows the program's output");
  t.expect(await page.locator(".listing .on").count() === 1, "one line of code is highlighted");
};
export default play;
