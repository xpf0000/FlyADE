import type { Rect, WindowBoundAndInfo } from './store/app'

export type WindowChoice = { id: number; name: string; thumbnail?: string }
export type CaptureFrame = {
  mode: 'region' | 'window'
  language: string
  toTerminal: boolean
} & ({ choices: WindowChoice[] } | { image: string; screenRect: Rect })

declare global {
  interface Window {
    flycodeCapture: {
      getFrame(): Promise<CaptureFrame | null>
      windowAtPoint(x: number, y: number): Promise<WindowBoundAndInfo | null>
      onHover(callback: (item: WindowBoundAndInfo | null) => void): void
      getWindow(id: number): Promise<string | null>
      stopTracking(): void
      finish(pngDataUrl: string): void
      saveCopy(pngDataUrl: string): Promise<{ error?: string } | void>
      cancel(): void
      ready(): void
    }
  }
}

export function asImageDataUrl(image: string) {
  return image.startsWith('data:') ? image : `data:image/png;base64,${image}`
}
