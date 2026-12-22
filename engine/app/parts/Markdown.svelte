<script lang="ts" module>
  import MarkdownIt from "markdown-it";
  const md = new MarkdownIt({ html: false, linkify: false, typographer: false });
  // links leave the app, so they open in their own tab
  md.renderer.rules.link_open = (t, i, o, _, self) => { t[i].attrSet("target", "_blank"); t[i].attrSet("rel", "noreferrer"); return self.renderToken(t, i, o); };
</script>
<script lang="ts">
  let { text, inline = false }: { text: string; inline?: boolean } = $props();
</script>

{#if inline}{@html md.renderInline(text)}{:else}<div class="md">{@html md.render(text)}</div>{/if}
