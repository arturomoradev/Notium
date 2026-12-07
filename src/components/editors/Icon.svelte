<script lang="ts">
  import { ICON_VIEWBOX, icons } from "../../lib/icons";

  interface Props {
    name: string;
    size?: number;
  }

  let { name, size = 20 }: Props = $props();
  const markup = $derived(icons[name] ?? "");
</script>

<svg
  class="notium-icon"
  style="--icon-size: {size}px"
  viewBox={ICON_VIEWBOX}
  width={size}
  height={size}
  fill="currentColor"
  aria-hidden="true"
>
  <!-- `markup` comes from the static icon table in lib/icons.ts, never from user content. -->
  <!-- eslint-disable-next-line svelte/no-at-html-tags -->
  {@html markup}
</svg>
