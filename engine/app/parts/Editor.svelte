<script lang="ts">
  import { closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
  import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
  import { bracketMatching, indentOnInput, indentUnit, syntaxHighlighting } from "@codemirror/language";
  import { setDiagnostics } from "@codemirror/lint";
  import { Compartment, EditorState, Transaction } from "@codemirror/state";
  import { drawSelection, EditorView, highlightActiveLineGutter, highlightSpecialChars, keymap, lineNumbers } from "@codemirror/view";
  import { onMount, untrack } from "svelte";
  import type { Diagnostic } from "../../types.ts";
  import { highlighters, language as load } from "../highlight.ts";

  let { value, language, path, diagnostics = [], readonly = false, onchange, onrun, label }: {
    value: string; language: string; path: string; diagnostics?: Diagnostic[]; readonly?: boolean; onchange?: (text: string) => void; onrun?: () => void; label: string;
  } = $props();
  let box: HTMLDivElement, view: EditorView;
  const support = new Compartment();

  onMount(() => {
    view = new EditorView({
      parent: box,
      state: EditorState.create({
        doc: untrack(() => value),
        extensions: [
          lineNumbers(), highlightActiveLineGutter(), highlightSpecialChars(), history(), drawSelection(), indentOnInput(), bracketMatching(), closeBrackets(), indentUnit.of("    "),
          ...highlighters.map(h => syntaxHighlighting(h)), support.of([]), EditorState.readOnly.of(untrack(() => readonly)),
          EditorView.contentAttributes.of({ "aria-label": `${untrack(() => label)}. Press Escape, then Tab, to leave the editor.`, spellcheck: "false", tabindex: "0" }),
          keymap.of([{ key: "Mod-Enter", run: () => { onrun?.(); return true; } }, ...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap, indentWithTab]),
          EditorView.updateListener.of(u => {
            if (!u.docChanged || u.transactions.every(t => t.annotation(Transaction.remote))) return;
            onchange?.(u.state.doc.toString());
          }),
        ],
      }),
    });
    load(untrack(() => language)).then(l => { if (l) view.dispatch({ effects: support.reconfigure(l) }); });
    return () => view.destroy();
  });

  // a new value from outside, such as a reset or a file that changed on disk
  $effect(() => {
    const text = value;
    if (view && text !== view.state.doc.toString()) view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text }, annotations: Transaction.remote.of(true) });
  });

  $effect(() => {
    const here = diagnostics.flatMap(d => {
      const span = d.spans.find(s => s.primary && s.path === path) ?? d.spans.find(s => s.path === path);
      return span ? [{ d, span }] : [];
    });
    const { doc } = view.state;
    const at = (line: number, column: number) => { // compilers count characters, the editor counts UTF-16 units
      const l = doc.line(Math.min(Math.max(line, 1), doc.lines));
      return Math.min(l.to, l.from + [...l.text].slice(0, column - 1).join("").length);
    };
    view.dispatch(setDiagnostics(view.state, here.map(({ d, span }) => {
      const from = at(span.line, span.column), to = Math.max(from, at(span.endLine, span.endColumn));
      return { from: from === to ? Math.max(doc.lineAt(from).from, from - 1) : from, to, severity: d.level, message: `${d.code ? `${d.code}: ` : ""}${d.message}${span.label ? `\n${span.label}` : ""}` };
    }).sort((a, b) => a.from - b.from)));
  });
</script>

<div class={["editor", { readonly }]} bind:this={box}></div>

<style>
  .editor { position: relative; background: var(--code); border-radius: 8px; box-shadow: 0 1px var(--shine); overflow: hidden }
  /* the shadow and the focus ring lie on top, so that neither the line numbers nor selected text cover them */
  .editor::after { content: ""; position: absolute; inset: 0; border-radius: inherit; box-shadow: inset 0 3px 7px #000a; pointer-events: none }
  .editor:has(:global(.cm-focused))::after { outline: 2px solid light-dark(#5d9bff, #62a0ff); outline-offset: -2px }
  .editor :global(.cm-editor) { color: var(--code-name); font: 400 14px/28px var(--fm); font-stretch: 80%; min-height: 200px; max-height: 62vh; outline: none }
  .editor :global(.cm-editor.cm-focused) { outline: none }
  .editor :global(.cm-scroller) { font: inherit; line-height: 28px; padding: 10px 0; overflow: auto; scrollbar-color: #566064 transparent }
  .editor :global(.cm-content) { padding: 0; caret-color: var(--own) }
  /* long lines scroll by under the line numbers, and fade out just before them */
  .editor :global(.cm-gutters) { background: var(--code); color: var(--com); border: 0; font-size: 12.5px } .editor :global(.cm-lineNumbers .cm-gutterElement) { padding: 0 12px 0 14px }
  .editor :global(.cm-gutters)::after { content: ""; position: absolute; inset: 0 auto 0 100%; width: 6px; background: linear-gradient(90deg, var(--code), #0000); pointer-events: none }
  .editor :global(.cm-activeLineGutter) { background: none; color: #fff }
  .editor :global(.cm-cursor) { border-left: 2px solid var(--own) }
  .editor :global(.cm-selectionBackground), .editor :global(.cm-focused .cm-selectionBackground) { background: #35444a !important }
  .editor :global(.cm-matchingBracket), .editor :global(.cm-matchingBracket *) { background: #35444a !important; color: var(--code-function) !important }
  .editor :global(.cm-lintRange-error) { background: color-mix(in srgb, var(--errc) 16%, transparent); box-shadow: inset 0 -2px var(--errc) }
  .editor :global(.cm-lintRange-warning) { background: none; box-shadow: inset 0 -2px var(--warn) }
  .editor :global(.cm-tooltip) { background: var(--key); color: var(--ink); border: 1px solid var(--edge); border-radius: 8px; box-shadow: 0 10px 26px #0006; font: 430 13px/1.55 var(--fm); font-stretch: 80%; max-width: min(560px, 80vw); overflow: hidden }
  .editor :global(.cm-diagnostic) { padding: 9px 13px; border-left: 4px solid var(--err); white-space: pre-wrap }
  .editor :global(.cm-diagnostic-warning) { border-left-color: var(--warn) }
  .readonly :global(.cm-editor) { opacity: .92 }
</style>
