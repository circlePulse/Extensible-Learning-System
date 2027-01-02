# Extensible Learning System

A course player that runs on your own computer. It reads one JSON file and builds a whole interactive course from it: lessons, animated memory diagrams, exercises that run real code, quizzes and projects. Your progress is saved on your computer.

This repository holds the player and no course. The first course is [Rust](https://github.com/circlePulse/ELS-Rust-courss).

## Set it up on a Mac

You need three things:

1. **Apple's command line tools.** Run `xcode-select --install`. If it says they are already installed, you are done.
2. **Node 22.18 or newer.** Run `node --version` to see what you have. Get it from [nodejs.org](https://nodejs.org), or run `brew install node`.
3. **Rust 1.85 or newer**, for the Rust course. If `rustc --version` answers, run `rustup update stable`. If not, install Rust and then open a new Terminal window. The formatter and the linter come with it:

   ```sh
   curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
   ```

A few optional units look for hidden mistakes with Miri, a tool of about 700 MB. The app says so when you get there, and how to install it. You can skip these units, and everything else works without it.

Then download the player and the course next to each other, and start:

```sh
git clone https://github.com/circlePulse/Extensible-Learning-System.git
git clone https://github.com/circlePulse/ELS-Rust-courss.git
cd Extensible-Learning-System
npm install
npm start
```

Your browser opens <http://localhost:4747>. Press Ctrl+C in Terminal to stop the app, and run `npm start` to start it again. The page **Setup and checks** tells you if something is missing.

To update, run `git pull` in both folders, then `npm install` and `npm start`.

Or start the app with `npm run follow`, and it updates itself while it runs. Every minute it looks for new commits on the branches you have checked out.

- **A new version is tried first**, on another port and with a copy of your progress. If it does not start, or a course has mistakes, the running app stays as it is.
- **The app restarts only when nothing is running in it**, and an open page keeps working. Nothing is reloaded for you, so reload the page when you want to see what is new. If the unit you have open was changed itself, the page asks you to reload before it judges an answer.
- **Your own changes are safe.** Files that you changed by hand are never overwritten. If an update needs one of them, it waits and says so.

## Where things are kept

Progress, drafts and projects are in `els-data` in your home folder. Updating or deleting the player does not touch them. Set `ELS_DATA` to use another folder and `PORT` to use another port.

A course can use outside libraries. They are fetched from the internet once, when the app starts, and are kept in `els-data/.libraries`. After that everything works without internet. You can delete that folder at any time, and the app makes it again.

The page **Progress** saves everything you did in one course as one file: the history, the code, the projects and what a reset set aside. Bring the file in on another computer, or on the same one later, and choose between merging and replacing. You see what will change first.

- **Merging** keeps every answer and every finished unit of both sides. Where both changed the same code or project, the version that was changed last stays. A reset also counts for older work on the other side.
- **Nothing is lost.** Before anything changes, what you have is saved in `els-data/backups`, and **Undo** or **Earlier copies** brings it back. If something goes wrong half-way, everything stays as it was.
- **Not in the file:** build folders, links, files larger than 10 MB and the `.git` folder of a project. They stay where they are, and the page lists what was left out.

The app only answers pages on your own computer. The code you write in it runs as you, with the same rights as any program you start in Terminal, so do not paste in code you do not trust.

## How it decides what is right

A wrong verdict is worse than none, so nothing is graded by comparing your code with a model answer. Your code is compiled and tested, and only the result counts.

- **Everything the tests ask for is in the task.** A rule that is only in the tests is a mistake in the course.
- **Nothing that can vary counts.** Whether a value is the same one or a copy is followed from the moment it is made, not guessed from its address in memory. Tests that look at addresses, spare room or the clock are refused.
- **Luck does not pass.** Every test runs 12 times, each time in a fresh folder.
- **Your own tests are tried on real code.** In a task that asks you to write tests, they have to accept every right version of the code and catch every broken one. A test counts as catching a version when it fails on it in all 12 runs. Running out of time or ending the whole program does not count, and a test that refuses a right version catches nothing.
- **A hidden mistake counts where the task says so.** Some code passes every test and still uses memory that it gave back, or never gives it back. An exercise can run tests of its own once more, slowly, with a tool that sees this. It happens after the ordinary tests, and the tool's own message says what it found. If the tool is not installed, the answer is not judged.
- **Style comes last.** Where a task asks for it, the formatter and the named rules of the linter are only looked at once the code works, and the result says so. If a newer version of these tools no longer accepts the course's own answers, nobody's style is judged.
- **Your computer is not your mistake.** A full disk, a broken installation, a crash of the compiler or a computer that is too busy is reported as a problem with the setup, and never counted as a wrong answer.

Each course is also checked against itself before you see it:

- The starting code of every exercise has to fail.
- Every listed correct answer has to pass, without compiler warnings.
- Every listed wrong answer has to be rejected, by the test that was written to catch it.
- At least 10 more right answers and 10 more wrong ones are tried on every coding task. They are best written by someone who knows the task and has not seen the tests.
- Where the learner writes the tests, every broken version needs a listed wrong answer that misses only that one. So each of them is known to matter. All versions have to offer the same functions, types and traits, because a good test may use any of them. The check points out where they seem not to.
- Where a task asks for style, every rule needs a listed wrong answer that breaks only that one. A rule with an old or misspelled name can't have one.
- Where an exercise looks for hidden mistakes, one listed wrong answer has to pass every ordinary test and be caught only by the slow run.
- The code in lessons has to do what the text says, and predictions have to match the real compiler.
- Every step of a memory diagram has to follow the rules of the language. Two loans of the same part, a length that does not fit or a value that changes while it is only lent to look at is a mistake.
- **A memory diagram is compared with its program while it runs.** The check runs a copy of the program that writes down, after every statement, which variables there are, what is in them, where every pointer leads and which blocks were freed. Each step of the picture has to be a moment of that run, in the right order. So a mistyped number, an arrow to the wrong place or a block that is freed one line too early is found, and so is a variable that the picture leaves out. The table behind a `&dyn Trait` can be drawn too, as a field `vtable` that points to a block of the program data. The check notices when two types share a table in the picture, or when one type has two. But it doesn't compare the label or the content of a table, so look at those yourself.
- The memory picture below a borrow timeline is compared in the same way. When the compiler refuses the program, it never runs, so that picture has to stop at the refused line. Up to there the check only knows the rules of the language, so compare it by hand.
- Every borrow in a borrow timeline is confirmed by the compiler. The check adds small probes between the lines of the program and compares what the compiler refuses with what the picture says.
- **A timeline and a flow are compared with their program too.** Threads of a copy of the program are held to the order that the picture shows. Each one has to do what is shown next, or wait where the picture says that it waits. Tasks are watched while they take turns, and so is every item that passes through a chain or a channel. Nobody really sleeps meanwhile. Every thread has a clock of its own instead, which says what would come first and when. What the picture leaves out and what the program does not do are both mistakes. So is a step that points at a line where nothing of it happens.
- A program that is shown as refused, crashing or never ending has to do exactly that.

A unit that has not passed, or that was changed since, is held back.

### What tests cannot tell

- Code that goes wrong once in many thousands of runs, such as threads that rarely get in each other's way, can pass all 12.
- A test can only try some inputs. An answer that is wrong for one rare input gets through if no test uses an input like it.
- The slow run sees only what its tests go through, and only as many orders of the threads as the exercise asks for. It does not notice a leak that is kept in a `static`, or two overlapping parts of a list that nobody uses at the same time. It can't follow code that starts other programs, or that calls most functions of C.
- Code that replaces the memory allocator of the whole program cannot be used in a task that asks for the same value back. The app says so when it does not compile.

**I think my answer is right** is there for a mistake nobody has found yet. It saves your code and lets you move on, and the answer then belongs in the course as one more to try.

## Write a course

A course is a folder with a `course.json`. Long pieces of code can live in files beside it, as `"from": "code/start.rs"`. The player finds courses in the folders next to its own and in `courses/`, or you can name one: `npm start -- path/to/course`.

A course can also be added in the app, on the page **All courses**, from a folder, a zip file or a single `course.json`. It is checked first, and nothing in it runs before you accept it. **Only add courses from people you trust**, because a course contains code that runs on your computer. Added courses are kept in `els-data/courses`, so an update of the player does not touch them. Adding a newer version replaces the older one and keeps your progress.

Every exercise and every milestone needs `trials`: more right and wrong answers for the check to try, all in one file. Text before the first marker is added to each of them.

```rust
// === accept: builds the text with format!
pub fn greet(name: String) -> String { format!("Hello, {name}") }

// === reject: forgets the comma
pub fn greet(name: String) -> String { format!("Hello {name}") }
```

If a task asks for several functions, the results are grouped by function, without anything to add to the course. A Rust test belongs to the function that its name begins with, or else to the one that it calls. The functions have to be named in the line that brings them in, such as `use exercise::{fare, seats_left};`. While one of them is not written yet, the tests of the others still run, but the answer does not pass.

Name the file in the task as `"trials": { "from": "code/greet/trials.rs" }`. A Rust test that has to tell a value from a copy of it can say `mod track;` and then use `track::follow`, as [track.rs](runners/rust/track.rs) explains.

A Rust test can also start the learner's program, with arguments and typed input: `env!("CARGO_BIN_EXE_exercise")` is the path of the program in `src/main.rs`. In a project, the last part is the id of the unit, with `_` in place of `-`. The tests that the learner writes can't do this, because they are tried on versions that have no program.

| Unit | What the learner does |
| --- | --- |
| `lesson` | Reads, with code to run, programs to use, diagrams and short questions in between |
| `trace` | Steps through a program and watches memory change |
| `predict` | Says what a program will do, then sees it happen |
| `exercise` | Writes code, fixes it, or breaks it on purpose |
| `quiz` | Answers questions, by choosing or by connecting |
| `project` | Builds a program in milestones, in a real folder |

### Programs to use

A lesson can hold a `program` of several files. `actions` lists its buttons: `run`, `test` for the tests that come with it, `format`, `style`, `watch` and `expand`.

```json
{ "type": "program", "actions": ["run", "test"], "args": ["Ann"], "typed": "hello\n",
  "files": [{ "path": "src/main.rs", "from": "code/talk/main.rs", "editable": true }, { "path": "src/lib.rs", "from": "code/talk/lib.rs" }],
  "outcome": { "builds": true, "stdout": "Hi Ann\nYou said hello\n" } }
```

With `args` the learner can change the arguments, and with `typed` they can type into the program while it runs. The course check uses both as they stand here. A program may wait for its user as long as it likes, and only a minute of real work ends it. An `outcome` can name an `exitCode`. If something is meant to be wrong, say so: `failing` names the tests that fail, `"messy": true` says that the formatter has something to do, and `advice` lists the rules that the linter has to name.

`watch` is the button **Deep check**, which runs the program slowly and looks for hidden mistakes. If there is one, `finds` holds words from its message, such as `"finds": "Data race"`. Without `finds` there must not be any. `expand` is the button **Expand code**, which shows what the macros of the program become. It always comes with `expands`, a list of pieces of code that have to be in there.

Exercises and projects can have the buttons too, as `"tools": ["test", "format", "style"]`. They help and never judge. A project with `run` has a **Run** button with arguments and typed input.

### Tasks about tests and style

In an exercise or a milestone with `ownTests`, the learner writes the tests, in the file that `path` names. Right versions should differ in whatever the task leaves open, because that is how a test that asks for too much is noticed. The code that comes with the task counts as a right version too.

```json
"ownTests": { "path": "tests/mine.rs", "versions": [
  { "title": "rounds up", "right": true, "why": "The task leaves this open.", "files": [{ "path": "src/lib.rs", "content": "..." }] },
  { "title": "forgets zero", "why": "It divides before it looks.", "files": [{ "path": "src/lib.rs", "content": "..." }] }
] }
```

The learner sees "Broken version 1", and the title and the reason only once the unit is finished.

An exercise can also ask for style: `"style": { "rules": ["clippy::needless_return"], "formatted": true }`. Only the rules that you name count.

For hidden mistakes, add tests that run once more under the slow run: `"watched": { "tests": [{ "path": "tests/memory.rs", "from": "code/keep/memory.rs" }] }`. Keep them small, because the slow run takes many times as long and has only a minute. The check refuses an exercise whose right answers need more than 15 seconds.

Threads take their turns in one order, unless `"orders": 8` stands beside `tests`. Then eight orders are tried, always the same ones. Set it for every task with threads. Short threads are often over before the next one starts, so let the test start them, make them wait for each other at a `Barrier`, and go round 25 times or more.

### Units that can be skipped

A unit with `"optional": true` has a button **Skip this unit**. A module counts as finished when every unit is finished or skipped, and a skipped unit can be taken up again at any time. Every unit that uses `watch` or `watched` should be optional, because not everybody has the tool for it. `expand` needs nothing that has to be installed.

`npm run check` can't check such a unit on a computer without the tool. It says so, and keeps the record of a unit that passed before and has not changed. A unit without a record stays held back.

### Outside libraries

List them once for the whole course, then name the ones a unit may use:

```json
"libraries": { "regex": "1.10", "tokio": { "version": "1.40", "features": ["macros", "rt-multi-thread", "time"] } }
```

A unit says `"libraries": ["regex"]`. Run `npm run libraries -- path/to/course` after every change to the list. It writes `Cargo.lock` with the exact versions, which belongs to the course. If a task has an editable `Cargo.toml`, the learner adds the library there. In a project they can add any other library as well, while there is internet.

An answer in a `trials` file that needs a second file goes on with a line such as `// --- file: Cargo.toml`.

### Programs that do not run to their end

A `trace`, and a diagram in a lesson, can show a program that does not run to its end. Say so with `"outcome": { "builds": false, "errorCode": "E0502" }`, or with `"crashes": true`. A program that nobody should run says `"notRun": { "because": "never-ends", "why": "..." }`, or `"must-not-run"`.

A memory diagram in a lesson often has no code beside it. Give it a `"program": { "path": "src/main.rs", "content": "..." }` that goes through the same steps, so that it can be compared as well. Learners don't see that program. If a picture leaves something out on purpose, name it in `"leavesOut": ["args"]`. Anything that could not be compared is listed by `npm run check` with a dot in front. That is not a mistake, but nobody has confirmed it either.

| Diagram | What it shows |
| --- | --- |
| `memory` | Variables, what they own and what they borrow, step by step. A variable can have `fields`, and a pointer can aim at a field, at a cell or at a `range` of cells. |
| `loans` | How long each value and each borrow lasts, next to the lines of the program, and where two of them clash. With `memory` in the `scene` of a step, a memory picture stands below it, and `memoryNote` is a sentence above that. Every step needs one, except from a clash on: there the picture stays as it was |
| `timeline` | Threads or tasks side by side over time: who works, waits, holds a lock, sends, wakes or is dropped. With a `clock`, distances are real time. |
| `flow` | Items on their way through a chain or a channel. With `pulled`, nothing moves until the place after it asks. |

A timeline lists `events`, and a flow lists what each step `does`. Who waits, who holds what and where every item is by then is worked out from that, so it is never written down. Every event and every place names the `line` of the program that it belongs to. A program that waits for ever says `"ends": "stuck"`, and one that is shown only up to a point says `"ends": "going-on"`. Pauses that only make threads take turns are left out with `"leavesOut": ["sleep"]`, and a stage of a chain or a type such as `AtomicU8` by its name. Words can't be compared, so notes and texts are always listed with a dot. Only a length of time in the text of a wait, such as `"300 ms"`, has to be right.

[tests/features](tests/features/course.json) uses all of these, so it is a good place to copy from.

| Command | What it does |
| --- | --- |
| `npm run check -- path/to/course` | Runs every check and records the result in `checked.json`. Add unit ids to check only those. |
| `npm run libraries -- path/to/course` | Writes the exact versions of the course's outside libraries. Needs internet. |
| `npm run answers -- path/to/course` | Writes `ANSWERS.md`, with what the app really says to each right and wrong answer |
| `npm run play -- path/to/course` | Plays every unit in a real browser. Run `npm run build` first. Needs Chrome; set `CHROME` if it is not found. |
| `npm run schema` | Writes `course.schema.json`, so an editor can complete and check `course.json` while you type |

Wherever a unit asks a question, a wrong answer never shows the right one. After two different wrong answers the learner can ask to see it. In a quiz only the first try counts.

Texts are Markdown. A block of code in them that starts with the name of a runner, such as ` ```rust `, gets the same colours as the editor. Leave the name out for output and compiler messages, which stay plain.

A unit, a module or the whole course can be reset. **Undo reset** is there right after it, until the learner does something new or leaves the page. Later on, the page **Progress** puts the work back. Until then it is kept in the `resets` table and folder of the learner's data. A unit type needs nothing for this, as long as it keeps its state in attempts, the draft and the project folder.

## Extend the player

New kinds are folders, and they are picked up without changing the engine.

- **A unit type** is `units/<name>/`: `unit.ts` describes its JSON, grades it and checks it, and `Screen.svelte` shows it. An `icon.svg` beside them becomes its sign in the unit list and on the map. A screen that needs the whole width says `export const wide = true`.
- **A diagram** is `diagrams/<name>/`: `diagram.ts` describes one step, and `Drawing.svelte` draws it. It can also describe a `chart` that stays the same in every step, and list `problems` that make a picture meaningless. What a language guarantees belongs in its runner, as `diagramRules`, or as `evidence` that comes from its compiler or from running the program. The runner can also find the lines on which calls wait for another one to return, as `waiting`, and the code beside the picture marks them. A drawing that shows the program itself says `export const showsCode = true`. For cables that move, use `engine/app/ropes.svelte.ts`.
- **A language** is `runners/<name>/`: `runner.ts` builds, runs and tests code, and `editor.ts` colours it. A formatter, a linter, trying out a learner's tests, a slow run that finds hidden mistakes, expanding code and outside libraries are optional parts of it.
- **A program that is used while it runs** is a `live` entry of a unit type. The engine starts it, passes on what is typed, and ends it when the page is left.
- **The colours of dark mode** are a file in `engine/app/palettes/`, and `engine/app/main.ts` imports the one in use. `grey.css` is the first version, kept as an archive. The colours of code work the same way: `code-sand.css` is in use, and `code-white.css` is the archive.

Before you change a screen or a diagram, read the [interface guide](.claude/skills/ui/SKILL.md). It holds the rules for colour, motion, wording and accessibility.

The interfaces are in `engine/types.ts`. Run `npm test` and `npm run types` after a change, and `npm run dev` to see changes at once.

## Not built yet

- Compiler messages while you type. They appear when you run or check.
