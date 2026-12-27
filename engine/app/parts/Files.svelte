<script lang="ts">
  import type { Diagnostic } from "../../types.ts";
  import Editor from "./Editor.svelte";
  export type Tab = { path: string; content: string; readonly?: boolean; note?: string };
  let { tabs, language, diagnostics = [], onchange, onrun, onadd }: { tabs: Tab[]; language: string; diagnostics?: Diagnostic[]; onchange: (path: string, text: string) => void; onrun: () => void; onadd?: (path: string) => string | undefined } = $props();
  let open = $state<string>(), adding = $state(false), name = $state(""), complaint = $state<string>();
  const tab = $derived(tabs.find(t => t.path === open) ?? tabs[0]);
  const errors = (path: string) => diagnostics.filter(d => d.level === "error" && d.spans.some(s => s.primary && s.path === path)).length;
  function add(e: SubmitEvent) { e.preventDefault(); complaint = onadd!(name.trim()); if (!complaint) { open = name.trim(); adding = false; name = ""; } }
</script>

{#if tabs.length > 1 || onadd}
  <div class="tabs">
    <div role="tablist" aria-label="Files">
    {#each tabs as t (t.path)}
      <button role="tab" aria-selected={t === tab} onclick={() => { open = t.path; }}>{t.path}{#if t.note}<small>{t.note}</small>{/if}{#if errors(t.path)}<i aria-label="has errors"></i>{/if}</button>
    {/each}
    </div>
    {#if onadd}<button onclick={() => { adding = !adding; }}>Add file</button>{/if}
  </div>
  {#if adding}<form class="row" onsubmit={add}><input aria-label="Path of the new file" placeholder={`src/name${/\.\w+$/.exec(tabs[0].path)?.[0] ?? ""}`} bind:value={name} /><button class="button">Add</button>{#if complaint}<span class="no">{complaint}</span>{/if}</form>{/if}
{/if}
{#key tab.path}<Editor value={tab.content} path={tab.path} {language} {diagnostics} readonly={tab.readonly} label="Code in {tab.path}" onchange={text => onchange(tab.path, text)} {onrun} />{/key}

<style>
  .tabs { margin: 0 -4px 2px 0 } .tabs > div { display: inline } /* so that "Add file" follows the last name in the same row */
  .tabs button { display: inline-flex; vertical-align: top; margin: 0 4px 4px 0; align-items: center; gap: 8px; min-height: 38px; padding: 0 13px; border: 0; border-radius: 7px; background: none; font: 500 13px/1 var(--fm); font-stretch: 80%; color: var(--mut) }
  .tabs button:hover { background: var(--pn2); color: var(--ink) } .tabs [aria-selected=true], .tabs [aria-selected=true]:hover { background: var(--code); color: var(--cink); box-shadow: 0 1px var(--shine) }
  small { font: 13px/1 var(--f) } i { width: 9px; height: 9px; border-radius: 50%; background: var(--errc); box-shadow: 0 0 7px var(--errc) }
  form { margin-bottom: 8px } input { min-height: 44px; padding: 0 12px; border: 1px solid var(--edge); border-radius: 7px; background: var(--key); font-family: var(--fm); font-stretch: 80%; font-size: 14px }
</style>
