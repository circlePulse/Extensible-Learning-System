// Pictures that tell a lie about their program, and once got past the check, each beside the truth. A lie has to be refused, or
// at least be listed for the author ("open"). The truth has to pass.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { checkDiagram } from "../engine/check-diagram.ts";
import { duration, same } from "../runners/rust/heard.ts";
import { lanes, places, said, type Picture } from "./pictures.ts";

const jobs: (() => Promise<void>)[] = [];
const wrong: string[] = [];
const check = (what: string, code: string, d: Picture, ok: (r: { wrong: string[]; unsure: string[] }) => boolean) => jobs.push(async () => { const r = await said(d, code); if (!ok(r)) wrong.push(`${what}: ${JSON.stringify(r)}`); });
const words = (u: string) => u.startsWith("the words ");
const truth = (what: string, code: string, d: Picture) => check(`true, ${what}`, code, d, r => !r.wrong.length && r.unsure.every(words));
const lie = (what: string, code: string, d: Picture, why: RegExp) => check(`false, ${what}`, code, d, r => why.test(r.wrong.join("\n")));
const open = (what: string, code: string, d: Picture, why: RegExp) => check(`open, ${what}`, code, d, r => !r.wrong.length && why.test(r.unsure.join("\n")));
// a true picture passes every time, and not only when the threads happen to be quick
async function finish() { const left = jobs.splice(0); await Promise.all([1, 2, 3, 4].map(async () => { for (let j; (j = left.shift());) await j(); })); assert.deepEqual(wrong.splice(0), []); }
after(() => assert.equal(jobs.length, 0));

const U = "use std::sync::*;\nuse std::thread;\nuse std::time::Duration;\n"; // 3 lines
const nap = (ms: number) => `thread::sleep(Duration::from_millis(${ms}));`;

test("whoever sleeps longer comes later", async () => {
  const code = (a: number, b: number) => `${U}fn main() {\n    let a = thread::spawn(|| {\n        ${nap(a)}\n        println!("a");\n    });\n    let b = thread::spawn(|| {\n        ${nap(b)}\n        println!("b");\n    });\n    a.join().unwrap();\n    b.join().unwrap();\n}\n`;
  const events = "0 a start @5 by=main\n1 b start @9 by=main\n2 main wait @13 for=a\n3 a wait @6 until=5\n4 b wait @10 until=7\n6 a end\n6.5 main wait @14 for=b\n8 b end\n9 main end", out = { 6: "a\n", 8: "a\nb\n" };
  truth("a wakes first", code(100, 300), lanes("main a b", events, { out }));
  lie("a sleeps 900 ms and still wakes first", code(900, 100), lanes("main a b", events, { out }), /"a" goes on before .*, but in the program that comes 800 ms later/);
  lie("the words say another time", code(100, 300), lanes("main a b", events.replace("until=5", 'until=5 text="800 ms"'), { out }), /waits for 100 ms, and the words say "800 ms"/);
  truth("the words say the right time", code(100, 300), lanes("main a b", events.replace("until=5", 'until=5 text="0.1 s"'), { out }));
  const clock = (from: number, over: number) => lanes("main a b", `0 a start @5 by=main\n${from} b start @9 by=main\n${from} a wait @6 until=${from + 100}\n${from} b wait @10 until=${from + 200}\n${from} main wait @13 for=a\n${over} a end\n${over} main wait @14 for=b\n${over + 100} b end\n${over + 100} main end`, { clock: "ms", out: { [over]: "a\n", [over + 100]: "a\nb\n" } });
  truth("on a clock", code(100, 200), clock(0, 100));
  lie("on a clock, one starts late for no reason", code(100, 200), clock(850, 950), /at 850 ms in the picture, but the program gets there after 0 ms/);
  lie("on a clock, the end comes half an hour late", code(100, 200), lanes("main a b", "0 a start @5 by=main\n0 b start @9 by=main\n0 a wait @6 until=100\n0 b wait @10 until=200\n0 main wait @13 for=a\n1800000 a end\n1800000 main wait @14 for=b\n1800001 b end\n1800002 main end", { clock: "ms", out: { 1800000: "a\n", 1800001: "a\nb\n" } }), /but the program gets there after 100 ms/);
  const one = `${U}fn main() {\n    ${nap(300)}\n}\n`;
  lie("a clock that counts in minutes", one, lanes("main", "0 main wait @5 until=5\n5 main end", { clock: "minutes" }), /sleeps for 300 ms on line 5, not 300000 ms/);
  open("a clock that counts in something else", one, lanes("main", "0 main wait @5 until=5\n5 main end", { clock: "ticks" }), /"ticks" is no unit of time/);
  const lock = `${U}static KEY: Mutex<u32> = Mutex::new(0);\nfn main() {\n    let a = thread::spawn(|| {\n        ${nap(300)}\n        *KEY.lock().unwrap() += 1;\n    });\n    let b = thread::spawn(|| {\n        *KEY.lock().unwrap() += 1;\n    });\n    a.join().unwrap();\n    b.join().unwrap();\n}\n`;
  const first = (x: string, y: string) => lanes("main a b", `0 a start @6 by=main\n1 b start @10 by=main\n1.5 main wait @13 for=a\n2 ${x} thing=key\n3 ${x.slice(0, 1)} give thing=key\n4 ${x.slice(0, 1)} end\n5 ${y} thing=key\n6 ${y.slice(0, 1)} give thing=key\n7 ${y.slice(0, 1)} end\n9 main wait @14 for=b\n10 main end`, { things: "key", leavesOut: ["sleep"] });
  truth("the one who sleeps gets the lock last", lock, first("b take @11", "a take @8"));
  lie("the one who sleeps gets the lock first, and the sleep is left out", lock, first("a take @8", "b take @11"), /but in the program that comes 300 ms later/);
  truth("the time that a program measures", `${U}use std::time::Instant;\nfn main() {\n    let t = Instant::now();\n    ${nap(300)}\n    println!("{}", t.elapsed().as_millis() >= 300);\n}\n`, lanes("main", "0 main wait @7 until=300\n300 main end", { clock: "ms", out: { 300: "true\n" } }));
  truth("a thread that computes for a long time", `${U}fn main() {\n    let a = thread::spawn(|| {\n        let t = std::time::Instant::now();\n        while t.elapsed().as_millis() < 2200 {}\n        println!("a");\n    });\n    a.join().unwrap();\n}\n`, lanes("main a", "0 a start @5 by=main\n1 main wait @10 for=a\n2 a end\n3 main end", { out: { 2: "a\n" } }));
  await finish();
});

test("what a thread prints can be shown until it does something else", async () => {
  const code = `use std::thread;\nfn main() {\n    let h = thread::spawn(|| {\n        println!("a");\n    });\n    println!("main");\n    h.join().unwrap();\n}\n`, events = "0 a start @3 by=main\n1 main wait @7 for=a\n2 a end\n3 main end";
  for (let i = 0; i < 6; i++) { truth("main is first", code, lanes("main a", events, { out: { 1: "main\na\n" } })); truth("a is first", code, lanes("main a", events, { out: { 1: "a\nmain\n" } })); }
  truth("a prints when it ends", code, lanes("main a", events, { out: { 1: "main\n", 2: "main\na\n" } }));
  truth("a prints at once", code, lanes("main a", events, { out: { 0: "a\n", 1: "a\nmain\n" } }));
  lie("main waits, but has not printed", code, lanes("main a", events, { out: { 2: "main\na\n" } }), /step 2 shows the output "", but by then the program has printed "main/);
  lie("a is over, but has not printed", code, lanes("main a", events, { out: { 1: "main\n", 3: "main\na\n" } }), /step 3 shows the output "main"/);
  const loop = `use std::thread;\nfn main() {\n    let mut all = vec![];\n    for i in 0..3 {\n        all.push(thread::spawn(move || {\n            println!("{i}");\n        }));\n    }\n    for h in all {\n        h.join().unwrap();\n    }\n}\n`;
  const three = "0 a start @5 by=main\n1 b start @5 by=main\n2 c start @5 by=main\n3 c end\n4 main wait @10 for=a\n5 a end\n6 main wait @10 for=b\n7 b end\n8 main wait @10 for=c\n9 main end";
  truth("three threads print in another order", loop, lanes("main a b c", three, { out: { 3: "2\n", 5: "2\n0\n", 7: "2\n0\n1\n" } }));
  lie("a thread prints before it is started", loop, lanes("main a b c", three, { out: { 0: "2\n", 5: "2\n0\n", 7: "2\n0\n1\n" } }), /step 1 shows the output "2"/);
  await finish();
});

test("nothing that waits or starts threads goes unseen", async () => {
  const both = (use: string, code: string) => `${U}${use}\nfn main() {\n    let a = thread::spawn(|| {\n        ${code}\n        println!("a");\n    });\n    a.join().unwrap();\n}\n`, plain = lanes("main a", "0 a start @6 by=main\n1 main wait @10 for=a\n2 a end\n3 main end", { out: { 2: "a\n" } });
  open("a barrier", both("static MEET: Barrier = Barrier::new(1);", "MEET.wait();"), plain, /what the program does with Barrier/);
  open("an atomic", both("static N: atomic::AtomicU8 = atomic::AtomicU8::new(0);", "while N.load(atomic::Ordering::SeqCst) > 0 {}"), plain, /what the program does with AtomicU8/);
  open("a thread that is parked for a while", both("", "thread::park_timeout(Duration::from_millis(300));"), plain, /^the picture, because it uses thread::park_timeout/);
  truth("what is left out on purpose", both("static N: atomic::AtomicU8 = atomic::AtomicU8::new(0);", "N.fetch_add(1, atomic::Ordering::SeqCst);"), { ...plain, leavesOut: ["AtomicU8"] });
  lie("something is left out that is not there", both("", ""), { ...plain, leavesOut: ["sleeping"] }, /"leavesOut" names "sleeping", which the program does not have/);
  const rw = both("static MENU: RwLock<u32> = RwLock::new(1);", "*MENU.write().unwrap() += 1;");
  lie("a lock for many readers", rw, plain, /"a" takes a lock on line 7, but in the picture it ends next/);
  truth("a lock for many readers, shown", rw, lanes("main a", "0 a start @6 by=main\n1 main wait @10 for=a\n2 a take @7 thing=menu\n3 a give @7 thing=menu\n4 a end\n5 main end", { things: "menu", out: { 4: "a\n" } }));
  const builder = `${U}fn main() {\n    let a = thread::Builder::new().name("cook".into()).spawn(|| {\n        println!("up");\n    }).unwrap();\n    a.join().unwrap();\n}\n`, alone = (out: string) => lanes("main", "1 main end", { out: { 1: out } });
  truth("a thread from a builder", builder, lanes("main a", "0 a start @5 by=main\n1 main wait @8 for=a\n2 a end\n3 main end", { out: { 2: "up\n" } }));
  lie("a thread from a builder is missing", builder, alone("up\n"), /"main" starts a thread on line 5, but in the picture it ends next/);
  for (const path of ["std::thread", "::std::thread", "std::{thread, time::Duration}"]) {
    const inner = `mod kitchen {\n    use ${path};\n    pub fn cook() { let h = thread::spawn(|| println!("cooked")); h.join().unwrap(); }\n}\nfn main() {\n    kitchen::cook();\n}\n`;
    truth(`an inner module that uses ${path}`, inner, lanes("main a", "0 a start @3 by=main\n1 main wait @3 for=a\n2 a end\n3 main end", { out: { 2: "cooked\n" } }));
    lie(`a thread is missing in an inner module that uses ${path}`, inner, alone("cooked\n"), /"main" starts a thread on line 3/);
  }
  const key = `${U}static KEY: Mutex<u32> = Mutex::new(0);\nfn main() {\n    let a = thread::spawn(|| {\n        *KEY.lock().unwrap() += 1;\n    });\n    let g = KEY.lock().unwrap();\n    ${nap(300)}\n    drop(g);\n    a.join().unwrap();\n}\n`;
  open("main is not in the picture, and has the lock", key, lanes("a", "1 a take @7 thing=key\n2 a give thing=key\n3 a end", { things: "key" }), /what "main" does, because it is not in the picture: it takes a lock on line 9, it sleeps on line 10/);
  await finish();
});

test("a lock is given back where the program does it", async () => {
  const drops = `${U}fn main() {\n    let pot = Mutex::new(0);\n    thread::scope(|s| {\n        s.spawn(|| {\n            let mut p = pot.lock().unwrap();\n            *p += 1;\n            drop(p);\n            println!("stirred");\n        });\n    });\n}\n`;
  const at = (line: number) => lanes("main a", `0 a start @7 by=main\n1 main wait for=a\n2 a take @8 thing=pot\n3 a give @${line} thing=pot\n4 a end @12\n5 main end`, { things: "pot", out: { 4: "stirred\n" } });
  truth("by hand", drops, at(10));
  lie("by hand, but shown at the end", drops, at(12), /gives back "pot" on line 10, not on line 12/);
  const held = `${U}fn main() {\n    let key = Mutex::new(vec![1]);\n    if let Some(x) = key.lock().unwrap().pop() {\n        println!("{x}");\n    }\n}\n`, body = (line: number, out: object) => lanes("main", `0 main take @6 thing=key\n1 main give @${line} thing=key\n2 main end`, { things: "key", out: out as any });
  truth("after the whole body", held, body(8, { 0: "1\n" }));
  lie("before the body", held, body(6, { 1: "1\n" }), /gives back "key" on line 8, not on line 6/);
  const early = `use std::sync::Mutex;\nuse std::thread;\nstatic BOX: Mutex<i32> = Mutex::new(5);\nfn draw(n: i32) -> bool {\n    let mut b = BOX.lock().unwrap();\n    if *b < n {\n        return false;\n    }\n    *b -= n;\n    true\n}\nfn main() {\n    let a = thread::spawn(|| draw(9));\n    let ok = a.join().unwrap();\n    println!("{ok} {}", draw(2));\n}\n`;
  const from = (line: number, end = "") => lanes("main a", `0 a start @13 by=main\n1 main wait @14 for=a\n2 a take @5 thing=box\n3 a give @${line} thing=box\n4 a end${end}\n5 main take @5 thing=box\n6 main give @11 thing=box\n7 main end`, { things: "box", out: { 7: "false true\n" } });
  for (const line of [7, 11]) open(`by leaving a function early, shown on line ${line}`, early, from(line), /the line where a lock is given back/); // no run tells these two apart
  lie("on a line in between", early, from(9), /gives back "box" on line 11, not on line 9/);
  lie("on a line of another function", early, from(15), /line 15, but the code of "a" is on line 13 and lines 4 to 11/);
  lie("a thread ends in the middle", early, from(7, " @6"), /"a" ends at 4 on line 6, but its code ends on line 13/);
  open("a thread ends where it could leave early", early, from(7, " @11"), /the line on which "a" ends/);
  const steps = `${U}fn main() {\n    let n = Mutex::new(1i32);\n    let twice = n\n        .lock()\n        .unwrap()\n        .pow(2);\n    println!("{twice}");\n}\n`, long = (line: number) => lanes("main", `0 main take @7 thing=n\n1 main give @${line} thing=n\n2 main end`, { things: "n", out: { 2: "1\n" } });
  truth("at the end of a long statement", steps, long(9)); lie("one statement too late", steps, long(10), /not on line 10/);
  await finish();
});

test("messages of every kind are compared", async () => {
  const code = (type: string, value: string) => `use std::sync::mpsc;\nuse std::thread;\n${type}\nfn main() {\n    let (tx, rx) = mpsc::channel();\n    let a = thread::spawn(move || {\n        tx.send(${value}).unwrap();\n    });\n    let got = rx.recv().unwrap();\n    a.join().unwrap();\n}\n`;
  const picture = (text: string) => lanes("main a", `0 a start @6 by=main\n1 main receive @9\n2 a send @7 to=main text="${text}"\n3 main wait @10 for=a\n4 a end\n5 main end`);
  for (const [type, value, right, not] of [
    ["#[derive(Debug)] struct Order(u8);", "Order(4)", "Order(4)", "Order(9)"], ["#[derive(Debug)] struct Order { table: u8, dish: &'static str }", 'Order { table: 4, dish: "soup" }', "Order { table: 4, dish: soup }", "Order { table: 9, dish: soup }"],
    ["#[derive(Debug)] enum Job { Cook(u8), Stop }", "Job::Cook(4)", "Cook 4", "Stop"], ["", "vec![1.5]", "[1.5]", "[2.5]"], ["", '(String::from("salt"), 3u8)', "(salt, 3)", "(pepper, 3)"], ["", 'Box::<str>::from("salt")', "salt", "milk"], ["", '"1 2"', "1 2", "12"],
  ]) { truth(`${value}, shown as ${right}`, code(type, value), picture(right)); lie(`${value}, shown as ${not}`, code(type, value), picture(not), /"a" sends the message .* on line 7, not/); }
  lie("a part of a value is missing", code("#[derive(Debug)] struct Order { table: u8, dish: &'static str }", 'Order { table: 4, dish: "soup" }'), picture("Order 4"), /not Order 4/);
  open("a value that can't be written down", code("struct Secret(u8);", "Secret(4)"), picture("Secret(9)"), /what the messages say/);
  const all = (body: string) => `${U}fn main() {\n    let (tx, rx) = mpsc::channel();\n    thread::spawn(move || {\n        for i in 0..2 { tx.send(i).unwrap(); }\n    });\n    ${body}\n}\n`, taken = "0 a start @6 by=main\n1 a send @7 to=main text=0\n2 a send @7 to=main text=1\n3 a end\n4 main receive @9\n5 main receive @9\n6 main receive @9\n6.5 main wake\n7 main end";
  truth("messages that a method collects", all('println!("{:?}", rx.iter().collect::<Vec<i32>>());'), lanes("main a", taken, { out: { 7: "[0, 1]\n" } }));
  truth("messages that a method adds up", all('println!("{}", rx.into_iter().sum::<i32>());'), lanes("main a", taken, { out: { 7: "1\n" } }));
  open("why somebody goes on", all('println!("{}", rx.into_iter().sum::<i32>());'), lanes("main a", taken.replace("main wake", 'main wake text="another message"'), { out: { 7: "1\n" } }), /the words "another message"/);
  await finish();
});

test("threads that outlive the picture, or main", async () => {
  const lost = `${U}fn main() {\n    thread::spawn(|| {\n        ${nap(400)}\n        println!("late");\n    });\n    println!("done");\n}\n`, out = { 0: "done\n" };
  truth("main stops it", lost, lanes("main a", "0 a start @5 by=main\n1 a wait @6 until=9\n2 main end\n2 a drop by=main", { out }));
  truth("main stops it, the other way round", lost, lanes("main a", "0 a start @5 by=main\n1 a wait @6 until=9\n2 a drop by=main\n3 main end", { out }));
  truth("the picture stops before", lost, lanes("main a", "0 a start @5 by=main\n1 a wait @6 until=9\n2 main end", { ends: "going-on", out }));
  lie("it goes on after main", lost, lanes("main a", "0 a start @5 by=main\n1 a wait @6 until=3\n2 main end\n4 a end", { out: { ...out, 4: "done\nlate\n" } }), /"main" has ended, and the program with it/);
  const joined = lost.replace("    thread::spawn", "    let a = thread::spawn").replace('    println!("done");', "    a.join().unwrap();");
  lie("main stops it, but the program waits", joined, lanes("main a", "0 a start @5 by=main\n1 a wait @6 until=9\n2 a drop by=main\n3 main end"), /"main" waits on line 9, but in the picture it ends next/);
  const forever = `${U}fn main() {\n    let a = thread::spawn(|| {\n        loop { ${nap(100)} println!("tick"); }\n    });\n    a.join().unwrap();\n}\n`;
  truth("a loop that never ends", forever, lanes("main a", "0 a start @5 by=main\n1 main wait @8 for=a\n2 a wait @6 until=3\n4 a wait @6 until=5", { ends: "going-on", out: { 4: "tick\n" } }));
  const deep = `use std::thread;\nfn main() {\n    thread::scope(|s| {\n        s.spawn(|| {\n            s.spawn(|| {\n                println!("inner");\n            });\n            println!("outer");\n        });\n    });\n    println!("main");\n}\n`;
  truth("a scope waits for threads that others started in it", deep, lanes("main a b", "0 a start @4 by=main\n1 main wait for=a,b\n2 b start @5 by=a\n3 b end\n4 a end\n6 main end", { out: { 3: "inner\n", 4: "inner\nouter\n", 6: "inner\nouter\nmain\n" } }));
  lie("a scope that forgets one", deep, lanes("main a b", "0 a start @4 by=main\n1 main wait for=a\n2 b start @5 by=a\n3 a end\n4 main end\n5 b end", { out: { 4: "inner\nouter\nmain\n" } }), /waits for "a" and "b", but in the picture it waits for "a"/);
  await finish();
});

test("a chain shows every stage", async () => {
  const code = (chain: string) => `fn main() {\n    let list = vec![3, 4];\n    let out = list\n        .iter()\n        .filter(|n| *n % 2 == 0)\n        ${chain};\n    for n in out {\n        println!("{n}");\n    }\n}\n`;
  const all = "list~iter~source~4 even~filter~~5 twice~map~~6 loop~for~end~7", pipes = "list>even even>twice twice>loop", steps = `7 | ask twice; ask even; ask list
5 | make a list 3; move a even; drop a; ask list
5 | make b list 4; move b even
6 | move b twice; change b 8
8 | move b loop | 8\\n
7 | ask twice; ask even; ask list; close list; close even; close twice; close loop`, right = places(all, pipes, steps, { pulled: true });
  truth("all of them", code(".map(|n| n * 2)"), right);
  lie("one after the last", code(".map(|n| n * 2).skip(0)"), right, /also has "skip" on line 6/);
  lie("two that undo each other", code(".map(|n| n * 2)").replace(".iter()", ".iter().rev().rev()"), right, /also has "rev" on line 4/);
  lie("a second one of the same kind", code(".map(|n| n * 2)").replace("== 0)", "== 0).filter(|n| **n > 0)"), right, /also has "filter" on line 5/);
  truth("one that is left out on purpose", code(".map(|n| n * 2).skip(0)"), { ...right, leavesOut: ["skip"] });
  const less = places("list~iter~source~4 twice~map~~6 loop~for~end~7", "list>twice twice>loop", "7 | ask twice; ask list\n6 | make b list 4; move b twice; change b 8\n8 | move b loop | 8\\n\n7 | ask twice; ask list; close list; close twice; close loop", { pulled: true });
  lie("without the filter", code(".map(|n| n * 2)"), less, /also has "filter" on line 5/);
  open("another chain", code(".map(|n| n * 2)").replace("vec![3, 4];", "vec![3, 4]; let _ = [1].iter().rev().count();"), right, /what the program does with "iter" on line 2, "rev" on line 2/);
  open("words beside a place", code(".map(|n| n * 2)"), { ...right, chart: { ...right.chart, places: right.chart.places.map((p: any) => p.id === "even" ? { ...p, note: "only odd ones" } : p) } }, /the words "only odd ones"/);
  await finish();
});

test("a channel shows when a value is ready, and when a sender has nothing more to send", async () => {
  const full = `${U}fn main() {\n    let (tx, rx) = mpsc::sync_channel(1);\n    thread::spawn(move || {\n        for i in 1..=2 {\n            tx.send(i).unwrap();\n        }\n    });\n    ${nap(200)}\n    for n in rx {\n        println!("{n}");\n    }\n}\n`, all = "a~a~source~6 q~channel~queue m~main~end", pipes = "a>q q>m";
  truth("the sender waits for room", full, places(all, pipes, "8 | make x a 1; move x q\n8 | make y a 2\n13 | move x m; move y q | 1\\n\n10 | close a\n13 | move y m | 1\\n2\\n\n12 | close q; close m", { room: 1 }));
  lie("main is there before the sender has to wait", full, places(all, pipes, "8 | make x a 1; move x q\n13 | move x m | 1\\n\n8 | make y a 2; move y q\n10 | close a\n13 | move y m | 1\\n2\\n\n12 | close q; close m", { room: 1 }), /"m" gets 1 before "a" has 2 ready, but in the program that comes 200 ms later/);
  const slow = `${U}fn main() {\n    let (tx, rx) = mpsc::channel();\n    thread::spawn(move || {\n        tx.send(1).unwrap();\n        ${nap(100)}\n        println!("still here");\n        let x = tx;\n    });\n    for n in rx {\n        println!("{n}");\n    }\n}\n`;
  truth("a sender is gone when its thread is over", slow, places(all, pipes, "7 | make s a 1; move s q\n13 | move s m | 1\\n\n11 | close a | 1\\nstill here\\n\n12 | close q; close m"));
  lie("a sender is gone too early", slow, places(all, pipes, "7 | make s a 1; move s q\n11 | close a\n13 | move s m | still here\\n1\\n\n12 | close q; close m"), /"a" has nothing more to send before "m" gets 1, but in the program that comes 100 ms later/);
  await finish();
});

test("the names on a line belong to what the picture shows there", async () => {
  const kitchen = `${U}static KNIFE: Mutex<u32> = Mutex::new(1);\nstatic BOARD: Mutex<u32> = Mutex::new(1);\nfn main() {\n    let ann = thread::spawn(|| {\n        let k = KNIFE.lock().unwrap();\n        println!("Ann has the knife");\n        drop(k);\n    });\n    let ben = thread::spawn(|| {\n        let b = BOARD.lock().unwrap();\n        println!("Ben has the board");\n        drop(b);\n    });\n    ann.join().unwrap();\n    ben.join().unwrap();\n}\n`;
  const both = (ann: string, ben: string, knife: string, board: string) => lanes("main ann ben", `0 ${ann} start @7 by=main\n1 ${ben} start @12 by=main\n2 main wait @17 for=${ann}\n3 ${ann} take @8 thing=${knife}\n4 ${ben} take @13 thing=${board}\n5 ${ann} give @10 thing=${knife}\n6 ${ben} give @15 thing=${board}\n7 ${ann} end\n8 ${ben} end\n8.5 main wait @18 for=${ben}\n9 main end`, { things: "knife board", out: { 3: "Ann has the knife\n", 4: "Ann has the knife\nBen has the board\n" } });
  truth("two threads and two locks", kitchen, both("ann", "ben", "knife", "board"));
  lie("the threads are swapped", kitchen, both("ben", "ann", "knife", "board"), /"ben" starts on line 7, but that line is about "ann"/);
  lie("the locks are swapped", kitchen, both("ann", "ben", "board", "knife"), /"ann" takes "board" on line 8, but that line is about "knife"/);
  const plain = kitchen.replace("let ann", "let first").replace("ann.join", "first.join").replace("let ben", "let second").replace("ben.join", "second.join");
  truth("the program has other names", plain, both("ann", "ben", "knife", "board"));
  const called = (ann: string, ben: string) => { const d = both("ann", "ben", "knife", "board"); d.chart.groups[0].lanes.forEach((l: any) => { l.name = { ann, ben }[l.id as string] ?? l.id; }); return d; };
  truth("nobody sees the ids", kitchen.replaceAll("ann", "ben_").replaceAll("ben.", "ann.").replaceAll("let ben ", "let ann ").replaceAll("ben_", "ben"), called("Ben", "Ann"));
  lie("nobody sees the ids, and the names are swapped", kitchen, called("the ben", "an ann"), /"the ben" starts on line 7, but that line is about "an ann"/);
  // whoever is spoken to can be named too, so one such line alone is no proof
  const greets = `${U}fn greet(who: &str) { println!("Hello {who}"); }\nfn main() {\n    let h = thread::spawn(|| greet("Ben"));\n    h.join().unwrap();\n    thread::spawn(|| println!("Hi")).join().unwrap();\n}\n`;
  open("a line that names somebody else", greets, lanes("main ann ben", "0 ann start @6 by=main\n1 main wait @7 for=ann\n2 ann end\n3 ben start @8 by=main\n4 main wait @8 for=ben\n5 ben end\n6 main end", { out: { 2: "Hello Ben\n", 5: "Hello Ben\nHi\n" } }), /whether "ann" starts on line 6, because that line names "ben"/);
  const forks = `${U}fn main() {\n    let forks = [Mutex::new(0), Mutex::new(0)];\n    let a = forks[0].lock().unwrap();\n    let b = forks[1].lock().unwrap();\n    drop(b);\n    drop(a);\n}\n`, eats = (x: string, y: string) => ({ ...lanes("main", `0 main take @6 thing=${x}\n1 main take @7 thing=${y}\n2 main give @8 thing=${y}\n3 main give @9 thing=${x}\n4 main end`, { things: "fork0 fork1" }) });
  truth("the number in a list", forks, eats("fork0", "fork1"));
  lie("the numbers are swapped", forks, eats("fork1", "fork0"), /"main" takes "fork1" on line 6, but that line is about "fork0"/);
  const mail = `use std::sync::mpsc;\nuse std::thread;\nfn main() {\n    let (tx, rx) = mpsc::channel();\n    let tx2 = tx.clone();\n    let ann = thread::spawn(move || {\n        tx.send("from Ann").unwrap();\n    });\n    let ben = thread::spawn(move || {\n        tx2.send("from Ben").unwrap();\n    });\n    for w in rx {\n        println!("{w}");\n    }\n}\n`;
  const letters = (one: string, two: string) => places(`a~${one}~source~6 b~${two}~source~9 q~channel~queue m~main~end`, "a>q b>q q>m", "7 | make s a from Ann; move s q\n10 | make t b from Ben; move t q\n13 | move s m | from Ann\\n\n13 | move t m | from Ann\\nfrom Ben\\n\n12 | close a; close b; close q; close m");
  truth("two senders", mail, letters("Ann", "Ben"));
  lie("the senders are swapped", mail, letters("Ben", "Ann"), /"Ben" starts on line 6, but that line is about "Ann"/);
  await finish();
});

test("a line where a lock could be given back, but is not", async () => {
  const cut = (n: number) => `${U}static KEY: Mutex<i32> = Mutex::new(${n});\nfn half(n: i32) -> Result<i32, String> { if n % 2 == 0 { Ok(n / 2) } else { Err("odd".into()) } }\nfn cut() -> Result<i32, String> {\n    let g = KEY.lock().unwrap();\n    let h = half(*g)?;\n    println!("half");\n    Ok(h)\n}\nfn main() {\n    println!("{:?}", cut());\n}\n`, at = (line: number, out: string) => lanes("main", `0 main take @7 thing=key\n1 main give @${line} thing=key\n6 main end`, { things: "key", out: { 1: out.replace(/.*\)\n$/, ""), 6: out } });
  open("a ? that is not taken", cut(4), at(8, "half\nOk(2)\n"), /the line where a lock is given back \(8\)/);
  open("a ? that is taken", cut(3), at(11, 'Err("odd")\n'), /the line where a lock is given back \(11\)/);
  const loop = `${U}static KEY: Mutex<i32> = Mutex::new(3);\nfn main() {\n    let g = KEY.lock().unwrap();\n    for i in 0..3 {\n        if i == 1 { continue; }\n        println!("{i}");\n    }\n}\n`, round = (line: number) => lanes("main", `0 main take @6 thing=key\n1 main give @${line} thing=key\n6 main end`, { things: "key", out: { 0: "0\n2\n" } });
  truth("a continue has nothing to do with it", loop, round(11));
  lie("on the line of a continue", loop, round(8), /gives back "key" on line 11, not on line 8/);
  const pop = `${U}static KEY: Mutex<Vec<i32>> = Mutex::new(vec![]);\nfn main() {\n    KEY.lock().unwrap().push(1);\n    while let Some(x) = KEY.lock().unwrap().pop() {\n        println!("{x}");\n    }\n}\n`, turns = (last: number) => lanes("main", `0 main take @6 thing=key\n1 main give @6 thing=key\n2 main take @7 thing=key\n3 main give @9 thing=key\n4 main take @7 thing=key\n5 main give @${last} thing=key\n6 main end`, { things: "key", out: { 2: "1\n" } });
  truth("a lock in the head of a while let, for every round", pop, turns(9));
  open("the last round ends where it began", pop, turns(7), /the line where a lock is given back \(7\)/);
  const worker = `${U}fn main() {\n    let (tx, rx) = mpsc::channel::<i32>();\n    let a = thread::spawn(move || {\n        loop {\n            match rx.recv() {\n                Ok(n) => println!("{n}"),\n                Err(_) => break,\n            }\n        }\n    });\n    drop(tx);\n    a.join().unwrap();\n}\n`;
  truth("a break that only leaves a loop", `// no async here\n${worker}`, lanes("main a", "0 a start @7 by=main\n1 a receive @9\n2 main wait @16 for=a\n2.5 a wake\n8 a end @14\n9 main end"));
  await finish();
});

test("values are compared to the letter, and only what goes without saying may be left out", () => {
  for (const [shown, real] of [["12", "12"], ["Some(12)", "Some(12)"], ["order 4 Soup", 'Order { table: 4, dish: "Soup" }'], ["4, Soup", 'Order { table: 4, dish: "Soup" }'], ["4", "Order(4)"], ['say "hi"', '"say \\"hi\\""'], ["C:\\new", '"C:\\\\new"'], ["1", "1.0"], ["[1, 2.5]", "[1.0, 2.5]"], ["it's", '"it\'s"']]) assert.ok(same(shown, real), `${shown} for ${real}`);
  for (const [shown, real] of [["12", "Some(12)"], ["1", "Ok(1)"], ["Some(3)", "Some(Some(3))"], ["order 4 SOUP", 'Order { table: 4, dish: "Soup" }'], ["Order 4", 'Order { table: 4, dish: "Soup" }'], ["Order", "Order(4)"], ["Temp(4)", "Temp(-4)"], ["Sum(1 * 2)", 'Sum("1 + 2")'], ["10", "1.0"], ["1", "1.05"], ["its", '"it\'s"'], ["1.0", "1"]]) assert.ok(!same(shown, real), `${shown} for ${real}`);
  assert.deepEqual([same("4", "Cook(4)"), same("4", "Cook(4)", new Set(["Cook"])), same("cook 4", "Cook(4)", new Set(["Cook"]))], [true, false, true]);
  assert.deepEqual(["1,050 ms", "1.5 s", "1,5 s", "2,000,000 us", "for 3 s"].map(t => duration(t)?.ms), [1050, 1500, 1500, 2000, 3000]);
});

test("things that sleep wake in the order of their times, however close they are", async () => {
  const code = (a: number, b: number) => `${U}fn main() {\n    let a = thread::spawn(|| {\n        ${nap(a)}\n        println!("a");\n    });\n    let b = thread::spawn(|| {\n        ${nap(b)}\n        println!("b");\n    });\n    a.join().unwrap();\n    b.join().unwrap();\n}\n`, d = lanes("main a b", "0 a start @5 by=main\n1 b start @9 by=main\n2 main wait @13 for=a\n3 a wait @6 until=5\n4 b wait @10 until=7\n6 a end\n6.5 main wait @14 for=b\n8 b end\n9 main end", { out: { 6: "a\n", 8: "a\nb\n" } });
  truth("1 ms and 4 ms", code(1, 4), d); lie("4 ms and 1 ms", code(4, 1), d, /"a" goes on before "b" goes on, but in the program that comes 3 ms later/);
  await finish();
});

test("a chain may call its source by the name of the list, and a sender may work in a function", async () => {
  const chain = `fn main() {\n    let prices = [3, 4];\n    for n in prices.iter().map(|n| n * 2) {\n        println!("{n}");\n    }\n}\n`, steps = "3 | ask twice; ask from; make a from 3; move a twice; change a 6\n4 | move a loop | 6\\n\n3 | ask twice; ask from; make b from 4; move b twice; change b 8\n4 | move b loop | 6\\n8\\n\n3 | ask twice; ask from; close from; close twice; close loop";
  const d = places("from~prices~source~3 twice~map~~3 loop~for~end~3", "from>twice twice>loop", steps, { pulled: true });
  truth("prices", chain, d);
  lie("prices, with a stage in between that is not shown", chain.replace(".iter()", ".iter().rev().rev()"), d, /also has "rev" on line 3/);
  const send = `${U}fn send_all(tx: mpsc::Sender<i32>) {\n    tx.send(1).unwrap();\n    tx.send(2).unwrap();\n}\nfn main() {\n    let (tx, rx) = mpsc::channel();\n    thread::spawn(move || send_all(tx));\n    for n in rx {\n        println!("{n}");\n    }\n}\n`, sent = (one: number) => places("a~a~source~10 q~channel~queue m~main~end", "a>q q>m", `${one} | make x a 1; move x q\n6 | make y a 2; move y q\n12 | move x m | 1\\n\n12 | move y m | 1\\n2\\n\n11 | close a; close q; close m`);
  truth("a sender in a function", send, sent(5));
  lie("a sender in a function, on a line of main", send, sent(9), /step 1 points at line 9, but what happens in it is on line 10 or lines 4 to 7/);
  await finish();
});

test("a program that prints something else at other times is confirmed by the run that was compared", async () => {
  const results = async (prints: string | undefined, printed: string) => {
    const all: { ok: boolean; what: string; note?: boolean }[] = [], expect = (ok: boolean, what: string) => { all.push({ ok, what }); }, run = { state: "ok", stdout: printed, stderr: "", diagnostics: [] };
    const runner = { run: async () => run, diagramProblems: () => [], evidence: async () => ({ doubts: [], prints }) };
    await checkDiagram({ runner, expect, note: (what: string) => { all.push({ ok: true, what, note: true }); } } as any, { kind: "timeline", steps: [{ line: 1, note: "x", output: "2 was first\n", scene: {} }] }, "diagram", { path: "src/main.rs", code: "fn main() {}" } as any);
    return [all.every(r => r.ok), all.some(r => r.note)];
  };
  assert.deepEqual([await results("2 was first\n", "1 was first\n"), await results("2 was first\n", "2 was first\n"), await results("1 was first\n", "1 was first\n"), await results(undefined, "1 was first\n")], [[true, true], [true, false], [false, false], [false, false]]);
});
