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
  for (const [i, b] of unit.blocks.filter((b: any) => b.type === "diagram").entries()) {
    await t.stepThrough(b.diagram.steps.length, i);
    if (b.outcome?.builds === false) {
      const block = page.locator(".diagram").nth(i);
      await block.getByRole("button", { name: "Show the compiler's message" }).click();
      await block.locator(".answer .diagnostics").waitFor();
      t.expect((await block.locator(".answer").innerText()).includes(b.outcome.errorCode ?? "Compiler error"), `diagram ${i + 1}: the learner sees the compiler's own message`);
    }
  }
  if (!unit.blocks.some((b: any) => b.type === "check")) {
    await page.getByRole("button", { name: "Mark as read" }).click();
    await page.locator("article[data-status=done]").waitFor();
  }
  const questions = unit.blocks.filter((b: any) => b.type === "check").map((b: any) => b.question);
  for (const q of questions) {
    t.expect(await t.status() !== "done", "not finished while a check is open");
    await t.answer(q, false);
    t.expect(await t.status() !== "done", "not finished after a wrong answer");
    await page.reload(); // the count of wrong answers survives this
    await t.reveal(q);
    await page.locator(`[data-question="${q.id}"]`).getByRole("button", { name: "Try it yourself" }).click();
    await t.answer(q, true);
  }
};
export default play;
