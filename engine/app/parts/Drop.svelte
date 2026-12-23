<script lang="ts">
  // A place to drop a file or a folder, or to choose one. The cable plugs in while something is held over it.
  import type { Snippet } from "svelte";
  import { largestUpload, mostFiles, needed } from "../../limits.ts";
  import Patch from "./Patch.svelte";
  export type Chosen = { path: string; file: File };
  let { accept, button, folder, busy = false, onchoose, children }: { accept: string; button: string; folder?: string; busy?: boolean; onchoose: (files: Chosen[]) => void; children: Snippet } = $props();
  let over = $state(0), reading = $state(false), fault = $state(""), one = $state<HTMLInputElement>()!, many = $state<HTMLInputElement>();

  function choose(all: Chosen[]) {
    const files = all.length === 1 ? all : all.filter(f => needed(f.path));
    fault = !files.length ? "There is nothing in it that the app can use."
      : files.length > mostFiles || files.reduce((n, f) => n + f.file.size, 0) > largestUpload * .95 ? "That is far more than the app can take. Did you choose the right one?" : "";
    if (!fault) onchoose(files);
  }
  function picked(input: HTMLInputElement) {
    const files = [...input.files ?? []].map(file => ({ path: file.webkitRelativePath || file.name, file }));
    input.value = ""; // so that the same file can be chosen again after it was changed
    if (files.length) choose(files);
  }
  async function walk(e: FileSystemEntry, found: Chosen[]) {
    const path = e.fullPath.slice(1);
    if (found.length > mostFiles) return;
    if (e.isFile) { found.push({ path, file: await new Promise<File>((ok, no) => (e as FileSystemFileEntry).file(ok, no)) }); return; }
    if (!needed(path)) return;
    const reader = (e as FileSystemDirectoryEntry).createReader();
    // a folder is handed over in portions, and an empty one means the end
    for (;;) {
      const some = await new Promise<FileSystemEntry[]>((ok, no) => reader.readEntries(ok, no));
      if (!some.length) return;
      for (const x of some) await walk(x, found);
    }
  }
  async function dropped(e: DragEvent) {
    e.preventDefault(); over = 0;
    if (busy || reading) return;
    const entries = [...e.dataTransfer?.items ?? []].filter(i => i.kind === "file").map(i => i.webkitGetAsEntry()).filter(x => x !== null);
    const [plain] = e.dataTransfer?.files ?? [];
    if (!entries.length) { if (plain) choose([{ path: plain.name, file: plain }]); return; }
    if (entries.length > 1) { fault = "Drop one thing at a time."; return; }
    if (entries[0].isDirectory && !folder) { fault = "This is a folder. Choose a file instead."; return; }
    const found: Chosen[] = [];
    reading = true;
    try { await walk(entries[0], found); choose(found); } catch { fault = "It could not be read. Try the button instead."; }
    reading = false;
  }
</script>

<!-- a page that is not a target for files would open the file instead, and the app would be gone -->
<svelte:window ondragover={e => e.preventDefault()} ondrop={e => e.preventDefault()} />

<!-- svelte-ignore a11y_no_static_element_interactions (dropping is a shortcut; the buttons do the same) -->
<div class={["well drop", { over }]} ondragenter={() => { over++; }} ondragleave={() => { over = Math.max(0, over - 1); }} ondrop={dropped}>
  <Patch done={over > 0 || busy || reading} cord="var(--own)" />
  <div class="text">{@render children()}</div>
  <p class="row">
    <button class="button" disabled={busy || reading} onclick={() => one.click()}>{busy || reading ? "Reading…" : button}</button>
    {#if folder}<button class="button" disabled={busy || reading} onclick={() => many?.click()}>{folder}</button>{/if}
  </p>
  <input type="file" {accept} hidden bind:this={one} onchange={() => picked(one)} />
  {#if folder}<input type="file" webkitdirectory hidden bind:this={many} onchange={() => picked(many!)} />{/if}
</div>
{#if fault}<p class="slip alert gap" role="alert">{fault}</p>{/if}

<style>
  .drop { display: flex; flex-wrap: wrap; align-items: center; gap: 14px 24px; margin-top: 18px; padding: 18px 22px; transition: box-shadow .15s } .over { box-shadow: inset 0 2px 5px #0b101333, 0 0 0 3px var(--own) }
  .text { flex: 1 1 260px } .text :global(p) { max-width: 60ch }
</style>
