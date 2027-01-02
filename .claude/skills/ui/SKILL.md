---
name: ui
description: The look, motion, wording and accessibility rules of the app. Read before adding or changing any screen, control, diagram, colour or animation, and before reviewing one.
---

# The app's interface

The style is called Patch bay: a dark rack holds the navigation, plates hold the work, and cables carry the colour and the meaning. Omar chose it and decides about taste. Show a new direction before building it. Fix faults without asking.

Only rules that the code does not show by itself are written here. If a rule and the app disagree, one of them is a mistake: find out which, and put it right in the same pull request.

## Colour

- `--own` (orange) means owns, and blue (`--bor`, and `#4b8df5` for cables and lamps) means borrows, in every diagram. In a timeline and a flow, orange is what a thread holds, or an item in the place that has it. Outside diagrams, orange marks the main action and the place where you are. Blue also marks what is set aside. Neither is ever decoration.
- `--cord-1` to `--cord-6` only tell things apart: parts of the course, or pairs in a question. They never carry a meaning.
- Never say something with colour alone. Add a word, a sign or a shape. Lamps come with a word, if only for screen readers.
- Use the tokens in `engine/app/style.css`. The dark half of each one is in `engine/app/palettes/`, and so are the colours of code. In code, names, brackets and signs are never white: the learner finds that too bright. Inside a string, a name that is filled in has the colour of names, and signs like `{}`, `:?` and `\n` have the quiet colour of brackets. A colour written out in a component has to work in both lights.
- Dark mode is black. Panels stand apart by thin lines of light (`--hair`, `--shine`), not by a lighter grey. Too much grey is what the first version got wrong. `grey.css` is an archive: keep it complete when you add a token, but don't use it.
- `.button.main` is for the step that comes next, once in each part of a page. A step that takes something away is a plain button in `--err`, after the safe one.

## Parts to use again

Look in `engine/app/parts/` before you draw something new.

| For | Use |
| --- | --- |
| A cable, and anything that swings or gets plugged in | `Cord`, `Socket` and `Ropes` from `ropes.svelte.ts` |
| What a program printed, what the compiler, the linter or a test said | `Output`, as a rule through `Report` or `Console` |
| The verdict of a check | `Display` |
| A program that printed something else than it should | `Compare`, and `Report` with `mark` below it. Both mark the first line that differs, and a sentence names it. Never print the two outputs inside a sentence |
| The task, beside the editor | `Brief`. It scrolls by itself, and fades with a button "More" as long as there is more to read. A long task needs headings |
| A note, a rule, a hint, an explanation, a message from the app | `.slip`. A `.tape` in it names the kind of note, `.alert` and `.good` put a sign in front |
| A few numbers to read at a glance, such as the progress on the map | `.lcd` |
| A program somebody uses while it runs | `RunButton`, `Arguments` and `Console`, with one `LiveRun` for all three. Run and Stop are one button, so the focus stays |
| What a helping button found (tests, formatter, linter) | `Help`, under a heading with the name of the button. All buttons of one program share one place for results |
| A tool that is at work | `Display` with `busy` and the words from `toolsSay` in `tools.ts` |
| What the slow run found | `Watched`. The tool's message goes on the orange glass, whole. It says "Hidden mistake" and gives no number, because one mistake can show up in several tests |
| Leaving out an optional unit | `Skip`, beside `Reset`. While a unit is skipped, the same button takes it up again and `Reset` is hidden. The line above the title says "skipped", and its cable is dotted wherever it is drawn |
| A tool that is not installed | A `.slip` with `.alert`, with the command to install it in a block of its own. If only optional units need the tool, its lamp on the page Setup is grey and not red |
| How the tests of a task did | `Tests`. If they check more than one function, there is a drawer for each one, open until it is finished, and `Score` lists the functions on the display. The runner finds the groups. The lights are left out on a narrow page, because the count says the same |
| How the learner's own tests did | `Versions`, and `Broken` once the unit is finished. What is wrong with a version is never sent before that |
| Code | `CodeView`, `Editor` |
| Text from a course | `Markdown`. It gives code blocks their colours. Code inside a sentence stays plain, and breaks only at its spaces |
| Something recessed, something raised | `.well`, `.panel` |
| Progress | `Meter`, `Strip`, `Status` |
| A question of any kind | `Question` |
| Steps to go through | `Stepper` |

A plug and its socket belong in the same svg. Browsers move ordinary elements to whole pixels but not the parts of an svg, so a circle made of both ends up off centre. Give round things equal, whole sizes, and look at them enlarged.

A course can have any number of modules, units, variables or steps. Whatever repeats gets less room when there are more of it, and then another row. It never takes the room from the words beside it.

## Output and notes

- The green glass in a dark frame, with a lamp and a few words on how it went, means output. The glass turns orange when the code did not compile or the program went wrong. A program that the learner stopped did not go wrong.
- Nothing else on a page with code may look like it, in either colour. Notes, hints, the text beside a diagram and messages from the app are plates with ordinary writing. The difference is in the shape and the surface, so it also holds without colour.
- The compiler's message is shown whole and in its own words, because reading it is part of learning. The course adds no comment. The runner passes on what stands out in it as `marks`, and `Output` gives them colours.
- "Not yet" is orange too, on purpose. Omar decided that its words are enough to tell it from an error.

## Motion

- Motion shows what changed: a value moves, a cable is unplugged, a unit is finished. If nothing changed, nothing moves.
- Pages and panels take at most 0.3 seconds. Cables, lamps, displays and diagrams may take up to a second, because following them is the point. Nothing has to be waited for: every control works while things still move.
- Only two things may repeat without end: something that is really busy, and the ring around the unit that comes next.
- `style.css` already switches animations and transitions off for people who ask for reduced motion. Motion made in script has to ask `still()` itself.
- Nothing flickers. What leaves keeps the look and the words it had until it is gone. What changes in place never goes empty in between. One gradient can't fade into another, so lay one over the other and fade the upper one. The next step can come at any moment, so use a transition, which starts from where things are, and not an animation, which starts over.
- Nothing jumps. Keep room for what appears later, such as the reply to an answer, and keep the controls of a stepper in one place.

## Diagrams

- What a picture will ever need is laid out from the first step: every row, every name, every place for an item. Stepping only uncovers it.
- A lane or a pipe has a cord colour to tell it apart. Working, waiting, finished and stuck each have their own shape, and the list below a timeline says the same in words.
- Words keep clear of cords, of other words and of what moves. `npm run play` refuses a picture where they meet.
- In a memory diagram, every call is one plate with its name on top, and its variables are rows in it. The newest call of a thread is "running" and has the strong edge. Every other one is "waiting for" the call after it. Once all variables of the newest call have ended, nothing is said, because the picture can't tell whether it has returned. A call that returns leaves in one piece, with its rows and its words.
- In a memory diagram, a variable's name, type and state stand on the left of its row, and what it holds stands on the right, in lit cells like those of the heap. Fields with long words, and a narrow page, put the cells below the name instead. The cells go dark when the value has moved away or the variable has ended.
- A pointer is a cell of its own, and its cable begins in it. A cable to a block leaves the plate sideways to the right, clear of the cells below. A cable to another variable runs down the left side, in a lane of its own, so borrows between variables never meet the cables to the heap. From its cell to the edge it runs behind the plate and glows through it, between the name and the state. Writing that the glow touches still needs its contrast.
- Plugs in the same block are put one below the other, in the order of their jacks. None of them hides another.
- In a memory diagram, a cable that begins in a heap block runs beside the heap, each in a lane of its own, and is plugged in from the right. So it never crosses the text of another block.
- A memory picture below a borrow diagram moves with the same steps. When the compiler refuses the program, it stays as it was before that line and says "Refused at line 4". It never shows what would have happened, because Omar found that confusing.
- When a picture doesn't fit, time scrolls inside it and follows the present. The page itself never scrolls sideways.
- The key explains only what is somewhere in this picture.
- In the code beside a memory diagram, the line that runs is orange. A line where a call waits has the same mark in grey, with the name, "waiting" and the grey lamp from the plates at its end. The runner finds that line. When it can't tell, nothing is marked. On a line without room for the words, only the lamp stays.
- What a step is about can be read in that step: a name or a sign is never cut by the line of the present, and nothing is written down before it has happened.
- `engine/app/style.css` reaches into every drawing, so don't use its class names (`.tape`, `.slip`, `.lcd` and so on) for something else.

## Questions and answers

- A wrong answer is only said to be wrong. The right one, and the reasons, stay on the server until the learner has found it or pressed "Show me the answer". Never send them to the page early, not even hidden.
- What was shown is marked as shown, not as solved.
- Whatever clears work asks first, says what happens, and can be undone. The safe choice comes first and has the focus. Undo is offered right after it and goes away with the next step or page. Older work waits on the Progress page, never behind a button that stays.

## Words

- Short, plain sentences in British spelling, with a capital only at the start. No dashes between parts of a sentence, no exclamation marks and no jokes about mistakes.
- A button says what it does: "Check my answer", "Put back". Use the same words for the same thing everywhere. Dates go through `when()`.
- An error says what happened and what to do next, and whether the fault is the app's or the learner's.
- The interface names no subject such as Rust. Such words come from the course and from `runners/`.

## Everyone can use it

- Everything works with the keyboard alone, and the focus is always visible. After a dialog closes, or a button disappears, the focus goes somewhere sensible.
- A control that shows only a sign on a narrow window keeps its words for screen readers. Hide them with `clip-path`, never with `display: none`.
- Use real buttons, links, lists, headings in order and `<dialog>` with `showModal()`. A picture that carries information has the same information in words.
- Text has a contrast of at least 4.5 to 1, in both lights.
- Controls are at least 44 pixels high, or 36 for quiet ones in a corner. One that looks smaller gets a larger area to press.
- It works from 400 pixels wide, without scrolling sideways. Text in a `.screen` wraps with `.out`, unless its columns matter, as in code and compiler messages. Inside a unit use container queries, because the navigation beside it can be open or closed. A media query is fine below 1080 pixels, where that navigation never stands beside the work.
- A table in a text stands on a panel (`.md .table`) and scrolls sideways inside it. The task column beside an editor has room for two short columns, so use a list for more.

## Before you call it done

1. `npm run types`, `npm test`, and `npm run play` for the units you touched. If you add a control to a unit, let its `play.ts` use it.
2. Look at screenshots yourself, enlarged where there are small parts: light and dark, 1280 and 400 pixels wide, with long titles, and with nothing in it yet. Step through a diagram in a window of 1280 by 720: the running line, its note and the buttons all have to be in view, without the page being scrolled for you first.
3. Go through it once with the keyboard only, and once with reduced motion.
4. Run axe on the page in both lights. It is not part of this repository, so load it from outside.
5. Say which browsers you tried. The learner uses a Mac, so Safari matters, and the automatic checks only cover Chrome.
6. Screenshots that you share show no answers to exercises. Use made-up content.
