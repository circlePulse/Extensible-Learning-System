<script lang="ts">
  // The way out when the app may be wrong: keep the code for review and move on.
  let { onsend }: { onsend: (note: string) => Promise<unknown> } = $props();
  let open = $state(false), note = $state(""), busy = $state(false);
</script>

{#if !open}
  <button class="link" onclick={() => { open = true; }}>I think my answer is right</button>
{:else}
  <form onsubmit={async e => { e.preventDefault(); busy = true; await onsend(note); busy = false; }}>
    <label for="why">Your code will be saved under Set aside, and you can move on. What makes you think it is right? (optional)</label>
    <textarea id="why" rows="3" bind:value={note} maxlength="2000"></textarea>
    <p class="row"><button class="button" disabled={busy}>{busy ? "Saving…" : "Save it and move on"}</button> <button type="button" class="link" onclick={() => { open = false; }}>Keep working</button></p>
  </form>
{/if}

<style>
  form { display: grid; gap: 10px; max-width: 60ch; animation: rise .25s var(--out) } textarea { width: 100%; padding: 10px 12px; border: 1px solid var(--edge); border-radius: 7px; background: var(--key); resize: vertical }
</style>
