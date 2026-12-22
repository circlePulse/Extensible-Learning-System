import type { Player } from "../../engine/play.ts";

const play: Player = async (page, unit, t) => {
  t.expect(await t.status() === "new", "not finished before a guess");
  await t.answer(unit.question, false);
  t.expect(await t.status() !== "done" && !await page.locator(".real").count(), "a wrong guess does not show what really happens");
  await t.reveal(unit.question);
  await page.locator(".real").waitFor();
  const real = await page.locator(".real").innerText();
  t.expect(unit.outcome.builds ? real.includes(unit.outcome.stdout.trim()) : real.includes(unit.outcome.errorCode), "the real result is shown", real);
  await page.getByRole("button", { name: "Try again" }).click();
  await t.answer(unit.question, true);
};
export default play;
