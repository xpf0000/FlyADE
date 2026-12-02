import { captureFilesId } from './capture-paths.mjs';

export function worktreeFileLocation(id) {
  if (typeof id !== 'string') return null;
  const match = /^@worktree\/([\da-f-]{36})\/([\da-f-]{36})$/.exec(id);
  return match ? { projectId: match[1], worktreeId: match[2] } : null;
}

export const fileLocations = new Map([
  [captureFilesId, { label: '截图文件', rootLabel: '截图文件夹', treeLabel: '截图文件树' }],
  ['@downloads', { label: '下载', treeLabel: '下载文件树', systemPath: 'downloads' }],
  ['@desktop', { label: '桌面', treeLabel: '桌面文件树', systemPath: 'desktop' }],
]);
