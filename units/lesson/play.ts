import type { Player } from "../../engine/play.ts";

const play: Player = async (page, unit, t) => {
  for (const [i, b] of unit.blocks.entries()) {
    if (b.type !== "code" || !b.actions.includes("run")) continue;
    const block = page.locator(`[data-block="${i}"]`);
    await block.getByRole("button", { name: "Run" }).click();
    await block.locator(".ran").waitFor();
    const text = await block.locator(".ran").innerText();
    t.expect(text.includes(b.outcome.builds ? b.outcome.stdout?.trim() ?? b.outcome.stderrIncludes ?? "" : b.outcome.errorCode), `block ${i + 1}: running it shows the promised result`, text);
  }
  for (const [i, b] of unit.blocks.entries()) {
    if (b.type !== "program") continue;
    const block = page.locator(`.program[data-block="${i}"]`), said = async (what: string) => { await block.locator(`[data-result="${what}"]`).waitFor({ timeout: 60_000 }); return block.locator("[data-result]").innerText(); };
    if (b.actions.includes("run")) {
      const screen = await t.use(block, b), text = await said("run"), o = b.outcome, squeeze = (s: string) => s.replace(/\s+/g, " ").trim();
      if (o.stdout && b.typed === undefined) t.expect(squeeze(screen).includes(squeeze(o.stdout)), `block ${i + 1}: running it shows the promised result`, screen);
      else for (const line of (o.stdout ?? "").split("\n")) t.expect(squeeze(screen).includes(squeeze(line)), `block ${i + 1}: the screen shows: ${line}`, screen);
      for (const line of (b.typed ?? "").split("\n").slice(0, -1)) t.expect(screen.includes(line), `block ${i + 1}: what was typed is on the screen: ${line}`, screen);
      if (!o.builds) t.expect(text.includes(o.errorCode ?? "error"), `block ${i + 1}: the learner sees the error`, text);
      else if (!o.crashes) t.expect(text.includes(`exit code ${o.exitCode ?? 0}`), `block ${i + 1}: the learner sees how it ended`, text);
    }
    if (b.actions.includes("test")) {
      await block.locator("[data-action=test]").click();
      const text = await said("test"), failed = await block.locator(".tests > li:not(.passed)").count();
      t.expect(failed === (b.failing?.length ?? 0), `block ${i + 1}: the tests end as promised`, text);
    }
    if (b.actions.includes("style")) {
      await block.locator("[data-action=style]").click();
      const text = await said("style");
      t.expect(b.advice ? b.advice.every((a: string) => text.includes(a)) : text.includes("no advice"), `block ${i + 1}: the linter says what was promised`, text);
    }
    if (b.actions.includes("watch")) {
      await block.locator("[data-action=watch]").click();
      const text = await said("watch");
      t.expect(text.includes(b.finds ?? "found no hidden mistake"), `block ${i + 1}: the slow run says what was promised`, text);
    }
    if (b.actions.includes("expand")) {
      await block.locator("[data-action=expand]").click();
      const text = (await said("expand")).replace(/\s+/g, " ");
      t.expect(b.expands.every((e: string) => text.includes(e)), `block ${i + 1}: the expanded code is shown`, text);
    }
    if (b.actions.includes("format")) {
      await block.locator("[data-action=format]").click();
      const text = await said("format");
      t.expect(text.includes(b.messy ? "Tidied up" : "tidy already"), `block ${i + 1}: the formatter does what was promised`, text);
      if (b.messy) { await block.locator("[data-action=format]").click(); await block.getByText("tidy already").waitFor(); await block.getByRole("button", { name: "Reset code" }).click(); }
    }
  }
  for (const [i, b] of unit.blocks.filter((b: any) => b.type === "diagram").entries()) {
    await t.stepThrough(b.diagram.steps.length, i);
    if (b.outcome?.builds === false) {
      const block = page.locator(".diagram").nth(i);
      await block.getByRole("button", { name: "Show the compiler's message" }).click();
      await block.locator(".answer .output").waitFor();
      t.expect((await block.locator(".answer").innerText()).includes(b.outcome.errorCode ?? "error"), `diagram ${i + 1}: the learner sees the compiler's own message`);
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
