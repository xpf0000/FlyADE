<template>
  <svg
    aria-hidden="true"
    class="fill-current"
    :width="width"
    :height="height"
    :viewBox="icon.getAttribute('viewBox') ?? '0 0 1024 1024'"
    v-html="icon.innerHTML"
  ></svg>
</template>

<script setup lang="ts">
  import { computed } from 'vue'

  const props = defineProps<{ svg: string; width: string; height: string }>()
  // All SVG strings come from static FlyEnv assets imported by the toolbar.
  const icon = computed(() => new DOMParser().parseFromString(props.svg, 'image/svg+xml').documentElement)
</script>
