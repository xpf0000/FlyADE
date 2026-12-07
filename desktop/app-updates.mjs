import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { rename, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import semver from 'semver';

const repository = 'xpf0000/FlyADE';
export const releasesUrl = `https://github.com/${repository}/releases`;

function packageNames(version, platform, arch) {
  if (platform === 'win32' && arch === 'x64') {
    return [`FlyADE-Setup-${version}.exe`, `FlyADE-Portable-${version}-win-x64.exe`];
  }
  if (!['x64', 'arm64'].includes(arch)) return [];
  if (platform === 'darwin') return [`FlyADE-${version}-mac-${arch}.dmg`];
  if (platform === 'linux') return [
    `FlyADE-${version}-linux-${arch === 'x64' ? 'amd64' : 'arm64'}.deb`,
    `FlyADE-${version}-linux-${arch === 'x64' ? 'x86_64' : 'aarch64'}.rpm`,
  ];
  return [];
}

export function createAppUpdates({ current, fetch, choosePath, notify, updater, platform = process.platform, arch = process.arch }) {
  let state = { current, phase: 'idle', packages: [] };
  let assets = [];
  let releaseUrl = releasesUrl;
  let releaseTag;
  let downloadController;
  let pendingDownload;
  let savedPath;

  function change(fields) {
    state = { ...state, ...fields };
    notify(state);
  }

  function updateFailed() {
    change({ phase: 'idle', error: '应用更新失败，请重试或查看发布页。' });
  }

  if (updater) {
    updater.on('error', updateFailed);
    updater.on('update-not-available', () => change({ phase: 'current' }));
    updater.on('update-available', () => change({ phase: 'preparingUpdate', percent: null }));
    updater.on('download-progress', info => change({ percent: Math.floor(info.percent) }));
    updater.on('update-downloaded', () => change({ phase: 'ready' }));
  }

  async function check() {
    if (['checking', 'preparingUpdate', 'ready', 'installing'].includes(state.phase) || downloadController) return;
    change({ phase: 'checking', error: null });
    if (updater) {
      try {
        if (platform === 'darwin') {
          updater.setFeedURL({ url: `https://update.electronjs.org/${repository}/darwin-${arch}/${current}` });
        }
        if (state.phase === 'checking') {
          const result = await updater.checkForUpdates();
          await result?.downloadPromise;
        }
      } catch { updateFailed(); }
      return;
    }
    try {
      const response = await fetch(`https://api.github.com/repos/${repository}/releases/latest`, {
        headers: { Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) throw new Error();
      const release = await response.json();
      const version = semver.valid(release.tag_name);
      if (!version || semver.prerelease(version) || release.draft || release.prerelease || !Array.isArray(release.assets)) throw new Error();
      const available = semver.gt(version, current);
      const names = available ? packageNames(version, platform, arch) : [];
      assets = names.map(name => release.assets.find(asset => asset.name === name && asset.state === 'uploaded'
        && Number.isSafeInteger(asset.size) && asset.size > 0 && /^sha256:[a-f0-9]{64}$/.test(asset.digest))).filter(Boolean);
      releaseTag = encodeURIComponent(release.tag_name);
      releaseUrl = `${releasesUrl}/tag/${releaseTag}`;
      savedPath = null;
      change({ phase: available ? 'available' : 'current', latest: version, packages: assets.map(asset => asset.name) });
    } catch {
      change({ phase: 'idle', error: '无法检查更新，请稍后重试或查看发布页。' });
    }
  }

  async function download(name) {
    const asset = assets.find(item => item.name === name);
    if (!asset || downloadController || !['available', 'saved'].includes(state.phase)) return;
    const controller = new AbortController();
    downloadController = controller;
    let temporary;
    try {
      change({ phase: 'choosing', error: null });
      const path = await choosePath(name);
      if (!path) {
        change({ phase: savedPath ? 'saved' : 'available' });
        return;
      }
      const url = `${releasesUrl}/download/${releaseTag}/${encodeURIComponent(name)}`;
      change({ phase: 'downloading', percent: 0 });
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok || !response.body) throw new Error();
      temporary = join(dirname(path), `.flyade-${randomUUID()}.partial`);
      const hash = createHash('sha256');
      let received = 0;
      await pipeline(response.body, async function* (chunks) {
        for await (const chunk of chunks) {
          received += chunk.length;
          if (received > asset.size) throw new Error();
          hash.update(chunk);
          const percent = Math.floor(received / asset.size * 100);
          if (percent !== state.percent) change({ percent });
          yield chunk;
        }
      }, createWriteStream(temporary, { flags: 'wx' }), { signal: controller.signal });
      if (received !== asset.size || `sha256:${hash.digest('hex')}` !== asset.digest) throw new Error();
      await rename(temporary, path);
      savedPath = path;
      change({ phase: 'saved' });
    } catch {
      change({ phase: 'available', error: controller.signal.aborted ? null : '安装包下载失败，请重试或从发布页下载。' });
    } finally {
      if (temporary) await rm(temporary, { force: true }).catch(() => {});
      downloadController = null;
    }
  }

  return {
    state: () => state, check,
    install: () => {
      if (state.phase !== 'ready') return;
      change({ phase: 'installing' });
      try { updater.quitAndInstall(); } catch { updateFailed(); }
    },
    download: name => {
      if (!downloadController) pendingDownload = download(name);
      return pendingDownload;
    },
    cancel: () => downloadController?.abort(),
    close: () => {
      downloadController?.abort();
      if (state.phase === 'downloading') return pendingDownload;
    },
    releaseUrl: () => releaseUrl, savedPath: () => savedPath,
  };
}
