// The line on which a function waits for the one it called: found from the program and the steps, never guessed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { waiting } from "../runners/rust/waiting.ts";

const steps = (...all: [number | undefined, ...string[]][]) => ({ steps: all.map(([line, ...stack]) => ({ line, scene: { stack: stack.map(s => { const [frame, thread] = s.split("@"); return { frame, thread }; }) } })) });
const found = (code: string, ...all: Parameters<typeof steps>) => waiting(steps(...all), code).map(s => s.map(w => `${w.name} ${w.line}`).join(", "));

test("calls inside calls each have a line", () => {
  const code = "fn c() {\n}\nfn b() {\n    c();\n}\nfn main() {\n    b();\n}\n";
  assert.deepEqual(found(code, [6, "main"], [3, "main", "b"], [1, "main", "b", "c"], [4, "main", "b"], [7, "main"]), ["", "main 7", "main 7, b 4", "main 7", ""]);
});
const twice = "fn f(n: u8) {\n}\nfn main() {\n    // f(0)\n    let f1 = 1;\n    f(f1);\n    f(2);\n    println!();\n}\n";
test("the caller's own steps tell two calls apart", () => {
  assert.deepEqual(found(twice, [5, "main"], [1, "main", "f"], [6, "main"], [1, "main", "f"], [7, "main"]), ["", "main 6", "", "main 7", ""]);
});
test("nothing is marked when it could be either line", () => {
  assert.deepEqual(found(twice, [5, "main"], [1, "main", "f"], [8, "main"]), ["", "", ""]);
  assert.deepEqual(found(twice, [1, "main", "f"]), [""]);
});
test("a function that calls itself waits once for each call", () => {
  const code = "fn down(n: u8) {\n    if n > 0 {\n        down(n - 1);\n    }\n}\nfn main() {\n    down(2);\n}\n";
  assert.deepEqual(found(code, [1, "main", "down"], [1, "main", "down", "down"], [1, "main", "down", "down", "down"]), ["main 7", "main 7, down 3", "main 7, down 3, down 3"]);
});
test("methods, type arguments and calls over several lines are found, and names in texts and comments are not", () => {
  const code = 'struct A;\nimpl A {\n    fn go(&self) {}\n}\nfn make<T>() {}\nfn main() {\n    // make()\n    println!("make()");\n    make::<u8>();\n    A\n        .go();\n}\n';
  assert.deepEqual(found(code, [5, "main", "make"], [3, "main", "go"]), ["main 9", "main 11"]);
});
test("each thread has a stack of its own", () => {
  const code = "fn f() {\n}\nfn work() {\n    f();\n}\nfn main() {\n    work();\n}\n";
  assert.deepEqual(found(code, [1, "main@a", "work@b", "f@b"]), ["work 4"]);
});
test("a picture without a line that runs, or with a function that the program does not have, marks nothing", () => {
  assert.deepEqual(found(twice, [undefined, "main", "f"], [1, "main", "other"]), ["", ""]);
});
