import { captureFilesId } from './capture-paths.mjs';

export const fileLocations = new Map([
  [captureFilesId, { label: '截图文件', rootLabel: '截图文件夹', treeLabel: '截图文件树' }],
  ['@downloads', { label: '下载', treeLabel: '下载文件树', systemPath: 'downloads' }],
  ['@desktop', { label: '桌面', treeLabel: '桌面文件树', systemPath: 'desktop' }],
]);
