import { reactive } from 'vue'

export function uuid(length = 32) {
  const num = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890'
  let str = ''
  for (let i = 0; i < length; i++) {
    str += num.charAt(Math.floor(Math.random() * num.length))
  }
  return str
}

export function reactiveBind<T extends object>(instance: T): T {
  const obj = reactive(instance)
  const proto = Object.getPrototypeOf(obj)
  for (const key of Object.getOwnPropertyNames(proto)) {
    if (key === 'constructor') continue
    const val = (obj as any)[key]
    if (typeof val === 'function') {
      ;(obj as any)[key] = val.bind(obj)
    }
  }
  return obj as T
}

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.src = src
    img
      .decode()
      .then(() => resolve(img))
      .catch(reject)
  })
}
