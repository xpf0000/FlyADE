import { createPinia } from 'pinia'
import { createApp, nextTick } from 'vue'
import App from './App.vue'
import CaptureIcon from './CaptureIcon.vue'
import { asImageDataUrl } from './bridge'
import RectSelect from './RectSelector/RectSelect'
import { CapturerStore } from './store/app'
import flyenvLicense from './LICENSE.flyenv.txt?url&no-inline'
import htmlToImageLicense from './LICENSE.html-to-image.txt?url&no-inline'
import './capture.css'

for (const href of [flyenvLicense, htmlToImageLicense]) {
  const link = document.createElement('link')
  link.rel = 'license'
  link.href = href
  document.head.append(link)
}

const host = window.flycodeCapture
const app = createApp(App)
app.component('yb-icon', CaptureIcon)
app.use(createPinia())
app.mount('#app')

const store = CapturerStore()

window.addEventListener('keydown', async (event) => {
  if (event.key === 'Escape') {
    event.preventDefault()
    store.exitCapturer()
  } else if (
    event.key === 'Enter' &&
    !event.isComposing &&
    !store.choices &&
    !(event.target instanceof HTMLElement && event.target.closest('textarea, input, button, [contenteditable]'))
  ) {
    event.preventDefault()
    if (!RectSelect.selected && store.currentRect) {
      await RectSelect.chooseHoverRect()
    }
    void store.saveImage()
  }
}, true)

const frame = await host.getFrame().catch((error: Error) => {
  console.error('Unable to load the capture frame:', error)
  return null
})

if (frame) {
  try {
    store.mode = frame.mode
    store.language = frame.language
    store.toTerminal = frame.toTerminal
    document.documentElement.lang = frame.language
    document.title = store.text('title')
    store.magnifyingInfo.show = frame.mode === 'region'
    if ('choices' in frame) {
      RectSelect.selectAble = false
      store.choices = frame.choices
    } else {
      store.screenRect = frame.screenRect
      store.screenImage = asImageDataUrl(frame.image)
      await store.getCanvas(store.screenImage)
      await nextTick()
      await document.querySelector<HTMLImageElement>('.screen-image')?.decode()
      host.onHover((item) => {
        if (!RectSelect.selected) {
          store.currentRect = item ?? undefined
        }
      })
      window.addEventListener('resize', () => {
        if (!RectSelect.selected) store.updateViewport()
      })
    }
    host.ready()
  } catch (error) {
    console.error('Unable to prepare the capture frame:', error)
    store.exitCapturer()
  }
} else {
  store.exitCapturer()
}
