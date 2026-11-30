import { app, BrowserWindow, clipboard, desktopCapturer, dialog, globalShortcut, ipcMain, Menu, nativeImage, nativeTheme, screen, shell, Tray } from 'electron';
import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { Workspace, isAvailable, projectPath, validNativeId } from './workspace.mjs';
import { agentCommand, agentLaunch, agents, codexHome, detectAgents, executable, findCodexSession, loginEnvironment, shellCommand, validAgentNativeId } from './agents.mjs';
import { isWindowsScript } from './windows.mjs';
import { Terminals } from './terminals.mjs';
import { agentNotifications, antigravityBellEnabled } from './agent-notifications.mjs';
import { prepareOpenCodeSession } from './opencode-notifications.mjs';
import { listNativeHistory } from './history.mjs';
import { createProjectFiles } from './project-files.mjs';
import { createScreenCapture } from './capture.mjs';
import { createCaptureSelector, flyenvWindowBounds, flyenvWindowManager, focusCapturedWindow, revealCapturedFile } from './capture-selector.mjs';
import { captureFolder, createCaptureController, normalizeCaptureShortcut } from './capture-controller.mjs';
import { clipboardFiles, copyFinderFiles } from './finder-clipboard.mjs';
import { createPreferences } from './preferences.mjs';
import { loadLocale, translator } from './locales/index.mjs';
import { createMemoryService } from './ai-memory/index.mjs';

app.setName('FlyCode');
if (process.env.FLYCODE_DATA_DIR && isAbsolute(process.env.FLYCODE_DATA_DIR)) {
  app.setPath('userData', process.env.FLYCODE_DATA_DIR);
}
if (!app.requestSingleInstanceLock()) {
  app.exit();
} else {
  app.whenReady().then(boot).catch(error => {
    dialog.showErrorBox('FlyCode 启动失败', error.message);
    app.exit(1);
  });
}

async function boot() {
  const dataPath = app.getPath('userData');
  const assetPath = join(import.meta.dirname, '../assets');
  const db = new Workspace(join(dataPath, 'workspace.sqlite'));
  let window;
  let tray;
  let env = await loginEnvironment();
  let available = [];
  let quitting = false;
  let closingTerminals = false;
  let dirtyFiles = 0;
  let dirtyProjects = new Set();
  const terminals = new Terminals();
  const discoveries = new Map();
  const runtimeOptions = new Map();
  const preparingProjects = new Set();
  const sessionAlerts = new Map();
  let alertSequence = 0;
  const historyCache = new Map();
  let captureTarget;
  const captureScreen = createScreenCapture({
    desktopCapturer, screen, nativeImage, getWindowManager: flyenvWindowManager, getWindowBounds: flyenvWindowBounds,
    selectRegion: createCaptureSelector({ BrowserWindow, dialog, nativeImage, screen }),
  });
  const files = createProjectFiles({
    getProjectRoot: attachedProjectPath,
    getCaptureRoot: async () => projectPath(await captureFolder(dataPath)),
    trashItem: path => shell.trashItem(path),
    revealItem: path => shell.showItemInFolder(path),
  });
  const projectList = () => db.projects().map(project => ({ ...project, available: isAvailable(project.path) }));
  const snapshot = () => ({
    projects: projectList(),
    sessions: db.sessions().map(session => ({ ...session, alert: sessionAlerts.get(session.id) })),
    terminals: terminals.list().map(item => {
      const options = runtimeOptions.get(item.id);
      return { ...item, yolo: options?.yolo ?? false, draftPending: Boolean(options?.draft) };
    }),
    agents: available.length ? available : agents.map(agent => ({ ...agent, available: false })),
  });
  const send = (channel, value) => {
    if (window && !window.isDestroyed() && !window.webContents.isDestroyed()) window.webContents.send(channel, value);
  };
  const changed = () => { if (!quitting) send('workspace:changed', snapshot()); };
  function recordAlert(id, reason, managed = false) {
    if (quitting || closingTerminals) return;
    const previous = sessionAlerts.get(id);
    if (reason === 'clear') {
      if (sessionAlerts.delete(id)) changed();
    } else if (previous?.reason === reason) {
      if (managed) previous.managed = true;
    } else if (reason !== 'update' || !previous) {
      sessionAlerts.set(id, { reason, sequence: ++alertSequence, managed });
      changed();
    }
  }
  const canCaptureTo = id => typeof id === 'string' && terminals.running().some(item => item.id === id && !item.stopping);
  const capture = createCaptureController({
    captureScreen, getWindow: () => window, getUserDataPath: () => dataPath, globalShortcut, shell,
    getLanguage: () => preferences.get().language,
    focusWindow: focusCapturedWindow,
    revealItem: (path, target) => {
      revealCapturedFile(shell, path, target);
      send('files:captures-changed');
    },
    onShortcut: async () => {
      try {
        await captureFromWorkbench({ terminalId: captureTarget }, true);
      } catch (error) { send('capture:result', { error: message(error.message) }); }
    },
  });
  const preferences = createPreferences(join(dataPath, 'preferences.json'), value => capture.setShortcut(value), app.getPreferredSystemLanguages());
  let message = translator(await loadLocale(preferences.get().language));
  try { capture.setShortcut(preferences.get().shortcut); }
  catch (error) { console.warn('Unable to register saved capture shortcut:', error.message); }
  const memory = await createMemoryService(dataPath, {
    legacyDb: db, env, onChange: () => send('memory:changed'), onServiceChange: status => send('memory:service-changed', status),
  });

  function windowBackground() {
    const mode = preferences.get().theme;
    return (mode === 'dark' || (mode === 'system' && nativeTheme.shouldUseDarkColors)) ? '#20231e' : '#f8f7f3';
  }

  const refreshWindowBackground = () => { if (window && !window.isDestroyed()) window.setBackgroundColor(windowBackground()); };
  nativeTheme.on('updated', refreshWindowBackground);

  async function captureFromWorkbench(input, foreground = false) {
    const terminalId = canCaptureTo(input?.terminalId) ? input.terminalId : null;
    const path = await capture.run({ focusOnSuccess: foreground || Boolean(terminalId), toTerminal: Boolean(terminalId) });
    if (path) send('capture:result', { path, terminalId: captureTarget === terminalId && canCaptureTo(terminalId) ? terminalId : null });
    return path;
  }

  async function projectContext(projectId) {
    const project = db.project(projectId);
    const notes = await memory.contextNotes(project.path, scope => message(scope === 'global' ? '全局' : '项目'));
    return db.context(projectId, notes, message);
  }

  function attachedProjectPath(id) {
    const { path } = db.project(id);
    if (!isAvailable(path)) throw new Error('项目文件夹不可用，请重新选择目录。');
    return path;
  }

  function scheduleCodex(session) {
    if (session.agent !== 'codex' || session.nativeId || discoveries.has(session.id)) return;
    const job = { checking: false, remaining: 4 };
    discoveries.set(session.id, job);
    job.tick = async () => {
      if (job.checking || quitting) return;
      job.checking = true;
      try {
        const id = await findCodexSession(codexHome(env), session.cwd, session.createdAt, job.endedAt);
        if (quitting || discoveries.get(session.id) !== job) return;
        const current = db.session(session.id);
        if (id && !current.nativeId) {
          db.updateSession(session.id, { nativeId: id });
          changed();
        }
        if (id || current.nativeId || (job.endedAt && --job.remaining <= 0)) clearDiscovery(session.id);
      } catch {
        clearDiscovery(session.id);
      } finally {
        job.checking = false;
      }
    };
    job.timer = setInterval(job.tick, 2800);
    job.timer.unref();
    return job;
  }

  function clearDiscovery(id) {
    clearInterval(discoveries.get(id)?.timer);
    discoveries.delete(id);
  }

  terminals.on('data', chunk => send('terminal:data', chunk));
  terminals.on('attention', recordAlert);
  terminals.on('end', terminal => {
    const options = runtimeOptions.get(terminal.id);
    options?.notifications?.dispose();
    if (options) options.notifications = null;
    if (quitting) return;
    if (options) options.draft = null;
    const retained = new Set(terminals.list().map(item => item.id));
    for (const id of runtimeOptions.keys()) if (!retained.has(id)) runtimeOptions.delete(id);
    if (terminal.agent !== 'shell') {
      db.updateSession(terminal.id, { exitCode: terminal.exitCode, endedAt: Date.now(), userStopped: terminal.userStopped });
      if (terminal.userStopped || terminal.exitCode || !['completed', 'failed'].includes(sessionAlerts.get(terminal.id)?.reason)) {
        sessionAlerts.delete(terminal.id);
      }
      const job = discoveries.get(terminal.id);
      if (job) {
        job.endedAt = Date.now();
        void job.tick();
      }
    }
    changed();
  });

  async function startSession(input, historical = null) {
    if (closingTerminals) throw new Error('FlyCode 正在退出。');
    const cwd = attachedProjectPath(input.projectId);
    const known = input.id ? db.session(input.id)
      : historical ? db.linkedNativeSession(input.projectId, historical.agent, historical.nativeId) : null;
    if (known && known.projectId !== input.projectId) throw new Error('此会话属于其他项目。');
    if (known && known.cwd !== cwd && !historical) {
      throw new Error('此会话记录绑定到之前的文件夹。请在当前项目的原生历史中重新打开，或手动关联。');
    }
    const agent = known?.agent ?? historical?.agent ?? input.agent;
    if (historical && cwd !== historical.cwd) throw new Error('项目的文件夹已经更改，请重新查看历史。');
    if (known && terminals.running().some(terminal => terminal.id === known.id)) return known.id;
    if (known && !known.nativeId) throw new Error('此会话还没有原生会话 ID。可在会话菜单中关联 ID。');
    if (agent === 'shell') {
      const id = randomUUID();
      terminals.start({ id, projectId: input.projectId, agent, ...shellCommand(env), cwd, env });
      changed();
      return id;
    }
    const adapter = agents.find(item => item.id === agent);
    if (!adapter) throw new Error('请选择支持的 Agent。');
    const yolo = input.yolo === true;
    const prompt = typeof input.prompt === 'string' ? input.prompt.trim().slice(0, 10000) : '';
    const context = prompt && input.includeContext ? (await projectContext(input.projectId)).text : '';
    const initialPrompt = context ? message('{0}\n\n## 当前任务\n{1}', context, prompt) : prompt;
    const nativeId = known?.nativeId ?? historical?.nativeId;
    const newId = !nativeId && ['claude', 'copilot'].includes(agent) ? randomUUID() : null;
    const file = executable(adapter.command, env);
    if (!file) throw new Error(message('未检测到 {0}，请安装后重新检测。', adapter.label));
    const viaScript = isWindowsScript(file);
    if (preparingProjects.has(input.projectId)) throw new Error('此项目已有 Agent 正在启动。');
    const version = available.find(item => item.id === agent)?.version;
    const openCodeMajor = Number(/\b(\d+)\.\d+\.\d+/.exec(version ?? '')?.[1] ?? 1);
    const prepareOpenCode = agent === 'opencode' && openCodeMajor < 2;
    if (prepareOpenCode && terminals.running().some(item => item.projectId === input.projectId && item.agent !== 'shell')) {
      throw new Error('此项目已有 Agent 仍在运行，请先结束或回到原会话。');
    }
    const nativePrompt = nativeId || viaScript ? '' : initialPrompt;
    const spec = agentCommand(agent, {
      nativeId, newId, yolo, cwd: viaScript ? undefined : cwd,
      prompt: nativePrompt, notifications: true,
    });
    const session = known ?? db.createSession(input.projectId, agent, historical?.title || input.title || adapter.label, nativeId ?? newId);
    let notifications;
    if (prepareOpenCode) preparingProjects.add(input.projectId);
    try {
      const legacyBell = agent === 'antigravity' && await antigravityBellEnabled(env);
      const launchEnv = { ...env, ...spec.env };
      const onAlert = (reason, managed) => recordAlert(session.id, reason, managed);
      notifications = prepareOpenCode
        ? await prepareOpenCodeSession({
          file, cwd, env: launchEnv, nativeId, prompt: nativePrompt, receive: onAlert,
          onPromptFailure() {
            const options = runtimeOptions.get(session.id);
            if (options?.notifications !== notifications) return;
            options.draft = nativePrompt;
            onAlert('failed', true);
          },
        })
        : agentNotifications(agent, app.getPath('temp'), onAlert);
      if (closingTerminals || quitting) throw new Error('FlyCode 正在退出。');
      if (attachedProjectPath(input.projectId) !== cwd) throw new Error('项目的文件夹已经更改，请重试。');
      if (known && terminals.running().some(terminal => terminal.id === session.id)) {
        notifications?.dispose();
        return session.id;
      }
      const args = prepareOpenCode && notifications ? notifications.args : [...(notifications?.args ?? []), ...spec.args];
      const launch = agentLaunch(file, args, { ...launchEnv, ...notifications?.env });
      terminals.start({ id: session.id, projectId: input.projectId, agent, ...launch, cwd, legacyBell });
    } catch (error) {
      notifications?.dispose();
      if (!known && !quitting) db.removeSession(session.id);
      throw error;
    } finally {
      if (prepareOpenCode) preparingProjects.delete(input.projectId);
    }
    const live = db.updateSession(session.id, {
      cwd, exitCode: null, openedAt: Date.now(), endedAt: null, userStopped: false,
      ...(notifications?.nativeId ? { nativeId: notifications.nativeId } : {}),
    });
    sessionAlerts.delete(session.id);
    runtimeOptions.set(session.id, { yolo, notifications, draft: (viaScript && !nativeId ? initialPrompt : spec.input) || null });
    notifications?.start?.();
    historyCache.delete(input.projectId);
    scheduleCodex(live);
    changed();
    return session.id;
  }

  async function projectHistory(projectId, refresh = false) {
    const cwd = attachedProjectPath(projectId);
    let entry = historyCache.get(projectId);
    if (refresh || !entry || entry.cwd !== cwd || Date.now() - entry.createdAt > 12000) {
      entry = { cwd, createdAt: Date.now(), result: listNativeHistory({ cwd, env }) };
      historyCache.set(projectId, entry);
    }
    try {
      const items = await entry.result;
      if (attachedProjectPath(projectId) !== cwd) throw new Error('项目的文件夹已经更改，请重新查看历史。');
      return { cwd, items };
    } catch (error) {
      if (historyCache.get(projectId) === entry) historyCache.delete(projectId);
      throw error;
    }
  }

  const handlers = {
    'workspace:get': snapshot,
    'settings:get': () => preferences.get(),
    'settings:update': async input => {
      const updates = input && typeof input === 'object' ? { ...input } : input;
      if (typeof updates?.shortcut === 'string') {
        globalShortcut.setSuspended(false);
        updates.shortcut = normalizeCaptureShortcut(updates.shortcut, preferences.get().language);
      }
      const locale = ['zh', 'en'].includes(updates?.language) ? await loadLocale(updates.language) : null;
      const saved = preferences.update(updates);
      if (locale) {
        message = translator(locale);
        refreshTrayMenu();
      }
      refreshWindowBackground();
      return saved;
    },
    'capture:target': id => { captureTarget = canCaptureTo(id) ? id : null; },
    'capture:suspend-shortcut': suspended => globalShortcut.setSuspended(suspended === true && window.isFocused()),
    'capture:start': captureFromWorkbench,
    'capture:folder': () => capture.openFolder(),
    'capture:clear': async () => {
      const result = await capture.clearFolder();
      if (result.removed) send('files:captures-changed');
      return result;
    },
    'projects:choose': async () => {
      const result = await dialog.showOpenDialog(window, { title: message('选择项目文件夹'), properties: ['openDirectory'] });
      return result.canceled ? null : result.filePaths[0];
    },
    'projects:open': input => {
      const path = projectPath(input);
      const project = db.projects().find(item => item.path === path) ?? db.saveProject({ path });
      changed();
      return project;
    },
    'projects:save': input => {
      const changingFolder = input.id && db.project(input.id).path !== input.path;
      if (changingFolder && dirtyProjects.has(input.id)) {
        throw new Error('此项目有未保存的文件，请先在项目文件中保存或放弃修改，再更换文件夹。');
      }
      if (changingFolder && terminals.running().some(terminal => terminal.projectId === input.id)) {
        throw new Error('请先结束此项目中运行的终端，再更换文件夹。');
      }
      const project = db.saveProject(input);
      changed();
      return project;
    },
    'projects:remove': id => {
      if (dirtyProjects.has(id)) throw new Error('移除前请保存或放弃该项目中未保存的修改。');
      if (terminals.running().some(terminal => terminal.projectId === id)) throw new Error('移除前请结束该项目中运行的终端。');
      const sessions = db.sessions().filter(session => session.projectId === id);
      db.removeProject(id);
      for (const session of sessions) {
        clearDiscovery(session.id);
        sessionAlerts.delete(session.id);
      }
      for (const item of terminals.list()) if (item.projectId === id) runtimeOptions.delete(item.id);
      terminals.discardProject(id);
      historyCache.delete(id);
      changed();
    },
    'projects:reveal': id => shell.showItemInFolder(attachedProjectPath(id)),
    'agents:refresh': async () => {
      env = await loginEnvironment();
      historyCache.clear();
      available = await detectAgents(env);
      changed();
    },
    'agents:help': id => {
      const agent = agents.find(agent => agent.id === id);
      if (agent) return shell.openExternal(agent.site);
    },
    'session:start': input => startSession(input),
    'session:history': async ({ projectId, refresh }) => (await projectHistory(projectId, refresh === true)).items,
    'session:resume-history': async input => {
      if (!validAgentNativeId(input.agent, input.nativeId)) throw new Error('此原生会话无法续接。');
      const { cwd, items } = await projectHistory(input.projectId);
      const match = items.find(item => item.agent === input.agent && item.nativeId === input.nativeId);
      if (!match) throw new Error('此会话已不在当前项目的原生历史中，请刷新列表。');
      return startSession({ projectId: input.projectId, yolo: input.yolo }, { ...match, cwd });
    },
    'session:import': input => {
      const cwd = attachedProjectPath(input.projectId);
      if (!validAgentNativeId(input.agent, input.nativeId)) throw new Error('请选择 Agent 并输入完整的原生会话 ID。');
      const nativeId = validNativeId(input.nativeId) ? input.nativeId.toLowerCase() : input.nativeId;
      const target = input.id ? db.session(input.id) : null;
      if (target && (target.projectId !== input.projectId || target.agent !== input.agent)) throw new Error('此会话属于其他项目或 Agent。');
      const known = db.linkedNativeSession(input.projectId, input.agent, nativeId);
      if (known && input.id && known.id !== input.id) throw new Error('此原生会话已经关联到此项目的另一条记录。');
      if (input.id && terminals.running().some(terminal => terminal.id === input.id)) throw new Error('请先结束此会话，再修改原生会话 ID。');
      const linked = target ?? known;
      const session = linked ? db.updateSession(linked.id, { nativeId, cwd })
        : db.createSession(input.projectId, input.agent, input.title || agents.find(item => item.id === input.agent)?.label, nativeId);
      if (input.id) clearDiscovery(input.id);
      changed();
      return session;
    },
    'session:edit': ({ id, attention, title }) => {
      const changes = {};
      if (attention !== undefined) changes.attention = !!attention;
      if (title !== undefined) changes.title = title;
      db.updateSession(id, changes);
      changed();
    },
    'session:read-alert': ({ id, sequence }) => {
      const current = sessionAlerts.get(id);
      if (current && current.sequence === sequence && ['completed', 'failed', 'update'].includes(current.reason)) recordAlert(id, 'clear');
    },
    'session:remove': id => {
      if (terminals.running().some(terminal => terminal.id === id)) throw new Error('请先结束此会话。');
      clearDiscovery(id);
      db.removeSession(id);
      sessionAlerts.delete(id);
      changed();
    },
    'terminal:attach': id => terminals.attach(id),
    'terminal:draft': id => runtimeOptions.get(id)?.draft ?? null,
    'terminal:draft-applied': id => {
      const options = runtimeOptions.get(id);
      if (options) { options.draft = null; changed(); }
    },
    'terminal:open-link': async uri => {
      const url = typeof uri === 'string' ? URL.parse(uri) : null;
      if (!url || !['http:', 'https:'].includes(url.protocol)) {
        throw new Error('终端只支持打开 HTTP 或 HTTPS 链接。');
      }
      const { response } = await dialog.showMessageBox(window, {
        type: 'question',
        title: 'FlyCode',
        message: message('在默认浏览器中打开这个链接？'),
        detail: url.href,
        buttons: [message('取消'), message('在浏览器中打开')],
        defaultId: 0,
        cancelId: 0,
      });
      if (response === 1) await shell.openExternal(url.href);
    },
    'terminal:capture': input => {
      if (!canCaptureTo(input?.terminalId)) throw new Error('请先打开一个运行中的终端。');
      return capture.run();
    },
    'files:list': input => files.list(input),
    'files:read': input => files.read(input),
    'files:preview-image': input => files.previewImage(input),
    'files:save': input => files.save(input),
    'files:create': input => files.create(input),
    'files:rename': input => files.rename(input),
    'files:transfer': input => files.transfer(input),
    'files:trash': input => files.trash(input),
    'files:reveal': input => files.reveal(input),
    'files:resolve': input => files.resolve(input),
    'files:open': async input => {
      const error = await shell.openPath(await files.resolve(input));
      if (error) throw new Error(error);
    },
    'files:import': input => files.importFiles(input),
    'files:clipboard': async input => {
      const paths = await clipboardFiles(clipboard);
      if (!paths.length) throw new Error('系统剪贴板里没有文件。请在 Finder 中复制后重试。');
      return files.importFiles({ ...input, paths });
    },
    'files:write-clipboard': async ({ projectId, paths }) => {
      if (!Array.isArray(paths) || !paths.length || paths.length > 128) throw new Error('请选择要复制的文件。');
      const absolute = await Promise.all(paths.map(path => files.resolve({ projectId, path })));
      await copyFinderFiles(clipboard, absolute);
    },
    'terminal:stop': id => { terminals.stop(id); changed(); },
    'memory:list': id => memory.legacyList(id ? db.project(id).path : undefined),
    'memory:save': input => memory.legacySave(input.projectId ? db.project(input.projectId).path : undefined, input),
    'memory:remove': id => memory.legacyRemove(id),
    'memory:universe': input => memory.universe(input),
    'memory:project-universe': ({ projectId, filters }) => memory.universeForProject(projectId, filters),
    'memory:project-call': ({ projectId, method, input }) => {
      if (!['search', 'get', 'store', 'update', 'forget'].includes(method)) throw new Error('memory_operation_failed');
      return memory.callForProject(projectId, method, input);
    },
    'memory:projects': () => memory.listProjects(),
    'memory:relink-project': async projectId => {
      const registry = await memory.listProjects();
      if (registry.outcome !== 'success') return registry;
      const original = registry.data.find(project => project.projectId === projectId);
      if (!original) return { outcome: 'failed', error_code: 'project_not_found' };
      const selected = await dialog.showOpenDialog(window, {
        title: message('选择新的项目文件夹'), properties: ['openDirectory'],
      });
      if (selected.canceled) return null;
      const change = { projectId, expectedPath: original.project_path, newPath: projectPath(selected.filePaths[0]) };
      const result = await memory.relinkProject(change);
      const conflict = result.project_conflict;
      if (result.error_code !== 'project_path_in_use' || !conflict) return result;
      const { response } = await dialog.showMessageBox(window, {
        type: 'warning', title: message('合并项目记忆'),
        message: message('新文件夹已有项目记忆。只有两个文件夹属于同一项目时才应合并。'),
        detail: `${original.project_path}\n${change.newPath}`,
        buttons: [message('取消'), message('合并记忆')], defaultId: 0, cancelId: 0,
      });
      return response === 1 ? memory.relinkProject({ ...change, mergeWith: conflict.projectId, mergeRevision: conflict.revision }) : null;
    },
    'memory:search': input => memory.call('search', input),
    'memory:get': input => memory.call('get', input),
    'memory:store': input => memory.call('store', input),
    'memory:update': input => memory.call('update', input),
    'memory:forget': input => memory.call('forget', input),
    'memory:calls': () => memory.calls(),
    'memory:service-status': () => memory.serviceStatus(),
    'memory:start-service': () => memory.startService(),
    'memory:stop-service': () => memory.stopService(),
    'memory:configured-clients': () => memory.configuredClients(preferences.get().language),
    'memory:quick-setup': async () => {
      const detected = available.length ? available : await detectAgents(env);
      return memory.quickSetup(detected.filter(agent => agent.available).map(agent => agent.id), preferences.get().language);
    },
    'memory:configure-client': client => memory.configureClient(client),
    'memory:config-snippet': client => memory.configSnippet(client),
    'memory:rules': () => memory.rules(preferences.get().language),
    'memory:install-rules': ({ client, projectPath }) => {
      if (projectPath !== undefined && !db.projects().some(project => project.path === projectPath && isAvailable(projectPath))) {
        throw new Error('项目文件夹不可用，请重新选择目录。');
      }
      return memory.installRules(client, preferences.get().language, projectPath);
    },
    'memory:backup': async () => {
      const selected = await dialog.showOpenDialog(window, { title: message('选择备份目标文件夹'), properties: ['openDirectory', 'createDirectory'] });
      return selected.canceled ? null : memory.backup(selected.filePaths[0]);
    },
    'memory:restore': async () => {
      const selected = await dialog.showOpenDialog(window, { title: message('选择记忆备份文件夹'), properties: ['openDirectory'] });
      if (selected.canceled) return null;
      const { response } = await dialog.showMessageBox(window, {
        type: 'warning', title: message('恢复记忆备份'),
        message: message('恢复将替换当前的项目和全局记忆。'), detail: selected.filePaths[0],
        buttons: [message('取消'), message('恢复')], defaultId: 0, cancelId: 0,
      });
      return response === 1 ? memory.restoreBackup(selected.filePaths[0]) : null;
    },
    'context:get': projectContext,
    'util:copy': value => { if (typeof value === 'string' && value.length <= 6_000_000) clipboard.writeText(value); },
  };

  const trusted = event => event.sender === window?.webContents && event.senderFrame === event.sender.mainFrame;
  for (const [channel, handler] of Object.entries(handlers)) {
    ipcMain.handle(channel, async (event, input) => {
      if (!trusted(event)) return { error: message('无法从此窗口执行操作。') };
      try {
        return { value: await handler(input) };
      } catch (error) {
        const problem = error.code?.startsWith('ERR_SQLITE') ? '工作台数据操作失败，请重试。' : error.message;
        return { error: message(problem || '操作失败，请重试。') };
      }
    });
  }
  ipcMain.on('files:dirty-count', (event, payload) => {
    if (!trusted(event) || !Number.isSafeInteger(payload?.total) || payload.total < 0 || !Array.isArray(payload.projects)) return;
    dirtyFiles = payload.total;
    dirtyProjects = new Set(payload.projects.filter(item => typeof item?.id === 'string' && item.count > 0).map(item => item.id));
  });
  ipcMain.on('terminal:write', (event, { id, data }) => {
    if (!trusted(event)) return;
    const alert = sessionAlerts.get(id);
    const waiting = alert?.managed && ['approval', 'input', 'auth'].includes(alert.reason);
    if (alert && !waiting && typeof data === 'string' && (/[\r\n]$/.test(data) && !data.includes('\x1b') || data === '\x03')) {
      recordAlert(id, 'clear');
    }
    terminals.write(id, data);
  });
  ipcMain.on('terminal:size', (event, { id, cols, rows }) => { if (trusted(event)) terminals.resize(id, cols, rows); });

  function confirmDiscardingFiles() {
    if (!dirtyFiles) return true;
    const options = {
      type: 'warning',
      title: message('有未保存的文件'),
      message: message('有 {0} 个文件包含未保存的修改。', dirtyFiles),
      detail: message('你可以取消并回到文件编辑器保存，也可以放弃这些修改。'),
      buttons: [message('取消'), message('放弃修改')], defaultId: 0, cancelId: 0,
    };
    const result = window && !window.isDestroyed() ? dialog.showMessageBoxSync(window, options) : dialog.showMessageBoxSync(options);
    return result === 1;
  }

  function createWindow() {
    window = new BrowserWindow({
      title: 'FlyCode',
      icon: join(assetPath, process.platform === 'win32' ? 'flycode-app.png' : 'flycode-desktop.png'),
      width: 1440,
      height: 940,
      minWidth: 760,
      minHeight: 600,
      backgroundColor: windowBackground(),
      titleBarStyle: process.platform === 'darwin' ? 'hidden' : 'default',
      trafficLightPosition: { x: 18, y: 20 },
      webPreferences: {
        preload: join(import.meta.dirname, 'preload.cjs'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    dirtyFiles = 0;
    dirtyProjects.clear();
    captureTarget = null;
    window.on('focus', changed);
    window.on('blur', () => globalShortcut.setSuspended(false));
    window.once('closed', () => capture.abort());
    window.on('close', event => {
      if (quitting) return;
      event.preventDefault();
      window.hide();
    });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', event => event.preventDefault());
    window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    void window.loadFile(join(import.meta.dirname, '../dist/index.html'));
  }

  function showWindow() {
    if (quitting || closingTerminals) return;
    if (!window || window.isDestroyed()) createWindow();
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  }

  function refreshTrayMenu() {
    tray?.setContextMenu(Menu.buildFromTemplate([
      { id: 'show', label: message('显示 FlyCode'), click: showWindow },
      { type: 'separator' },
      { id: 'quit', label: message('退出 FlyCode'), click: () => app.quit() },
    ]));
  }

  app.on('second-instance', showWindow);
  app.on('activate', showWindow);
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
  app.on('before-quit', event => {
    if (quitting) return;
    capture.abort();
    if (!closingTerminals && (dirtyFiles || terminals.running().length) && window && !window.isDestroyed() && !window.isVisible()) showWindow();
    if (!closingTerminals && !confirmDiscardingFiles()) {
      event.preventDefault();
      return;
    }
    const running = terminals.running();
    if (running.length && !closingTerminals) {
      event.preventDefault();
      const choice = dialog.showMessageBoxSync({
        type: 'warning', title: message('退出 FlyCode'), message: message('退出将结束正在运行的终端和 Agent。'),
        detail: message('Agent 已保存的原生会话可以在下次打开时继续。'),
        buttons: [message('取消'), message('结束并退出')], defaultId: 0, cancelId: 0,
      });
      if (choice === 0) return;
      closingTerminals = true;
      const deadline = setTimeout(() => app.quit(), 1300);
      const drain = () => {
        if (terminals.running().length) return;
        clearTimeout(deadline);
        terminals.off('end', drain);
        setImmediate(() => app.quit());
      };
      terminals.on('end', drain);
      terminals.stopAll();
      return;
    }
    for (const item of running.filter(item => item.agent !== 'shell')) {
      db.updateSession(item.id, { endedAt: Date.now(), userStopped: true });
    }
    quitting = true;
    for (const options of runtimeOptions.values()) options.notifications?.dispose();
    tray?.destroy();
    tray = null;
    for (const id of discoveries.keys()) clearDiscovery(id);
    capture.disposeShortcut();
    nativeTheme.off('updated', refreshWindowBackground);
    event.preventDefault();
    void memory.close().catch(error => console.error('FlyCode memory shutdown:', error.message)).finally(() => {
      db.close();
      app.quit();
    });
  });

  if (process.platform !== 'darwin') Menu.setApplicationMenu(null);
  const trayAsset = { darwin: 'flycode-trayTemplate.png', win32: 'flycode-tray.ico', linux: 'flycode-tray-linux.png' };
  let trayIcon = nativeImage.createFromPath(join(assetPath, trayAsset[process.platform] ?? trayAsset.linux));
  if (process.platform === 'darwin') {
    const template = nativeImage.createEmpty();
    for (const scaleFactor of trayIcon.getScaleFactors()) {
      const size = 21 * scaleFactor;
      const image = nativeImage.createFromBuffer(trayIcon.toPNG({ scaleFactor }))
        .resize({ width: size, height: size, quality: 'best' });
      template.addRepresentation({ scaleFactor, buffer: image.toPNG() });
    }
    template.setTemplateImage(true);
    trayIcon = template;
    if (!app.isPackaged) app.dock?.setIcon(join(assetPath, 'flycode-desktop.png'));
  }
  tray = new Tray(trayIcon);
  tray.setToolTip('FlyCode');
  tray.on('click', showWindow);
  refreshTrayMenu();
  createWindow();
  available = await detectAgents(env);
  if (quitting) return;
  for (const session of db.sessions().filter(item => item.agent === 'codex' && !item.nativeId).slice(0, 12)) {
    const job = scheduleCodex(session);
    if (job) {
      const following = db.nextCodexStart(session);
      job.endedAt = Math.min(session.endedAt ?? Date.now(), following == null ? Infinity : following - 1);
      job.remaining = 1;
      void job.tick();
    }
  }
  changed();
}
