export const captureFilesId = '@captures';
export const isCaptureDirectory = name => /^selection-[A-Za-z0-9]{6}$/.test(name);
export const captureFileName = (timestamp = Date.now()) => `FlyCode-Screenshot-${timestamp}.png`;
export const isCaptureFile = name => /^FlyCode-Screenshot-\d{13,}\.png$/.test(name);
