export const captureFilesId = '@captures';
export const isCaptureDirectory = name => /^selection-[A-Za-z0-9]{6}$/.test(name);
export const captureFileName = (timestamp = Date.now()) => `FlyADE-Screenshot-${timestamp}.png`;
export const isCaptureFile = name => /^Fly(?:ADE|Code)-Screenshot-\d{13,}\.png$/.test(name);
