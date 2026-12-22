import type { Player } from "../../engine/play.ts";

const play: Player = async (page, unit, t) => {
  for (const [i, b] of unit.blocks.entries()) {
    if (b.type !== "code" || !b.actions.includes("run")) continue;
    const block = page.locator(`[data-block="${i}"]`);
    await block.getByRole("button", { name: "Run" }).click();
    await block.locator(".ran").waitFor();
    const text = await block.locator(".ran").innerText();
    t.expect(b.outcome.builds ? text.includes(b.outcome.stdout.trim()) : text.includes(b.outcome.errorCode), `block ${i + 1}: running it shows the promised result`, text);
  }
  const diagram = unit.blocks.find((b: any) => b.type === "diagram");
  if (diagram) await t.stepThrough(diagram.diagram.steps.length);
  if (!unit.blocks.some((b: any) => b.type === "check")) {
    await page.getByRole("button", { name: "Mark as read" }).click();
    await page.locator("article[data-status=done]").waitFor();
  }
  const questions = unit.blocks.filter((b: any) => b.type === "check").map((b: any) => b.question);
  for (const q of questions) {
    t.expect(await t.status() !== "done", "not finished while a check is open");
    await t.answer(q, false);
    await page.locator(`[data-question="${q.id}"]`).getByRole("button", { name: "Try again" }).click();
    await t.answer(q, true);
  }
};
export default play;
