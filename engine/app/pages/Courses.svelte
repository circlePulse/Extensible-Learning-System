<script lang="ts">
  import type { Offer } from "../../library.ts";
  import { api } from "../api.ts";
  import Drop, { type Chosen } from "../parts/Drop.svelte";
  import Meter from "../parts/Meter.svelte";
  type Item = { id?: string; title?: string; summary?: string; units?: number; done?: number; folder?: string; errors?: string[] };
  let { only = false }: { only?: boolean } = $props(); // go straight to the course if there is only one
  let items = $state<Item[]>(), place = $state("");
  let fault = $state(""), problem = $state(""), busy = $state(false), offer = $state.raw<Offer>(), added = $state<{ id: string; title: string }>();
  const load = () => api<Item[]>("courses").then(all => {
    if (only && all.length === 1 && all[0].id) location.replace(`#/${all[0].id}`);
    else items = all;
  }, e => { fault = e.message; });
  load();
  api<{ folder: string }>("library").then(l => { place = l.folder; }, () => {});

  const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
  async function attempt(act: () => Promise<unknown>) {
    if (busy) return;
    busy = true; problem = "";
    try { await act(); } catch (e) { problem = (e as Error).message; }
    busy = false;
  }
  const look = (files: Chosen[]) => attempt(async () => {
    const form = new FormData();
    form.append("paths", JSON.stringify(files.map(f => f.path)));
    for (const f of files) form.append("file", f.file);
    offer = added = undefined;
    offer = await api<Offer>("library/look", form);
  });
  const accept = () => attempt(async () => { const { id } = await api("library/add", { token: offer!.token }); added = { id, title: offer!.title }; offer = undefined; await load(); });
  const drop = () => attempt(async () => { const { token } = offer!; offer = undefined; if (token) await api("library/discard", { token }); });
  const changes = (r: NonNullable<Offer["replaces"]>) => [r.changed && `changes ${count(r.changed, "unit")}`, r.added && `adds ${r.added}`, r.removed && `takes away ${r.removed}`].filter(Boolean).join(", ") || "has the same units";
</script>

{#if fault}<section class="panel"><p>{fault}</p></section>{/if}
{#each items ?? [] as c}
  <section class="panel">
    {#if c.errors}
      <h1>This course has mistakes in it</h1>
      <p class="gap">Nothing here is your fault. The course file needs fixing: <code>{c.folder}</code></p>
      <ul class="plain gap">{#each c.errors as e}<li><code>{e}</code></li>{/each}</ul>
    {:else}
      <h1>{c.title}</h1>
      <p class="gap">{c.summary}</p>
      <p class="progress"><a class="button main" href="#/{c.id}">Open</a><Meter value={c.done ?? 0} total={c.units ?? 0} label="{c.done} of {c.units} units finished" /><span aria-hidden="true">{c.done} of {c.units} units finished</span></p>
    {/if}
  </section>
{/each}

{#if items}
  <section class="panel">
    <h1>Add a course</h1>
    {#if added}<div class="lcd gap told" role="status"><p><b>{added.title}</b> is added.</p><a class="button" href="#/{added.id}">Open it</a></div>{/if}
    {#if !offer}
      <Drop accept=".zip,.json,application/zip,application/json" button="Choose a zip file" folder="Choose a folder" {busy} onchoose={look}>
        <p>Drop a course here, as a zip file or a folder. You will see what it is before it is added.</p>
      </Drop>
      {#if place}<p class="small gap">Added courses are kept in <code>{place}</code>. To remove one, delete its folder there.</p>{/if}
    {:else if offer.errors.length}
      <h2 class="gap">{offer.title ? `“${offer.title}” can't be added` : "This course can't be added"}</h2>
      <p class="gap">The mistakes are in the course, not in anything you did. Whoever made it can fix them with this list.</p>
      <ul class="plain gap" data-errors>{#each offer.errors.slice(0, 12) as e}<li><code>{e}</code></li>{/each}</ul>
      {#if offer.errors.length > 12}<p class="small gap">And {offer.errors.length - 12} more.</p>{/if}
      <p class="gap row"><button class="button" onclick={drop}>Choose another</button></p>
    {:else}
      <div class="well offer">
        <h2>{offer.title}</h2><p>{offer.summary}</p>
        <p class="small">{count(offer.units!, "unit")} in {count(offer.modules!, "module")}. Language of its code: {offer.language}.</p>
        {#if offer.replaces}<p>You have this course already. This version {changes(offer.replaces)}. Your progress stays.</p>{/if}
        {#if offer.unchecked}<p>{offer.unchecked === offer.units ? "None of its units have" : offer.unchecked === 1 ? "1 unit has not" : `${offer.unchecked} units have not`} passed the course check yet. They stay closed until you run it under Setup and checks.</p>{/if}
      </div>
      <div class="warning"><i></i><div><b>Only add a course from someone you trust.</b><p>A course contains code, and the app runs it on this computer. That code can do whatever a program you start yourself can do, such as read, change or delete your files. Nothing in this course has run yet.</p></div></div>
      <p class="gap row"><button class="button main" disabled={busy} onclick={accept} data-action="add-course">{busy ? "Adding…" : offer.replaces ? "I trust it, use this version" : "I trust it, add it"}</button><button class="button" disabled={busy} onclick={drop}>Cancel</button></p>
    {/if}
    {#if problem}<p class="lcd gap" role="alert">{problem}</p>{/if}
  </section>
{/if}

<style>
  .progress { display: flex; flex-wrap: wrap; align-items: center; gap: 12px 20px; margin-top: 20px } .progress :global(.meter) { flex: 1 1 200px }
  .told { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px 24px } .told, .offer { animation: rise .3s var(--out) }
  .offer { display: grid; gap: 8px; margin-top: 18px; padding: 20px 24px } .offer > * { max-width: 70ch } .offer .small { margin: 0 }
  .warning { display: flex; gap: 14px; margin-top: 16px; padding: 16px 20px; border-radius: 8px; background: light-dark(#fff3cf, #3a311a); box-shadow: inset 0 0 0 1px light-dark(#d9a51499, #d9a51455) } .warning i { flex: none; width: 12px; height: 12px; margin-top: 7px; border-radius: 50%; background: var(--warn); box-shadow: 0 0 8px #d9a51488 } .warning p { max-width: 70ch }
</style>
