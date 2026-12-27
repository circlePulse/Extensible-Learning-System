<script lang="ts" module>
  import type { LanguageSupport } from "@codemirror/language";
  import MarkdownIt from "markdown-it";
  import { SvelteMap } from "svelte/reactivity";
  import { colour, language } from "../highlight.ts";
  const md = new MarkdownIt({ html: false, linkify: false, typographer: false });
  // A block of code marked with the name of a language gets the colours of the editor. Any other block, such as output, stays plain.
  // The first text that needs a language is drawn plain, and again as soon as the language is there.
  const languages = new SvelteMap<string, LanguageSupport>(), asked = new Set<string>();
  function highlight(code: string, mark: string) {
    const known = languages.get(mark);
    if (mark && !asked.has(mark)) { asked.add(mark); language(mark).then(l => { if (l) languages.set(mark, l); }); }
    return known ? colour(code, known).map(row => row.map(p => `<span class="${p.style}">${md.utils.escapeHtml(p.text)}</span>`).join("")).join("\n") : "";
  }
  md.set({ highlight });
  // a wide block scrolls sideways, so the keyboard has to reach it
  const fence = md.renderer.rules.fence!;
  md.renderer.rules.fence = (...a) => fence(...a).replace("<pre>", `<pre tabindex="0">`);
  md.renderer.rules.table_open = () => `<div class="table" tabindex="0"><table>`; md.renderer.rules.table_close = () => "</table></div>";
  // Code inside a sentence breaks at its spaces only, and short code not at all: "&[i32]" or "->" in two halves is hard to read.
  md.renderer.rules.code_inline = (t, i) => {
    const code = t[i].content, whole = (part: string) => part.length <= 24 ? `<span class="whole">${md.utils.escapeHtml(part)}</span>` : md.utils.escapeHtml(part);
    return `<code>${code.length <= 24 ? whole(code) : code.split(/( +)/).map(part => part.trim() ? whole(part) : part).join("")}</code>`;
  };
  // links leave the app, so they open in their own tab
  md.renderer.rules.link_open = (t, i, o, _, self) => { t[i].attrSet("target", "_blank"); t[i].attrSet("rel", "noreferrer"); return self.renderToken(t, i, o); };
  // the page has the only h1, and a text's own headings start right below it, whichever level the course writes them at
  const heading = (t: any[], i: number, o: any, _: any, self: any) => { t[i].tag = `h${Math.max(2, t[i].markup.length - 1)}`; return self.renderToken(t, i, o); };
  md.renderer.rules.heading_open = md.renderer.rules.heading_close = heading;
</script>
<script lang="ts">
  let { text, inline = false }: { text: string; inline?: boolean } = $props();
</script>

{#if inline}{@html md.renderInline(text)}{:else}<div class="md">{@html md.render(text)}</div>{/if}
