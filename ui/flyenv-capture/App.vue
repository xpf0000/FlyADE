<template>
  <div class="main h-full w-full flex items-center justify-center relative">
    <section v-if="store.choices" class="window-picker" aria-labelledby="picker-title">
      <header>
        <h1 id="picker-title">{{ store.text('chooseWindow') }}</h1>
        <button type="button" class="picker-cancel" @click="store.exitCapturer">{{ store.text('cancel') }}</button>
      </header>
      <ul class="window-choices">
        <li v-for="choice in store.choices" :key="choice.id">
          <button type="button" :disabled="store.openingWindow" @click="store.openWindowChoice(choice.id)">
            <img v-if="choice.thumbnail" :src="choice.thumbnail" alt="" />
            <span :title="choice.name">{{ choice.name }}</span>
          </button>
        </li>
      </ul>
    </section>
    <img
      v-if="screenImage && !store.choices"
      style="image-rendering: high-quality"
      class="screen-image"
      :src="screenImage"
      crossorigin="anonymous"
      decoding="sync"
    />
    <div v-show="rect && !store.choices" :class="{ 'no-border': !!RectSelect?.editRect }" class="rect" :style="style">
      <img
        v-show="rectImage"
        decoding="sync"
        crossorigin="anonymous"
        :src="rectImage"
      />
    </div>
    <div v-if="store.mode === 'window' && !store.choices && !RectSelect.selected" class="window-hint">
      {{ store.text('chooseWindow') }}
      <span v-if="currentRect">{{ currentRect.name }}</span>
    </div>
    <RectSelector />
    <Magnifying />
    <SizeVM v-if="!store.choices && (store.mode === 'region' || currentRect || RectSelect.selected)" />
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

  .window-hint {
    position: fixed;
    z-index: 500;
    top: 14px;
    max-width: calc(100% - 24px);
    padding: 7px 12px;
    border-radius: 6px;
    background: #1e293b;
    color: white;
    font-size: 13px;
    pointer-events: none;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;

    span {
      margin-left: 10px;
      color: #bfdbfe;
    }
  }

  .window-picker {
    position: absolute;
    inset: 0;
    padding: 20px;
    display: flex;
    flex-direction: column;
    background: light-dark(#f1f5f9, #111827);
    color: light-dark(#0f172a, #f8fafc);
    cursor: default;

    header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding-bottom: 16px;
    }

    h1 {
      font-weight: 600;
      font-size: 17px;
    }

    .picker-cancel {
      padding: 5px 10px;
      border-radius: 5px;
      background: light-dark(#e2e8f0, #334155);
    }

    .window-choices {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(155px, 1fr));
      gap: 10px;
      align-content: start;
      overflow: auto;
      padding: 3px;
      margin: 0 -3px;

      button {
        width: 100%;
        min-height: 112px;
        padding: 7px;
        border-radius: 6px;
        background: light-dark(white, #1e293b);

        &:hover,
        &:focus-visible {
          outline: 2px solid #409eff;
        }
      }

      img {
        width: 100%;
        height: 100px;
        object-fit: contain;
      }

      span {
        display: block;
        margin-top: 6px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        font-size: 13px;
      }
    }
  }
</style>
