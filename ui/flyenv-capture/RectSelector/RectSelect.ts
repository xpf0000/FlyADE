import type { Rect, WindowBoundAndInfo } from '../store/app'
import { reactiveBind } from '../util/Index'
import { CapturerStore } from '../store/app'
import CapturerTool from '../tools/tools'
// 首先，在你的类中需要定义一些必要的属性
class RectSelect {
  // 选区数据
  public editRect: Rect | undefined | null

  public selectAble: boolean = true

  public selected: boolean = false
  // 状态标志
  private isSelecting: boolean = false

  private beginPoint: { x: number; y: number } = { x: 0, y: 0 }

  private moved: boolean = false
  private choosingWindow = false

  editRectId: number | null = null

  reinit() {
    this.editRect = null
    this.editRectId = null
    this.selectAble = true
    this.selected = false
    this.isSelecting = false
    this.beginPoint = {
      x: 0,
      y: 0
    }
    this.moved = false
    this.choosingWindow = false
  }

  // 初始化事件监听
  public initEvents() {
    window.addEventListener('mousedown', this.onMouseDown)
    // 防止默认拖拽行为
    window.addEventListener('dragstart', (e) => e.preventDefault())
  }

  /**
   * 鼠标按下开始选区
   */
  private onMouseDown(e: MouseEvent) {
    if (!this.selectAble || this.selected || e.button !== 0) {
      return
    }
    e.preventDefault()
    this.moved = false
    this.beginPoint = {
      x: e.clientX,
      y: e.clientY
    }

    this.isSelecting = true
    if (CapturerStore().mode === 'region') {
      this.editRect = {
        x: e.clientX,
        y: e.clientY,
        width: 0,
        height: 0
      }
    }

    window.addEventListener('mousemove', this.onMouseMove)
    window.addEventListener('mouseup', this.onMouseUp)

  }

  /**
   * 鼠标移动更新选区
   */
  private onMouseMove(e: MouseEvent) {
    if (!this.selectAble || !this.isSelecting || !this.editRect) return
    e.preventDefault()
    if (e.clientX !== this.beginPoint.x || e.clientY !== this.beginPoint.y) {
      this.moved = true
    }
    const x = Math.max(0, Math.min(window.innerWidth, e.clientX))
    const y = Math.max(0, Math.min(window.innerHeight, e.clientY))

    this.updateEditRect(x, y)
  }

  /**
   * 鼠标释放结束选区
   */
  private async onMouseUp(e: MouseEvent) {
    if (!this.selectAble || !this.isSelecting) return

    e.preventDefault()
    this.isSelecting = false
    window.removeEventListener('mousemove', this.onMouseMove)
    window.removeEventListener('mouseup', this.onMouseUp)
    const store = CapturerStore()
    if (store.mode === 'window' || !this.moved) {
      this.editRect = null
      this.selectAble = false
      try {
        const item = await window.flycodeCapture.windowAtPoint(e.clientX, e.clientY)
        if (item) await this.chooseHoverRect(item)
      } catch (error) {
        console.warn('Unable to select the window:', error)
        store.saveError = store.text('windowError')
      } finally {
        if (!this.selected) this.selectAble = true
      }
      return
    }
    const x = Math.max(0, Math.min(window.innerWidth, e.clientX))
    const y = Math.max(0, Math.min(window.innerHeight, e.clientY))

    this.updateEditRect(x, y)
    if (!this.editRect?.width || !this.editRect.height) {
      this.editRect = null
      return
    }

    CapturerStore().magnifyingInfo.show = false
    this.selected = true
    CapturerTool.updatePosition(this.editRect)
    window.flycodeCapture.stopTracking()
  }

  async chooseHoverRect(item?: WindowBoundAndInfo) {
    const store = CapturerStore()
    item ??= store.currentRect
    if (!item || this.selected || this.choosingWindow) return
    if (item.id <= 0) {
      this.selectFrame()
      return
    }
    this.choosingWindow = true
    this.selectAble = false
    store.saveError = ''
    try {
      const fitted = await store.loadWindow(item)
      if (!fitted && store.mode === 'window') {
        store.saveError = store.text('windowError')
        return
      }
      const rect = fitted ?? { ...item.bounds }
      store.currentRect = { ...item, bounds: rect }
      this.finishSelection(rect, fitted ? item.id : null)
    } finally {
      this.choosingWindow = false
      if (!this.selected) this.selectAble = true
    }
  }

  selectFrame(id: number | null = null) {
    this.finishSelection({ x: 0, y: 0, width: window.innerWidth, height: window.innerHeight }, id)
  }

  private finishSelection(rect: Rect, id: number | null) {
    window.flycodeCapture.stopTracking()
    CapturerStore().magnifyingInfo.show = false
    this.editRect = rect
    this.editRectId = id
    this.selectAble = false
    this.selected = true
    CapturerTool.updatePosition(this.editRect)
  }

  /**
   * 更新选区数据，处理所有方向的反转
   */
  private updateEditRect(currentX: number, currentY: number) {
    if (!this.editRect) return

    const startX = this.beginPoint.x
    const startY = this.beginPoint.y

    // 计算宽高（可能是负数，表示反方向拖拽）
    const width = currentX - startX
    const height = currentY - startY

    // 自动处理四个方向的选区
    let x = startX
    let y = startY

    // 如果宽度为负，表示向左拖拽，x坐标需要调整
    if (width < 0) {
      x = startX + width // width是负数
    }

    // 如果高度为负，表示向上拖拽，y坐标需要调整
    if (height < 0) {
      y = startY + height // height是负数
    }

    this.editRect.x = x
    this.editRect.y = y
    this.editRect.width = Math.abs(width)
    this.editRect.height = Math.abs(height)
  }
}
const selector = reactiveBind(new RectSelect())
selector.initEvents()
export default selector
