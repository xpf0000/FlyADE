const formats = new Map([
  ['png', 'image/png'], ['apng', 'image/apng'], ['jpg', 'image/jpeg'], ['jpeg', 'image/jpeg'],
  ['jfif', 'image/jpeg'], ['webp', 'image/webp'], ['gif', 'image/gif'], ['bmp', 'image/bmp'],
  ['ico', 'image/x-icon'], ['avif', 'image/avif'], ['svg', 'image/svg+xml'],
]);

export function imageMimeType(path) {
  return formats.get(/\.([a-z]+)$/i.exec(path)?.[1].toLowerCase());
}
