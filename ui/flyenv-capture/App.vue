<template>
  <div class="main h-full w-full flex items-center justify-center relative">
    <img
      v-if="screenImage"
      class="screen-image"
      :style="screenImageSize"
      :src="screenImage"
      crossorigin="anonymous"
      decoding="sync"
    />
    <div v-show="rect" :class="{ 'no-border': !!RectSelect?.editRect }" class="rect" :style="style">
      <img
        v-show="rectImage"
        decoding="sync"
        crossorigin="anonymous"
        :src="rectImage"
      />
    </div>
    <RectSelector />
    <Magnifying />
    <SizeVM />
    <CapturerToolVM />
    <div
      v-if="store.saveError"
      role="alert"
      class="fixed z-[10000] bottom-4 max-w-[calc(100%-2rem)] rounded-md bg-slate-100 px-3 py-2 text-sm dark:bg-gray-800"
    >
      {{ store.saveError }}
    </div>
  </div>
</template>

<script lang="ts" setup>
  import { computed, onBeforeUnmount } from 'vue'
  import type { ComputedRef } from 'vue'
  import { CapturerStore } from './store/app'
  import type { Rect } from './store/app'
  import RectSelector from './RectSelector/selector.vue'
  import Magnifying from './magnifying.vue'
  import SizeVM from './size.vue'
  import RectSelect from './RectSelector/RectSelect'
  import CapturerToolVM from './tools/index.vue'

  const store = CapturerStore()
  const currentRect = computed(() => {
    return store?.currentRect
  })
  const rectImage = computed(() => {
    return store.windowImages?.[currentRect?.value?.id ?? 0]
  })
  const rect: ComputedRef<Rect | undefined> = computed(() => {
    return store?.currentRect?.bounds
  })
  const screenImage = computed(() => {
    return store.screenImage
  })
  const screenImageSize = computed(() => store.screenRect ? {
    width: `${store.screenRect.width / store.scaleFactor}px`,
    height: `${store.screenRect.height / store.scaleY}px`
  } : undefined)
  const style = computed(() => {
    if (!rect.value?.width) {
      return {
        left: '-1px',
        top: '-1px',
        width: '1px',
        height: '1px'
      }
    }
    return {
      left: `${rect.value?.x}px`,
      top: `${rect.value?.y}px`,
      width: `${rect.value?.width}px`,
      height: `${rect.value?.height}px`
    }
  })

  window.addEventListener('mousemove', store.onWindowMouseMove)

  onBeforeUnmount(() => {
    window.removeEventListener('mousemove', store.onWindowMouseMove)
  })
</script>

<style lang="scss">
  * {
    user-select: none !important;
  }

  html,
  body,
  #app {
    height: 100%;
    width: 100%;
    min-height: 100vh;
    min-width: 100vw;
    overflow: hidden;
    background: transparent;
    padding: 0;
    margin: 0;

    &::-webkit-scrollbar {
      display: none;
    }
  }

  #app {
    position: relative;
    z-index: 50;

    .main {
      .screen-image {
        position: fixed;
        inset: 0;
        width: 100%;
        height: 100%;
        image-rendering: high-quality;
        z-index: -1;
      }

      .rect {
        position: fixed;
        z-index: 50;
        background: transparent;
        /* 使用超大box-shadow创建遮罩效果 */
        box-shadow: 0 0 0 100vmax rgba(0, 0, 0, 0.4);
        //pointer-events: none;

        &:after {
          content: '';
          position: absolute;
          inset: 0;
          border: 2px solid #409eff;
          z-index: 100;
        }

        > img {
          width: 100%;
          height: 100%;
          z-index: -1;
          image-rendering: high-quality;
        }

        &.no-border {
          box-shadow: none;

          &:after {
            display: none;
          }
        }
      }
    }
  }

  .capture-edit-textarea {
    &:after {
      content: '';
      position: absolute;
      inset: 0;
      border: 2px solid #333333;
      pointer-events: none;
    }
  }

  .capturer-shape-canvas {
    position: absolute;
    left: 0;
    top: 0;
    pointer-events: none;
  }

</style>
