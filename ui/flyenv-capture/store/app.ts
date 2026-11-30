import { defineStore } from 'pinia'
import { nextTick } from 'vue'
import RectSelect from '../RectSelector/RectSelect'
import RectCanvas from '../RectCanvas/RectCanvas'
import { asImageDataUrl } from '../bridge'
import type { WindowChoice } from '../bridge'
import { captureText } from '../../../desktop/capture-language.mjs'
import { loadImage } from '../util/Index'

export type Rect = {
  x: number
  y: number
  width: number
  height: number
}

export type WindowBoundAndInfo = {
  id: number
  bounds: Rect
  name: string
}

export interface MagnifyingInfo {
  show: boolean
  point: {
    x: number
    y: number
    showX: number
    showY: number
  }
  hex: string
  rgb: string
  image: string
  componentWidth: number
  componentHeight: number
}

export interface State {
  mode: 'region' | 'window'
  language: string
  toTerminal: boolean
  choices?: WindowChoice[]
  openingWindow: boolean
  screenRect: Rect | undefined
  currentRect?: WindowBoundAndInfo
  screenImage?: string
  windowImages: Record<number, string>
  magnifyingInfo: MagnifyingInfo
  scaleFactor: number
  scaleY: number
  saving: boolean
  saveError: string
}

const state: State = {
  mode: 'region',
  language: 'zh-CN',
  toTerminal: true,
  openingWindow: false,
  screenRect: undefined,
  currentRect: undefined,
  screenImage: undefined,
  windowImages: {},
  magnifyingInfo: {
    show: true,
    point: {
      x: 0,
      y: 0,
      showX: 0,
      showY: 0
    },
    hex: '',
    rgb: '',
    image: '',
    componentWidth: 0,
    componentHeight: 0
  },
  scaleFactor: 1,
  scaleY: 1,
  saving: false,
  saveError: ''
}

export const CapturerStore = defineStore('capturerStore', {
  state: (): State => state,
  getters: {},
  actions: {
    text(key: string) {
      return captureText(this.language, key)
    },
    updateViewport() {
      if (this.screenRect) {
        this.scaleFactor = this.screenRect.width / window.innerWidth
        this.scaleY = this.screenRect.height / window.innerHeight
      }
    },

    async loadWindow(item: WindowBoundAndInfo) {
      try {
        const image = await window.flycodeCapture.getWindow(item.id)
        if (image && this.screenImage) {
          const url = asImageDataUrl(image)
          const decoded = await loadImage(url)
          const { x, y, width, height } = item.bounds
          const aspect = decoded.naturalWidth * this.scaleY / (decoded.naturalHeight * this.scaleFactor)
          const fittedWidth = Math.min(width, height * aspect)
          const fittedHeight = fittedWidth / aspect
          const fitted = {
            x: x + (width - fittedWidth) / 2,
            y: y + (height - fittedHeight) / 2,
            width: fittedWidth,
            height: fittedHeight,
          }
          await this.getCanvas(this.screenImage, decoded, fitted, item.id)
          this.windowImages[item.id] = url
          return fitted
        }
      } catch (error) {
        console.warn('Unable to load the window preview:', error)
      }
      return null
    },

    async openWindowChoice(id: number) {
      if (this.openingWindow) return
      this.openingWindow = true
      this.saveError = ''
      try {
        const data = await window.flycodeCapture.getWindow(id)
        if (!data) throw new Error(this.text('windowError'))
        this.screenImage = asImageDataUrl(data)
        await this.getCanvas(this.screenImage)
        this.choices = undefined
        await nextTick()
        await document.querySelector<HTMLImageElement>('.screen-image')?.decode()
        this.updateViewport()
        RectSelect.selectFrame(-1)
      } catch (error) {
        console.error('Unable to open the selected window:', error)
        this.saveError = this.text('windowError')
      } finally {
        this.openingWindow = false
      }
    },
    /**
     * 鼠标移动时，获取坐标，坐标点的hex，rgb色值，从ScreenStore.canvas获取放大镜效果的图片
     * 获取到的数据，写入magnifyingInfo
     * @param e
     */
    onWindowMouseMove(e: MouseEvent) {
      if (!this.magnifyingInfo?.show || !ScreenStore.canvas) {
        return
      }
      try {
        const canvas = ScreenStore.canvas
        const ctx = canvas.getContext('2d')

        if (!ctx) {
          console.warn('无法获取Canvas上下文')
          return
        }

        const x = Math.min(canvas.width - 1, Math.max(0, Math.floor(e.clientX * this.scaleFactor)))
        const y = Math.min(canvas.height - 1, Math.max(0, Math.floor(e.clientY * this.scaleY)))

        // 1. 更新鼠标坐标
        this.magnifyingInfo.point = {
          x: e.clientX,
          y: e.clientY,
          showX: x,
          showY: y
        }

        // 2. 获取鼠标位置像素颜色
        const pixelData = ctx.getImageData(x, y, 1, 1).data
        const [r, g, b] = pixelData

        // 3. 转换为RGB格式
        this.magnifyingInfo.rgb = `${r}, ${g}, ${b}`

        // 4. 转换为HEX格式
        this.magnifyingInfo.hex = this.rgbToHex(r, g, b)

        // 5. 生成放大镜效果的图片
        this.magnifyingInfo.image = this.getMagnifyingGlassImage(x, y, canvas)
      } catch (error) {
        console.error('鼠标移动处理出错:', error)
      }
    },

    /**
     * 将RGB颜色转换为HEX格式
     * @param r 红色值 (0-255)
     * @param g 绿色值 (0-255)
     * @param b 蓝色值 (0-255)
     * @returns HEX颜色字符串
     */
    rgbToHex(r: number, g: number, b: number): string {
      return (
        '#' +
        r.toString(16).padStart(2, '0') +
        g.toString(16).padStart(2, '0') +
        b.toString(16).padStart(2, '0')
      )
    },

    /**
     * 获取放大镜效果的图片
     * @param x 鼠标X坐标
     * @param y 鼠标Y坐标
     * @param sourceCanvas 源Canvas
     * @param magnifyFactor 放大倍数
     * @returns 放大镜图片的DataURL
     */
    getMagnifyingGlassImage(
      x: number,
      y: number,
      sourceCanvas: HTMLCanvasElement,
      magnifyFactor: number = 4
    ): string {
      const sourceCtx = sourceCanvas.getContext('2d')
      if (!sourceCtx) return ''

      // 1. 定义逻辑尺寸 (CSS 展示的大小)
      const LOGICAL_W = 120
      const LOGICAL_H = 80

      // 2. 定义物理尺寸 (Canvas 内部像素点)
      // 必须乘以 scaleFactor 保证在高分屏上不模糊
      const canvasWidth = Math.round(LOGICAL_W * this.scaleFactor)
      const canvasHeight = Math.round(LOGICAL_H * this.scaleY)

      const magnifyCanvas = document.createElement('canvas')
      magnifyCanvas.width = canvasWidth
      magnifyCanvas.height = canvasHeight

      const magnifyCtx = magnifyCanvas.getContext('2d', { willReadFrequently: true })
      if (!magnifyCtx) return ''

      // 【关键点 1】禁用平滑处理，产生像素颗粒感
      magnifyCtx.imageSmoothingEnabled = false

      const realX = x
      const realY = y

      // 计算采样区域（在物理像素尺度下）
      // 采样宽度 = 放大镜宽度 / 放大倍数
      const sampleWidth = Math.floor(canvasWidth / magnifyFactor)
      const sampleHeight = Math.floor(canvasHeight / magnifyFactor)

      // 采样起始点（以鼠标为中心）
      const sourceX = realX - Math.floor(sampleWidth / 2)
      const sourceY = realY - Math.floor(sampleHeight / 2)

      try {
        // 3. 绘制放大的图像
        magnifyCtx.drawImage(
          sourceCanvas,
          sourceX,
          sourceY,
          sampleWidth,
          sampleHeight, // 源：截取小块
          0,
          0,
          canvasWidth,
          canvasHeight // 目标：铺满画布
        )

        // --- 绘制 UI 装饰性元素 ---

        // 4. 绘制中心准星（通常这种像素风格的准星不需要平滑）
        magnifyCtx.lineWidth = this.scaleFactor // 线宽随缩放适配

        // 准星颜色建议使用反差色或带阴影，防止在纯白背景看不见
        const centerX = canvasWidth / 2
        const centerY = canvasHeight / 2

        // 白色半透明十字
        magnifyCtx.strokeStyle = '#409eff'
        magnifyCtx.beginPath()
        // 垂直
        magnifyCtx.moveTo(centerX, 0)
        magnifyCtx.lineTo(centerX, canvasHeight)
        // 水平
        magnifyCtx.moveTo(0, centerY)
        magnifyCtx.lineTo(canvasWidth, centerY)
        magnifyCtx.stroke()

        return magnifyCanvas.toDataURL('image/png')
      } catch (error) {
        console.error('放大镜绘制失败:', error)
        return ''
      }
    },

    /**
     * 生成原始分辨率的图像
     * @param screenImgStr 背景图 base64
     * @param overlayImg 窗口截图
     * @param rect 屏幕上的选区位置
     */
    async getCanvas(screenImgStr: string, overlayImg?: HTMLImageElement, rect?: Rect, rectId?: number) {
      const bgImg = ScreenStore.windowImagesDom[-1] ?? await loadImage(screenImgStr)

      if (bgImg && !rectId && !ScreenStore.windowImagesDom[-1]) {
        ScreenStore.windowImagesDom[-1] = bgImg
      }

      if (overlayImg && rectId) {
        ScreenStore.windowImagesDom[rectId] = overlayImg
      }
      const canvas = document.createElement('canvas')
      const ctx = canvas.getContext('2d', { willReadFrequently: true })
      if (!ctx) return

      const realWidth = bgImg.naturalWidth
      const realHeight = bgImg.naturalHeight
      if (!rectId) {
        this.screenRect = { x: 0, y: 0, width: realWidth, height: realHeight }
        this.updateViewport()
      }

      const scaleX = this.scaleFactor
      const scaleY = this.scaleY

      // 设置 Canvas 为图片的真实物理尺寸
      canvas.width = realWidth
      canvas.height = realHeight
      ctx.imageSmoothingEnabled = false

      // 1. 绘制背景图（1:1 绘制，不缩放）
      ctx.drawImage(bgImg, 0, 0, realWidth, realHeight)

      // 2. 绘制叠加图
      if (overlayImg && rect) {
        // 将屏幕上的坐标和宽高，按比例放大到真实尺寸
        const realRectX = rect.x * scaleX
        const realRectY = rect.y * scaleY
        const realRectW = rect.width * scaleX
        const realRectH = rect.height * scaleY

        ctx.drawImage(overlayImg, realRectX, realRectY, realRectW, realRectH)
      }

      // 3. 存储结果
      ScreenStore.canvas = canvas
    },

    exitCapturer() {
      window.flycodeCapture.cancel()
    },
    /**
     * 导出画布为base64字符串
     */
    async exportCanvasToBase64(): Promise<string> {
      /**
       * 选区
       */
      const rect = RectSelect.editRect!
      const rectID = RectSelect.editRectId
      const windowImage = rectID ? ScreenStore.windowImagesDom[rectID] : undefined

      const canvas = document.createElement('canvas')!
      canvas.width = windowImage?.naturalWidth ?? Math.max(1, Math.round(rect.width * this.scaleFactor))
      canvas.height = windowImage?.naturalHeight ?? Math.max(1, Math.round(rect.height * this.scaleY))
      const ctx = canvas.getContext('2d')!
      ctx.imageSmoothingEnabled = false
      if (windowImage) {
        ctx.drawImage(windowImage, 0, 0, canvas.width, canvas.height)
      } else {
        /**
         * 底图
         */
        const baseCanvas = ScreenStore.canvas!
        /**
         * 把baseCanvas的rect选区的图像, 绘制到canvas上
         */
        ctx.drawImage(
          baseCanvas,
          rect.x * this.scaleFactor,
          rect.y * this.scaleY,
          rect.width * this.scaleFactor,
          rect.height * this.scaleY,
          0,
          0,
          canvas.width,
          canvas.height
        )
      }
      /**
       * 按zIndex从小到大排序的所有叠加图层
       */
      const allShapeLayer = RectCanvas.shape.sort((a, b) => {
        return a.zIndex - b.zIndex
      })
      /**
       * 排好序的图层画布
       */
      const allCanavsLayer = await Promise.all(allShapeLayer.map((a) => a.exportCanvas()))

      /**
       * 按顺序把图层画布叠加绘制到canvas上
       * 画布大小就是rect的大小, 可以直接绘制到canvas上
       */
      allCanavsLayer.forEach((layerCanvas) => {
        if (layerCanvas && layerCanvas.width && layerCanvas.height) {
          if (windowImage) ctx.drawImage(layerCanvas, 0, 0, canvas.width, canvas.height)
          else ctx.drawImage(layerCanvas, 0, 0)
        }
      })
      /**
       * 导出canvas为base64字符串
       */
      return canvas.toDataURL('image/png')
    },

    async saveImage(useDefault = true) {
      const rect = RectSelect.editRect
      if (this.saving || !RectSelect.selected || !rect?.width || !rect.height) {
        return
      }
      this.saving = true
      this.saveError = ''
      try {
        const image = await this.exportCanvasToBase64()
        if (useDefault) {
          window.flycodeCapture.finish(image)
        } else {
          const result = await window.flycodeCapture.saveCopy(image)
          this.saveError = result?.error ?? ''
        }
      } catch (error) {
        console.error('Unable to export the capture:', error)
        this.saveError = this.text('saveError')
      } finally {
        this.saving = false
      }
    }
  }
})

type ScreenStoreType = {
  canvas: HTMLCanvasElement | undefined | null
  rectCanvas: HTMLCanvasElement | undefined | null
  rectCtx: CanvasRenderingContext2D | undefined | null
  mosaicPattern: CanvasPattern | undefined | null
  createMosaicPattern: (mosaicSize: number) => void
  windowImagesDom: Record<number, HTMLImageElement>
  reinit: () => void
}

export const ScreenStore: ScreenStoreType = {
  /**
   * 屏幕截图画布
   */
  canvas: undefined,
  /**
   * 编辑区域画布
   */
  rectCanvas: undefined,
  rectCtx: undefined,
  /**
   * 马赛克画刷
   */
  mosaicPattern: undefined,
  windowImagesDom: {},

  reinit() {
    ScreenStore.mosaicPattern = null
    ScreenStore.canvas = null
    ScreenStore.rectCanvas = null
    ScreenStore.rectCtx = null
    ScreenStore.windowImagesDom = {}
  },
  createMosaicPattern(mosaicSize: number = 10) {
    if (this.mosaicPattern || !RectSelect.editRect) {
      return
    }

    const store = CapturerStore()
    let { x, y, width, height } = RectSelect.editRect!
    x *= store.scaleFactor
    y *= store.scaleY
    width *= store.scaleFactor
    height *= store.scaleY

    const sourceCanvas = this.canvas!
    const mainCtx = this.rectCtx!

    // 1. 创建离屏 Canvas，尺寸仅为编辑区域大小
    let offScreen: HTMLCanvasElement | null = document.createElement('canvas')
    let offCtx: CanvasRenderingContext2D | null = offScreen.getContext('2d')!

    offScreen.width = width
    offScreen.height = height

    // 计算缩小后的尺寸
    const sw = width / mosaicSize
    const sh = height / mosaicSize

    /**
     * 核心逻辑调整：
     * 步骤 1：从 sourceCanvas 的 (x, y) 处截取 width/height，缩小绘制到离屏画布上
     */
    offCtx.drawImage(
      sourceCanvas,
      x,
      y,
      width,
      height, // 数据源的截取范围
      0,
      0,
      sw,
      sh // 绘制到离屏画布的缩小目标
    )

    /**
     * 步骤 2：将缩小后的那一小块图，拉伸填满整个离屏画布
     */
    offCtx.imageSmoothingEnabled = false
    offCtx.drawImage(
      offScreen,
      0,
      0,
      sw,
      sh, // 缩小后的源
      0,
      0,
      width,
      height // 拉伸回编辑区大小
    )

    this.mosaicPattern = mainCtx.createPattern(offScreen, 'no-repeat')

    // 释放内存
    offScreen = null
    offCtx = null
  }
}
