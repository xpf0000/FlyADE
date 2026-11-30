<template>
  <div
    v-if="CapurerTool.style"
    role="toolbar"
    :aria-label="store.text('tools')"
    @mousedown.prevent
    ref="tool"
    :style="CapurerTool.style"
    class="bg-slate-100 dark:bg-gray-800 rounded-[6px] flex items-center justify-between gap-3 p-[6px] z-[9999] fixed"
  >
    <div class="flex items-center gap-2">
      <button
        type="button"
        :aria-label="store.text('rectangle')"
        :title="store.text('rectangle')"
        :aria-pressed="CapurerTool.tool === 'square'"
        class="w-[24px] tool-item h-[24px] p-[3px] rounded-[4px] flex items-center justify-center hover:bg-slate-200 dark:hover:bg-slate-600"
        :class="{
          active: CapurerTool.tool === 'square',
          [`bg-[#409EFF33]`]: CapurerTool.tool === 'square'
        }"
        @click.stop="updateTool('square')"
      >
        <yb-icon
          :class="{
            [`text-[#409EFF]`]: CapurerTool.tool === 'square'
          }"
          :svg="icon_fangkuang"
          width="16"
          height="16"
        />
      </button>
      <button
        type="button"
        :aria-label="store.text('ellipse')"
        :title="store.text('ellipse')"
        :aria-pressed="CapurerTool.tool === 'circle'"
        class="w-[24px] tool-item h-[24px] p-[3px] rounded-[4px] flex items-center justify-center hover:bg-slate-200 dark:hover:bg-slate-600"
        :class="{
          active: CapurerTool.tool === 'circle',
          [`bg-[#409EFF33]`]: CapurerTool.tool === 'circle'
        }"
        @click.stop="updateTool('circle')"
      >
        <yb-icon
          :class="{
            [`text-[#409EFF]`]: CapurerTool.tool === 'circle'
          }"
          :svg="icon_yuanxing"
          width="16"
          height="16"
        />
      </button>
      <button
        type="button"
        :aria-label="store.text('arrow')"
        :title="store.text('arrow')"
        :aria-pressed="CapurerTool.tool === 'arrow'"
        class="w-[24px] tool-item h-[24px] p-[3px] rounded-[4px] flex items-center justify-center hover:bg-slate-200 dark:hover:bg-slate-600"
        :class="{
          active: CapurerTool.tool === 'arrow',
          [`bg-[#409EFF33]`]: CapurerTool.tool === 'arrow'
        }"
        @click.stop="updateTool('arrow')"
      >
        <yb-icon
          :class="{
            [`text-[#409EFF]`]: CapurerTool.tool === 'arrow'
          }"
          class="p-[1px]"
          :svg="icon_jiantou"
          width="16"
          height="16"
        />
      </button>
      <button
        type="button"
        :aria-label="store.text('pen')"
        :title="store.text('pen')"
        :aria-pressed="CapurerTool.tool === 'draw'"
        class="w-[24px] tool-item h-[24px] p-[3px] rounded-[4px] flex items-center justify-center hover:bg-slate-200 dark:hover:bg-slate-600"
        :class="{
          active: CapurerTool.tool === 'draw',
          [`bg-[#409EFF33]`]: CapurerTool.tool === 'draw'
        }"
        @click.stop="updateTool('draw')"
      >
        <yb-icon
          :class="{
            [`text-[#409EFF]`]: CapurerTool.tool === 'draw'
          }"
          class="p-[1px]"
          :svg="icon_pen"
          width="16"
          height="16"
        />
      </button>
      <button
        type="button"
        :aria-label="store.text('mosaic')"
        :title="store.text('mosaic')"
        :aria-pressed="CapurerTool.tool === 'mask'"
        class="w-[24px] tool-item h-[24px] p-[3px] rounded-[4px] flex items-center justify-center hover:bg-slate-200 dark:hover:bg-slate-600"
        :class="{
          active: CapurerTool.tool === 'mask',
          [`bg-[#409EFF33]`]: CapurerTool.tool === 'mask'
        }"
        @click.stop="updateTool('mask')"
      >
        <yb-icon
          :class="{
            [`text-[#409EFF]`]: CapurerTool.tool === 'mask'
          }"
          :svg="icon_masaike"
          width="16"
          height="16"
        />
      </button>
      <button
        type="button"
        :aria-label="store.text('text')"
        :title="store.text('text')"
        :aria-pressed="CapurerTool.tool === 'text'"
        class="w-[24px] tool-item h-[24px] p-[3px] rounded-[4px] flex items-center justify-center hover:bg-slate-200 dark:hover:bg-slate-600"
        :class="{
          active: CapurerTool.tool === 'text',
          [`bg-[#409EFF33]`]: CapurerTool.tool === 'text'
        }"
        @click.stop="updateTool('text')"
      >
        <yb-icon
          :class="{
            [`text-[#409EFF]`]: CapurerTool.tool === 'text'
          }"
          class="p-[2px]"
          :svg="icon_text"
          width="16"
          height="16"
        />
      </button>
      <button
        type="button"
        :aria-label="store.text('number')"
        :title="store.text('number')"
        :aria-pressed="CapurerTool.tool === 'tag'"
        class="w-[24px] tool-item h-[24px] p-[3px] rounded-[4px] flex items-center justify-center hover:bg-slate-200 dark:hover:bg-slate-600"
        :class="{
          active: CapurerTool.tool === 'tag',
          [`bg-[#409EFF33]`]: CapurerTool.tool === 'tag'
        }"
        @click.stop="updateTool('tag')"
      >
        <yb-icon
          :class="{
            [`text-[#409EFF]`]: CapurerTool.tool === 'tag'
          }"
          :svg="icon_tag"
          width="16"
          height="16"
        />
      </button>
    </div>
    <div class="h-[16px] w-[1px] bg-gray-200"></div>
    <div class="flex items-center gap-2">
      <button
        type="button"
        :aria-label="store.text('undo')"
        :title="store.text('undo')"
        :disabled="!canGoBack"
        class="w-[24px] h-[24px] p-[3px] rounded-[4px] flex items-center justify-center hover:bg-slate-200 dark:hover:bg-slate-600"
        @click.stop="goBack"
      >
        <yb-icon
          :class="{
            'opacity-35': !canGoBack
          }"
          :svg="icon_goback"
          width="16"
          height="16"
        />
      </button>
      <button
        type="button"
        :aria-label="store.text(store.toTerminal ? 'saveAsTerminal' : 'saveAs')"
        :title="store.text(store.toTerminal ? 'saveAsTerminal' : 'saveAs')"
        :disabled="store.saving"
        class="w-[24px] h-[24px] p-[3px] rounded-[4px] flex items-center justify-center hover:bg-slate-200 dark:hover:bg-slate-600"
        @click.stop="store.saveImage(false)"
      >
        <yb-icon :svg="icon_dosave" width="16" height="16" />
      </button>
    </div>
    <div class="h-[16px] w-[1px] bg-gray-200"></div>
    <div class="flex items-center gap-2">
      <button
        type="button"
        :aria-label="store.text('cancel')"
        :title="store.text('cancel')"
        class="w-[24px] h-[24px] p-[3px] rounded-[4px] flex items-center justify-center hover:bg-slate-200 dark:hover:bg-slate-600"
        @click.stop="exitCapturer"
      >
        <Close width="16" height="16" />
      </button>
      <button
        type="button"
        :aria-label="store.text(store.toTerminal ? 'send' : 'save')"
        :title="store.text(store.toTerminal ? 'send' : 'save')"
        :disabled="store.saving"
        class="w-[24px] h-[24px] p-[3px] rounded-[4px] flex items-center justify-center hover:bg-slate-200 dark:hover:bg-slate-600"
        @click.stop="store.saveImage(true)"
      >
        <Check width="16" height="16" />
      </button>
    </div>
    <ColorAndWidth v-if="['square', 'circle', 'arrow', 'draw'].includes(CapurerTool.tool)" />
    <TextVM v-else-if="CapurerTool.tool === 'text' || CapurerTool.tool === 'tag'" />
    <MaskVM v-else-if="CapurerTool.tool === 'mask'" />
  </div>
</template>
<script lang="ts" setup>
  import icon_dosave from '../assets/dosave.svg?raw'
  import icon_fangkuang from '../assets/fangkuang.svg?raw'
  import icon_goback from '../assets/goback.svg?raw'
  import icon_jiantou from '../assets/jiantou.svg?raw'
  import icon_masaike from '../assets/masaike.svg?raw'
  import icon_pen from '../assets/pen.svg?raw'
  import icon_tag from '../assets/tag.svg?raw'
  import icon_text from '../assets/text.svg?raw'
  import icon_yuanxing from '../assets/yuanxing.svg?raw'
  import { computed, nextTick, ref } from 'vue'
  import { Check, Close } from '@element-plus/icons-vue'
  import ColorAndWidth from './colorAndWidth.vue'
  import MaskVM from './Mask.vue'
  import TextVM from './Text.vue'
  import CapurerTool from './tools'
  import RectCanvasStore from '../RectCanvas/RectCanvas'
  import { CapturerStore } from '../store/app'

  const store = CapturerStore()

  const tool = ref<HTMLElement>()

  const updateTool = (t: any) => {
    CapurerTool.updateTool(t)
    nextTick(() => {
      const item = tool.value?.querySelector('.tool-item.active')
      if (item) {
        const itemRect = item.getBoundingClientRect()
        CapurerTool.toolArrowCenter = itemRect.left + itemRect.width / 2
      }
    })
  }

  const canGoBack = computed(() => {
    return RectCanvasStore.history.length > 0 || RectCanvasStore.shape.some((shape) => !shape.historyAdded)
  })

  const goBack = () => {
    if (!canGoBack.value) {
      return
    }
    RectCanvasStore.historyDoBack()
  }

  const exitCapturer = () => {
    store.exitCapturer()
  }
</script>
