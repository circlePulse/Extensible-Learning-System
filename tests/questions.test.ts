// A wrong answer never gives the right one away, and progress from before this rule still counts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createApp } from "../engine/server.ts";
import { openStorage } from "../engine/storage.ts";
import { course, onDisk, temp } from "./helpers.ts";

const headers = { host: "localhost:4999", "x-els": "1", "content-type": "application/json" };
const pick = (id: string) => ({ id, ask: "Which?", options: [{ text: "red", correct: true, why: "SECRET red" }, { text: "green", why: "SECRET green" }, { text: "blue", why: "SECRET blue" }] });
const some = { id: "some", ask: "Which two?", options: [{ text: "one", correct: true, why: "SECRET one" }, { text: "two", correct: true, why: "SECRET two" }, { text: "six", why: "SECRET six" }] };
const join = { id: "join", kind: "connect", ask: "Join", left: ["1", "2", "3"], right: ["x", "y", "z"], pairs: [["1", "y"], ["2", "x"], ["3", "z"]], why: "SECRET join" };
const two = { id: "two", ask: "Yes?", options: [{ text: "yes", correct: true, why: "SECRET yes" }, { text: "no", why: "SECRET no" }] };

function start() {
  const c = course();
  c.modules[0].units.push(
    { id: "lesson", type: "lesson", title: "Lesson", blocks: [pick("pick"), some, join, two].map(question => ({ type: "check", question })) },
    { id: "test", type: "quiz", title: "Test", passAt: 0.5, questions: [pick("a"), pick("b")] },
    { id: "guess", type: "predict", title: "Guess", code: "fn main() { println!(\"SECRET\"); }", question: pick("g"), outcome: { builds: true, stdout: "SECRET\n" }, explain: "SECRET reason" },
  );
  const storage = openStorage(temp("data")), app = createApp({ folders: [onDisk(c).folder], storage, port: 4999 });
  const send = async (path: string, body?: unknown) => {
    const r = await app.request(`http://localhost:4999/api/courses/demo/units/${path}`, { method: body ? "POST" : "GET", headers, body: body ? JSON.stringify(body) : undefined }), text = await r.text();
    return { code: r.status, text, ...JSON.parse(text) };
  };
  return {
    storage, view: async (unit: string) => (await send(unit)).view, page: (unit: string) => send(unit),
    answer: (unit: string, question: string, more: object) => send(`${unit}/answer`, { question, ...more }), reveal: (unit: string, question: string, more = {}) => send(`${unit}/reveal`, { question, ...more }), send,
  };
}
const hidden = (r: { text: string }, what: string) => assert.doesNotMatch(r.text, /SECRET|"grade"|"correct"/, what);

test("the answer is kept back until the learner asks for it, after two different wrong answers", async () => {
  const s = start();
  assert.equal((await s.reveal("lesson", "pick")).code, 500, "asking at once is refused");
  let r = await s.answer("lesson", "pick", { options: [1] });
  hidden(r, "first wrong answer"); assert.equal(r.result.may, false);
  r = await s.answer("lesson", "pick", { options: [1] });
  assert.equal(r.result.may, false, "the same wrong answer twice is one try");
  r = await s.answer("lesson", "pick", { options: [2] });
  hidden(r, "second wrong answer"); assert.equal(r.result.may, true);
  assert.equal((await s.view("lesson")).answered.pick.wrong.length, 2, "the count survives a reload");
  hidden({ text: JSON.stringify((await s.view("lesson")).answered) }, "after a reload");
  r = await s.reveal("lesson", "pick");
  assert.equal(r.result.over.how, "shown"); assert.match(r.text, /SECRET red/);
  // and again, now that the answer is known
  r = await s.answer("lesson", "pick", { options: [2] });
  hidden(r, "a new go"); assert.equal(r.result.may, true, "whoever has seen it may see it again");
  assert.deepEqual((await s.answer("lesson", "pick", { options: [0] })).result.over.alone, false);
});

test("a question with two options offers the answer after one wrong try", async () => {
  const s = start(), r = await s.answer("lesson", "two", { options: [1] });
  hidden(r, "wrong"); assert.equal(r.result.may, true);
});

test("an answer with several parts says how many of them are right, but not which", async () => {
  const s = start();
  let r = await s.answer("lesson", "some", { options: [0, 2] });
  hidden(r, "choice"); assert.deepEqual(r.result.close, { right: 1, of: 2 });
  r = await s.answer("lesson", "join", { pairs: [[0, 0], [1, 1], [2, 2]] });
  hidden(r, "connect"); assert.deepEqual(r.result.close, { right: 1, of: 3 });
  r = await s.answer("lesson", "join", { pairs: [[2, 2], [1, 0], [0, 1]] });
  assert.equal(r.result.over.how, "right"); assert.equal(r.result.over.alone, true);
});

test("a lesson is finished once every question is right or was shown", async () => {
  const s = start();
  await s.answer("lesson", "pick", { options: [1] }); await s.answer("lesson", "pick", { options: [2] });
  await s.answer("lesson", "some", { options: [0, 1] }); await s.answer("lesson", "join", { pairs: [[0, 1], [1, 0], [2, 2]] });
  assert.equal((await s.answer("lesson", "two", { options: [0] })).status, "started");
  assert.equal((await s.reveal("lesson", "pick")).status, "done");
});

test("in a quiz, neither a later try nor a shown answer counts", async () => {
  const s = start(), go = (question: string, option: number, round = 1) => s.answer("test", question, { options: [option], round });
  await go("a", 1); hidden(await go("a", 2), "quiz");
  await s.reveal("test", "a", { round: 1 });
  await go("b", 1);
  assert.equal((await go("b", 0)).status, "started", "both questions are solved, none on the first try");
  assert.equal((await s.reveal("test", "a", { round: 2 })).code, 500, "a new round starts from nothing");
  await go("a", 0, 2);
  assert.equal((await go("b", 1, 2)).status, "done", "one of two is enough here");
});

test("a wrong guess does not show what the program does", { timeout: 60_000 }, async () => {
  const s = start(), guess = (option: number) => s.send("guess/guess", { question: "g", options: [option] });
  for (const o of [1, 2]) { const r = await guess(o); hidden(r, "guess"); assert.equal(r.status, "started"); assert.equal(r.result.real, undefined); }
  const r = await s.reveal("guess", "g");
  assert.equal(r.status, "done"); assert.equal(r.result.real.explain, "SECRET reason"); assert.equal(r.result.real.report.stdout, "SECRET\n");
  assert.equal((await s.view("guess")).standing, undefined, "whoever comes back can guess afresh");
});

test("answers saved by earlier versions keep their meaning", async () => {
  const s = start(), old = (unit: string, data: object, action = "answer") => s.storage.record("demo", unit, action, data);
  // the first version saved positions, the next one saved texts. Both showed the right answer together with a wrong one.
  old("lesson", { question: "pick", options: [1], correct: false });
  old("lesson", { question: "some", chosen: ["six"], correct: false });
  old("lesson", { question: "join", chosen: [["1", "y"], ["2", "x"], ["3", "z"]], correct: true });
  const { answered } = await s.view("lesson");
  assert.deepEqual(Object.fromEntries(Object.entries(answered).map(([k, v]: any) => [k, v.over.how])), { pick: "shown", some: "shown", join: "right" });
  assert.equal((await s.answer("lesson", "two", { options: [0] })).status, "done", "old answers still finish the lesson");
  old("test", { question: "a", options: [1], correct: false, round: 1 }); old("test", { question: "b", options: [0], correct: true, round: 1 });
  const quiz = await s.view("test");
  assert.equal(quiz.answered.a.over.how, "shown"); assert.equal(quiz.answered.b.over.how, "right");
  assert.equal((await s.answer("test", "a", { options: [0], round: 1 })).result.over.how, "shown", "that round is over for this question");
});
