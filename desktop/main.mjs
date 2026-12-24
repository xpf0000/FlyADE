import { providerTransport } from './provider-transport.mjs';
import { isolatedCodex } from './codex-accounts.mjs';
import * as TOML from '@ltd/j-toml';
import { codexHome } from './agents.mjs';
import { codexUsage } from './codex-usage.mjs';
import { providerStore, startRoute } from './codex-routing.mjs';
import { session as electronSession, safeStorage, app, autoUpdater, BrowserWindow, clipboard, ClipboardItem, desktopCapturer, dialog, globalShortcut, ipcMain, Menu, nativeImage, nativeTheme, net, screen, shell, Tray } from 'electron';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, realpath } from 'node:fs';
import { readFile, rm, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, isAbsolute, join, relative, sep } from 'node:path';
import { promisify } from 'node:util';
import { Workspace, isAvailable, projectPath, validNativeId } from './workspace.mjs';
import { agentCommand, agentExecutable, agentLaunch, agents, detectAgents, loginEnvironment, shellCommand, validAgentNativeId } from './agents.mjs';
import { agentInstallCommand, registerInstalledAgent } from './agent-installers.mjs';
import { checkAgentInstall } from './agent-install-environment.mjs';
import { isWindowsScript } from './windows.mjs';
import { Terminals } from './terminals.mjs';
import { agentNotifications, antigravityBellEnabled } from './agent-notifications.mjs';
import { resolveAgentFile } from './agent-files.mjs';
import { createAgentDeliveryMcp, createAgentDeliveryTracker } from './agent-deliveries.mjs';
import { createDeliverySetup, deliveryRules, localDeliveryBridge } from './delivery-setup.mjs';
import { prepareOpenCodeSession } from './opencode-notifications.mjs';
import { codexThreadProvider, findNativeSessionId, listNativeHistory } from './history.mjs';
import { createProjectFiles } from './project-files.mjs';
import { projectGitStatus, runProjectGitAction } from './project-git.mjs';
import { createProjectWorktree, listProjectBranches, listProjectWorktrees, readGitHead } from './project-worktrees.mjs';
import { fileLocations, worktreeFileLocation } from './file-locations.mjs';
import { createScreenCapture } from './capture.mjs';
import { createCaptureSelector, flyenvWindowBounds, flyenvWindowManager, focusCapturedWindow } from './capture-selector.mjs';
import { captureFolder, createCaptureController, normalizeCaptureShortcut } from './capture-controller.mjs';
import { clipboardFiles, copyClipboardFiles } from './finder-clipboard.mjs';
import { createPreferences } from './preferences.mjs';
import { createAppUpdates } from './app-updates.mjs';
import { loadLocale, translator } from './locales/index.mjs';
import { loadWindowState } from './window-state.mjs';

const resolveProjectPath = promisify(process.platform === 'win32' ? realpath.native : realpath);

app.setName('FlyADE');
if (process.env.FLYADE_DATA_DIR && isAbsolute(process.env.FLYADE_DATA_DIR)) {
  app.setPath('userData', process.env.FLYADE_DATA_DIR);
}
if (!app.requestSingleInstanceLock()) {
  app.exit();
} else {
  app.whenReady().then(boot).catch(error => {
    dialog.showErrorBox('FlyADE 启动失败', error.message);
    app.exit(1);
  });
}

async function boot() {
  const dataPath = app.getPath('userData');
  let codexLogin;
  // Electron follows the OS proxy settings for both API keys and Codex accounts.
  const routeRequest = providerTransport(url => electronSession.defaultSession.resolveProxy(url));
  const providerRequest = (url, options) => net.fetch(url, { ...options, credentials: 'omit' });
  const providers = providerStore(join(dataPath, 'codex-providers.json'), safeStorage);
  const runAccount = async options => isolatedCodex(await getEnvironment(), options);
  const accountFor = id => providers.codexAccount(id, runAccount);
  const agentBin = join(dataPath, 'agent-bin');
  const minimum = { minWidth: 760, minHeight: 600 };
  const windowStateLoading = loadWindowState(join(dataPath, 'window-state.json'), screen, minimum);
  const assetPath = join(import.meta.dirname, '../assets');
  const db = new Workspace(join(dataPath, 'workspace.sqlite'));
  let window;
  let tray;
  let env;
  let environmentLoading;
  let memory;
  let memoryLoading;
  let startup;
  let startupTimer;
  let available = [];
  let agentRefresh;
  let activeInstall;
  let preparingInstall = false;
  let quitting = false;
  let closingTerminals = false;
  let restartForUpdate = false;
  let dirtyFiles = 0;
  let dirtyProjects = new Set();
  const terminals = new Terminals();
  const discoveries = new Map();
  const runtimeOptions = new Map();
  const preparingSessions = new Map();
  const sessionAlerts = new Map();
  const sessionDeliveries = new Map();
  const deliveryBridge = localDeliveryBridge(process.execPath, dataPath, app.isPackaged ? process.resourcesPath : undefined);
  const deliveryMcp = createAgentDeliveryMcp(deliveryBridge.args[1]);
  let deliverySetup;
  let alertSequence = 0;
  const historyCache = new Map();
  let captureTarget;
  const captureScreen = createScreenCapture({
    desktopCapturer, screen, nativeImage, getWindowManager: flyenvWindowManager, getWindowBounds: flyenvWindowBounds,
    selectRegion: createCaptureSelector({ BrowserWindow, dialog, nativeImage, screen }),
    copyImage: png => clipboard.write([new ClipboardItem({ 'image/png': new Blob([png], { type: 'image/png' }) })]),
  });
  let markdownRenderer;
  async function projectWorkspaceRoot(id) {
    const scope = worktreeFileLocation(id);
    if (!scope) return attachedProjectPath(id);
    const project = db.project(scope.projectId).path;
    const [worktree] = await listProjectWorktrees({ dataPath, project, ...scope });
    if (!worktree) throw new Error('交付文件所在的工作目录不可用。');
    return worktree.cwd;
  }
  const files = createProjectFiles({
    getProjectRoot: async id => {
      const location = fileLocations.get(id);
      if (!location?.systemPath) return projectWorkspaceRoot(id);
      try { return projectPath(app.getPath(location.systemPath)); }
      catch { throw new Error('系统文件夹不可用。'); }
    },
    getCaptureRoot: async () => projectPath(await captureFolder(dataPath)),
    trashItem: path => shell.trashItem(path),
    revealItem: path => shell.showItemInFolder(path),
  });
  const projectAvailability = new Map();
  let availabilityCheck;
  const projectList = () => db.projects().map(project => ({ ...project, available: projectAvailability.get(project.path) ?? true }));
  const hasOpenTerminal = matches => terminals.running().some(matches) || [...preparingSessions.values()].some(matches);
  const projectHasOpenTerminal = (id, cwd) => hasOpenTerminal(item => item.projectId === id || (item.projectId != null && cwd && item.cwd === cwd));
  const worktreeFilesFor = (projectId, worktree) => ({
    id: `@worktree/${projectId}/${basename(worktree.root)}`, path: worktree.cwd,
  });
  const terminalState = item => {
    const options = runtimeOptions.get(item.id);
    const worktree = options?.worktree;
    return {
      ...item, yolo: options?.yolo ?? false, draftPending: Boolean(options?.draft), installation: options?.installation,
      worktree, worktreeFiles: worktree ? worktreeFilesFor(item.projectId, worktree) : undefined,
    };
  };
  const snapshot = () => ({
    projects: projectList(),
    sessions: db.sessions().map(session => ({
      ...session, alert: sessionAlerts.get(session.id), delivery: sessionDeliveries.get(session.id),
    })),
    terminals: terminals.list().map(terminalState),
    agents: available.length ? available : agents.map(agent => ({ ...agent, available: false })),
  });
  const send = (channel, value) => {
    if (window && !window.isDestroyed() && !window.webContents.isDestroyed()) window.webContents.send(channel, value);
  };
  const providerPrompts = new Map();
  function chooseProvider(mode, cwd, rows, from) {
    const sender = window?.webContents;
    if (!sender || sender.isDestroyed()) return Promise.resolve(-1);
    const id = randomUUID();
    return new Promise(resolve => {
      const cancel = () => finish(-1);
      function finish(index) {
        providerPrompts.delete(id);
        sender.off('destroyed', cancel);
        sender.off('did-start-loading', cancel);
        resolve(Number.isInteger(index) && rows[index] ? index : -1);
      }
      providerPrompts.set(id, finish);
      sender.once('destroyed', cancel);
      sender.once('did-start-loading', cancel);
      send('providers:prompt', { id, mode, cwd, from, rows });
    });
  }
  const changed = () => { if (!quitting) send('workspace:changed', snapshot()); };
  let updater;
  if (app.isPackaged && process.platform === 'darwin') {
    updater = autoUpdater;
  } else if (app.isPackaged && process.platform === 'win32' && !process.env.PORTABLE_EXECUTABLE_FILE
    && existsSync(join(process.resourcesPath, 'app-update.yml'))) {
    updater = (await import('electron-updater')).default.autoUpdater;
    updater.autoInstallOnAppQuit = false;
    updater.allowPrerelease = false;
  }
  const updates = createAppUpdates({
    updater, current: app.getVersion(), fetch: (url, options) => net.fetch(url, options),
    choosePath: async name => (await dialog.showSaveDialog(window, { defaultPath: join(app.getPath('downloads'), name) })).filePath,
    notify: state => {
      if (restartForUpdate && state.error) { restartForUpdate = false; closingTerminals = false; }
      send('updates:changed', state);
    },
  });

  function refreshProjectAvailability() {
    if (quitting || availabilityCheck) return;
    availabilityCheck = Promise.all(db.projects().map(async ({ path }) => {
      try { return [path, await resolveProjectPath(path) === path && (await stat(path)).isDirectory()]; }
      catch { return [path, false]; }
    })).then(results => {
      if (quitting) return;
      const updated = results.some(([path, present]) => (projectAvailability.get(path) ?? true) !== present);
      projectAvailability.clear();
      for (const [path, present] of results) projectAvailability.set(path, present);
      if (updated) changed();
    }).finally(() => { availabilityCheck = null; });
  }

  function getEnvironment() {
    if (env) return Promise.resolve(env);
    return environmentLoading ??= loginEnvironment(agentBin).then(value => { env = value; return value; })
      .finally(() => { environmentLoading = null; });
  }

  function getMemory() {
    return memoryLoading ??= Promise.all([import('./ai-memory/index.mjs'), getEnvironment()])
      .then(([{ createMemoryService }, memoryEnv]) => createMemoryService(dataPath, {
        legacyDb: db, env: memoryEnv, onChange: () => send('memory:changed'),
        onServiceChange: status => send('memory:service-changed', status),
      })).then(service => { memory = service; return service; })
      .catch(error => { memoryLoading = null; throw error; });
  }

  async function getDeliverySetup() {
    const launchEnv = await getEnvironment();
    return deliverySetup ??= createDeliverySetup(homedir(), launchEnv, deliveryBridge);
  }

  function refreshAgents(reloadEnvironment = true) {
    agentRefresh = (agentRefresh ?? Promise.resolve()).catch(() => {}).then(async () => {
      const nextEnv = reloadEnvironment && env ? await loginEnvironment(agentBin) : await getEnvironment();
      if (!quitting) env = nextEnv;
      const nextAgents = await detectAgents(nextEnv);
      if (!quitting) {
        available = nextAgents;
        historyCache.clear();
        changed();
      }
      return nextAgents;
    });
    return agentRefresh;
  }

  function removeInstallStage(stage) {
    if (stage) void rm(stage, { recursive: true, force: true, maxRetries: 3 })
      .catch(error => console.error('FlyADE CLI install cleanup:', error.message));
  }

  async function startAgentInstall(agentId) {
    const agent = agents.find(item => item.id === agentId);
    if (!agent) throw new Error('此 Agent 没有可用的安装命令。');
    if (activeInstall) {
      if (activeInstall.agent !== agentId) throw new Error('请等待当前 CLI 安装结束。');
      const existing = terminals.list().find(item => item.id === activeInstall.id);
      if (existing) return { terminal: terminalState(existing) };
      throw new Error('请等待当前 CLI 安装结束。');
    }
    if (preparingInstall) throw new Error('请等待当前 CLI 安装结束。');
    preparingInstall = true;
    let stage;
    try {
      const installEnv = await loginEnvironment(agentBin);
      const requirements = await checkAgentInstall(agentId, installEnv);
      if (quitting || closingTerminals) throw new Error('FlyADE 正在退出。');
      if (requirements.issues.length) return { issues: requirements.issues };
      const { file, args, staged } = agentInstallCommand(agentId, process.platform, process.arch, requirements);
      const id = randomUUID();
      if (staged) {
        mkdirSync(agentBin, { recursive: true });
        stage = mkdtempSync(join(dataPath, `install-${agentId}-`));
      }
      const terminal = terminals.start({ id, projectId: null, agent: 'shell', title: agent.label, file, args, cwd: stage ?? dataPath, env: installEnv });
      const installation = { agent: agentId, status: 'running' };
      runtimeOptions.set(id, { installation });
      activeInstall = { id, agent: agentId, stage };
      changed();
      return { terminal: terminalState(terminal) };
    } catch (error) {
      removeInstallStage(stage);
      throw error;
    } finally {
      preparingInstall = false;
    }
  }

  async function finishAgentInstall(terminal, installation, { stage }) {
    installation.status = 'checking';
    changed();
    const succeeded = terminal.exitCode === 0 && !terminal.userStopped;
    let keepStage = false;
    if (stage && succeeded) {
      try {
        await registerInstalledAgent(installation.agent, stage, agentBin);
        keepStage = installation.agent === 'zcode';
      } catch (error) {
        installation.error = error.message;
      }
    }
    if (!keepStage) removeInstallStage(stage);
    try {
      const detected = (await refreshAgents()).find(item => item.id === installation.agent);
      installation.status = terminal.userStopped ? 'cancelled'
        : installation.error || !succeeded ? 'failed' : detected?.available ? 'success' : 'undetected';
    } catch (error) {
      installation.status = 'undetected';
      installation.error = error.message;
    } finally {
      activeInstall = null;
      changed();
    }
  }

  function recordAgentFiles(id, options, { sequence, ...delivery }) {
    if (quitting || closingTerminals || runtimeOptions.get(id) !== options || !delivery.paths.length) return;
    if (sequence < (options.savedDeliverySequence ?? 0)) return;
    sessionDeliveries.set(id, delivery);
    options.savedDeliverySequence = sequence;
    changed();
  }

  function finishAgentFiles(id, options = runtimeOptions.get(id)) {
    if (!options?.files) return;
    void options.files.finish().then(delivery => recordAgentFiles(id, options, delivery))
      .catch(error => console.warn('Unable to record Agent files:', error.message));
  }

  function relativeDeliveryPath(root, target) {
    const path = relative(root, target);
    return path && !isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep) ? path.split(sep).join('/') : null;
  }

  async function findReportedFileLocation(target) {
    const worktreePath = relativeDeliveryPath(join(dataPath, 'worktrees'), target);
    if (worktreePath) {
      const [projectId, worktreeId] = worktreePath.split('/');
      const project = db.projects().find(item => item.id === projectId);
      if (project && worktreeFileLocation('@worktree/' + projectId + '/' + worktreeId)) {
        const [worktree] = await listProjectWorktrees({ dataPath, projectId, project: project.path, worktreeId });
        const path = worktree && relativeDeliveryPath(worktree.cwd, target);
        if (path) return { projectId, worktreeFiles: worktreeFilesFor(projectId, worktree), path };
      }
    }
    const projects = db.projects().sort((left, right) => right.path.length - left.path.length);
    for (const project of projects) {
      const path = relativeDeliveryPath(project.path, target);
      if (path) return { projectId: project.id, worktreeFiles: null, path };
    }
    return null;
  }

  function recordAlert(id, reason, managed = false) {
    if (quitting || closingTerminals) return;
    const previous = sessionAlerts.get(id);
    if (reason === 'completed' && !managed && previous?.managed && ['approval', 'input', 'auth'].includes(previous.reason)) return;
    if (reason === 'clear') {
      if (sessionAlerts.delete(id)) changed();
    } else if (previous?.reason === reason) {
      if (managed) previous.managed = true;
    } else if (reason !== 'update' || !previous) {
      sessionAlerts.set(id, { reason, sequence: ++alertSequence, managed });
      if (reason === 'completed') finishAgentFiles(id);
      changed();
      if (preferences.get().attentionSound) shell.beep();
    }
    if (reason === 'failed') runtimeOptions.get(id)?.files?.cancel();
  }
  const canCaptureTo = id => typeof id === 'string' && terminals.running().some(item => item.id === id && !item.stopping);
  const capture = createCaptureController({
    captureScreen, getWindow: () => window, getUserDataPath: () => dataPath, globalShortcut, shell,
    getLanguage: () => preferences.get().language,
    focusWindow: focusCapturedWindow,
    onSaved: () => send('files:captures-changed'),
    onShortcut: async () => {
      try {
        await captureFromWorkbench({ terminalId: captureTarget }, true);
      } catch (error) { send('capture:result', { error: message(error.message) }); }
    },
  });
  const preferences = createPreferences(join(dataPath, 'preferences.json'), value => capture.setShortcut(value), app.getPreferredSystemLanguages());
  const [locale, windowState] = await Promise.all([loadLocale(preferences.get().language), windowStateLoading]);
  let message = translator(locale);
  try { capture.setShortcut(preferences.get().shortcut); }
  catch (error) { console.warn('Unable to register saved capture shortcut:', error.message); }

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

  async function projectContext(projectId, selection, cwd) {
    const project = db.project(projectId);
    const relatedProjectIds = Array.isArray(selection?.relatedProjectIds) ? selection.relatedProjectIds : [];
    const projectMemoryIds = Array.isArray(selection?.projectMemoryIds) ? selection.projectMemoryIds : [];
    const globalMemoryIds = Array.isArray(selection?.globalMemoryIds) ? selection.globalMemoryIds : [];
    const memoryNotes = projectMemoryIds.length || globalMemoryIds.length
      ? await (await getMemory()).contextNotes(project.path, { projectMemoryIds, globalMemoryIds }) : [];
    return db.context(projectId, { relatedProjectIds, memoryNotes }, message, cwd);
  }

  function attachedProjectPath(id) {
    const { path } = db.project(id);
    if (!isAvailable(path)) throw new Error('项目文件夹不可用，请重新选择目录。');
    return path;
  }

  function scheduleDiscovery(session, { before, worktree } = {}) {
    if (session.nativeId || discoveries.has(session.id)) return;
    const job = { checking: false, remaining: 4 };
    discoveries.set(session.id, job);
    job.tick = async () => {
      if (job.checking || quitting) return;
      job.checking = true;
      try {
        const id = await findNativeSessionId(session, env, { before, worktree, endedAt: job.endedAt });
        if (quitting || discoveries.get(session.id) !== job) return;
        const current = db.session(session.id);
        if (current.nativeId) {
          clearDiscovery(session.id);
        } else if (id && !db.linkedNativeSession(session.projectId, session.agent, id)) {
          db.updateSession(session.id, { nativeId: id });
          historyCache.delete(session.projectId);
          clearDiscovery(session.id);
          changed();
        }
      } catch {
        // The native store can be busy while the Agent writes its session.
      } finally {
        if (discoveries.get(session.id) === job && job.endedAt && --job.remaining <= 0) clearDiscovery(session.id);
        job.checking = false;
      }
    };
    job.timer = setInterval(job.tick, session.agent === 'codex' ? 2800 : 4500);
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
    options?.route?.dispose();
    options?.deliveryConnection?.dispose();
    options?.notifications?.dispose();
    if (options) {
      options.notifications = null;
      if (!quitting && !closingTerminals && !terminal.userStopped && terminal.exitCode === 0) {
        finishAgentFiles(terminal.id, options);
      } else {
        options.files?.cancel();
      }
    }
    if (quitting) return;
    if (options) options.draft = null;
    const retained = new Set(terminals.list().map(item => item.id));
    for (const id of runtimeOptions.keys()) if (!retained.has(id)) runtimeOptions.delete(id);
    if (options?.installation && activeInstall?.id === terminal.id) {
      if (closingTerminals) removeInstallStage(activeInstall.stage);
      else void finishAgentInstall(terminal, options.installation, activeInstall);
      return;
    }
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
    await getEnvironment();
    if (closingTerminals || quitting) throw new Error('FlyADE 正在退出。');
    const { projectId } = input;
    const project = attachedProjectPath(projectId);
    const known = input.id ? db.session(input.id) : historical ? db.linkedNativeSession(projectId, historical.agent, historical.nativeId) : null;
    if (known && known.projectId !== projectId) throw new Error('此会话属于其他项目。');
    const agent = known?.agent ?? historical?.agent ?? input.agent;
    if (known && terminals.running().some(terminal => terminal.id === known.id)) return known.id;
    const preparing = preparingSessions.get(known?.id);
    if (preparing) return preparing.result;
    const source = known && known.cwd !== project ? known.cwd : historical?.cwd ?? known?.cwd ?? project;
    if (source !== project && !isAvailable(source)) throw new Error(message('原会话目录不可用（{0}）。', source));
    if (known && !known.nativeId) throw new Error('此会话还没有原生会话 ID。可在会话菜单中关联 ID。');
    const adapter = agents.find(item => item.id === agent);
    if (!adapter && agent !== 'shell') throw new Error('请选择支持的 Agent。');
    const nativeId = known?.nativeId ?? historical?.nativeId;
    const file = adapter && agentExecutable(adapter, env);
    if (adapter && !file) throw new Error(message('未检测到 {0}，请安装后重新检测。', adapter.label));
    const isolated = input.worktree === true || (agent !== 'shell' && !nativeId && projectHasOpenTerminal(projectId, source));
    if (nativeId && isolated && adapter.resumeInNewWorktree === false) {
      throw new Error(message('{0} 只能在原会话目录续接。', adapter.label));
    }
    if (nativeId && !isolated && hasOpenTerminal(item => item.cwd === source)) {
      throw new Error(message('原会话目录已有终端运行，请先结束该终端再继续。'));
    }
    const fork = Boolean(isolated && nativeId && agent === 'claude');
    const newId = fork || (!nativeId && ['claude', 'copilot', 'pi'].includes(agent)) ? randomUUID() : null;
    const title = historical?.title || known?.title || input.title || adapter?.label;
    const session = adapter && ((fork ? null : known) ?? db.createSession(projectId, agent, title, fork ? newId : nativeId ?? newId));
    const id = session?.id ?? randomUUID();
    const reservation = { projectId, cwd: source };
    preparingSessions.set(id, reservation);
    try {
      reservation.result = (async () => {
        const options = { dataPath, projectId, project, source };
        const existing = source === project ? null : (await listProjectWorktrees(options)).find(item => item.cwd === source);
        if (source !== project && !existing) {
          throw new Error('此会话记录绑定到之前的文件夹。请在当前项目的原生历史中重新打开，或手动关联。');
        }
        const worktree = isolated ? await createProjectWorktree({ ...options, baseRef: input.worktreeBaseRef, env: await loginEnvironment(agentBin), t: message }) : existing;
        const cwd = worktree?.cwd ?? project;
        reservation.cwd = cwd;
        if (closingTerminals || quitting) throw new Error('FlyADE 正在退出。');
        if (attachedProjectPath(projectId) !== project) throw new Error('项目的文件夹已经更改，请重试。');
        if (session) return openAgentSession(input, { session, project, cwd, file, nativeId, newId, worktree, fork });
        terminals.start({ id, projectId, agent, cwd, env, ...shellCommand(env) });
        if (worktree) runtimeOptions.set(id, { worktree });
        historyCache.delete(projectId);
        changed();
        return id;
      })();
      return await reservation.result;
    } catch (error) {
      if (session && session.id !== known?.id && !quitting && !terminals.running().some(item => item.id === id)) {
        db.removeSession(session.id);
        changed();
      }
      throw error;
    } finally {
      preparingSessions.delete(id);
    }
  }

  async function openAgentSession(input, { session, project, cwd, file, nativeId, newId, worktree, fork }) {
    const { agent, projectId } = session;
    const viaScript = isWindowsScript(file);
    const yolo = input.yolo === true;
    const version = available.find(item => item.id === agent)?.version;
    const openCodeMajor = Number(/\b(\d+)\.\d+\.\d+/.exec(version ?? '')?.[1] ?? 1);
    const prepareOpenCode = agent === 'opencode' && openCodeMajor < 2;
    let notifications;
    let draft;
    let before;
    const agentFiles = createAgentDeliveryTracker(cwd, error => console.warn('Unable to watch Agent files:', error.message));
    const options = { yolo, worktree, cwd, files: agentFiles };
    try {
      const prompt = typeof input.prompt === 'string' ? input.prompt.trim().slice(0, 10000) : '';
      const context = prompt && input.includeContext ? (await projectContext(projectId, input.contextSelection, cwd)).text : '';
      const initialPrompt = context ? message('{0}\n\n## 当前任务\n{1}', context, prompt) : prompt;
      const nativePrompt = nativeId || viaScript ? '' : initialPrompt;
      const spec = agentCommand(agent, {
        nativeId, newId, launchId: session.id, fork, resumeCwd: worktree?.cwd, yolo, cwd: viaScript ? undefined : cwd,
        prompt: nativePrompt, notifications: true,
      });
      if (agent === 'codex') {
        const { enabled, rows } = providers.list();
        const provider = nativeId && await codexThreadProvider(env, nativeId);
        let index = 0;
        if (!nativeId && input.providerId != null) {
          index = rows.findIndex(row => row.id === input.providerId);
          if (!enabled || index < 0) throw Error(message('供应商配置已变更，请重新打开启动窗口。'));
        } else if (enabled && rows.length > 1) {
          index = await chooseProvider(nativeId ? 'resume' : 'start', cwd, rows);
          if (index < 0) throw Error(nativeId ? '已取消续接' : '已取消启动');
        }
        if (enabled && rows[index].id !== 'native') {
          const approve = async (from, to) =>
            await chooseProvider('switch', cwd, [to], from.name) === 0;
          options.route = await startRoute(rows.slice(index), providers.keyFor, approve, routeRequest, accountFor, provider || 'openai');
          spec.args.unshift(...options.route.args);
          Object.assign(spec.env, options.route.env);
        } else if (provider) {
          const value = /^[a-zA-Z_][a-zA-Z0-9_-]*$/.test(provider) && !['true','false','inf','nan'].includes(provider)
            ? provider : JSON.stringify(provider);
          spec.args.unshift('-c', 'model_provider=' + value);
        }
      }
      draft = viaScript && !nativeId ? initialPrompt : spec.input;
      if (draft || prepareOpenCode) options.prompt = prompt;
      const legacyBell = agent === 'antigravity' && await antigravityBellEnabled(env);
      const bridge = await (await getDeliverySetup()).prepareClient(agent);
      const deliveryConnection = await deliveryMcp.register(args =>
        agentFiles.report(args, value => recordAgentFiles(session.id, options, value)), { bridge, path: env.PATH })
        .catch(error => { console.warn('Unable to start Agent delivery MCP:', error.message); });
      options.deliveryConnection = deliveryConnection;
      const deliveryEnv = deliveryConnection?.env;
      const deliveryArgs = [];
      if (agent === 'opencode' && openCodeMajor >= 2 && bridge) deliveryArgs.push('--standalone');
      if (agent === 'codex' && !bridge && deliveryEnv) {
        deliveryArgs.push(
          '-c', 'mcp_servers.flyade-delivery.url=' + deliveryEnv.FLYADE_DELIVERY_MCP_URL,
          '-c', 'mcp_servers.flyade-delivery.bearer_token_env_var=FLYADE_DELIVERY_MCP_TOKEN',
        );
      }
      const launchEnv = { ...env, ...spec.env, ...deliveryEnv };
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
        : await agentNotifications(agent, app.getPath('temp'), onAlert, {
          env: launchEnv, version, file, delivery: Boolean(deliveryEnv) && !bridge,
        });
      if (!worktree && agent !== 'codex' && !session.nativeId && !notifications?.nativeId) {
        const previous = await listNativeHistory({ cwd, env: launchEnv, agents: [agent] });
        before = new Set(previous.map(item => item.nativeId));
      }
      if (closingTerminals || quitting) throw new Error('FlyADE 正在退出。');
      if (attachedProjectPath(projectId) !== project) throw new Error('项目的文件夹已经更改，请重试。');
      if (nativeId && !isAvailable(cwd)) throw new Error(message('原会话目录不可用（{0}）。', cwd));
      const args = prepareOpenCode && notifications ? notifications.args : [...deliveryArgs, ...(notifications?.args ?? []), ...spec.args];
      const launch = agentLaunch(file, args, { ...launchEnv, ...notifications?.env });
      if (nativePrompt && !draft) agentFiles.start();
      terminals.start({ id: session.id, projectId, agent, ...launch, cwd, legacyBell });
      if (nativePrompt && !draft) send('terminal:message', { projectId, text: prompt });
    } catch (error) {
      agentFiles.cancel();
      options.route?.dispose();
      options.deliveryConnection?.dispose();
      notifications?.dispose();
      throw error;
    }
    const live = db.updateSession(session.id, {
      cwd, exitCode: null, openedAt: Date.now(), endedAt: null, userStopped: false,
      ...(notifications?.nativeId ? { nativeId: notifications.nativeId } : {}),
    });
    sessionAlerts.delete(session.id);
    runtimeOptions.set(session.id, Object.assign(options, { notifications, draft: draft || null }));
    notifications?.start?.();
    historyCache.delete(projectId);
    scheduleDiscovery(live, { before, worktree: Boolean(worktree) });
    changed();
    return session.id;
  }

  async function projectHistory(projectId, refresh = false) {
    const cwd = attachedProjectPath(projectId);
    let entry = historyCache.get(projectId);
    if (refresh || !entry || entry.cwd !== cwd || Date.now() - entry.createdAt > 12000) {
      const result = (async () => {
        await getEnvironment();
        const worktrees = await listProjectWorktrees({ dataPath, projectId, project: cwd });
        const items = [];
        for (const directory of [cwd, ...worktrees.map(item => item.cwd)]) {
          items.push(...(await listNativeHistory({ cwd: directory, env })).map(item => ({ ...item, cwd: directory })));
        }
        const unique = new Map();
        for (const item of items.sort((a, b) => b.updatedAt - a.updatedAt)) {
          const key = `${item.agent}:${item.nativeId}`;
          if (!unique.has(key)) unique.set(key, item);
        }
        return [...unique.values()];
      })();
      entry = { cwd, createdAt: Date.now(), result };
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
    'workspace:get': () => {
      if (startup) refreshProjectAvailability();
      return snapshot();
    },
    'providers:answer': ({ id, index }) => providerPrompts.get(id)?.(index),
    'providers:get': providers.list,
    'providers:test-api': input => providers.testApi(input, providerRequest),
    'providers:test-model': async () => {
      try {
        const config = TOML.parse(await readFile(join(codexHome(await getEnvironment()), 'config.toml'), 'utf8'));
        const model = config.profiles?.[config.profile]?.model ?? config.model;
        if (typeof model === 'string') return model;
      } catch { /* The model is editable even without a local config. */ }
      return '';
    },
    'providers:auth-link': action => {
      if (!codexLogin?.url) throw Error('请重新发起登录。');
      if (action === 'copy') return clipboard.writeText(codexLogin.url);
      if (action === 'open') return shell.openExternal(codexLogin.url);
      throw Error('无效的登录操作。');
    },
    'providers:usage': async id => {
      if (!id || id === 'native') return codexUsage(await getEnvironment());
      return (await providers.codexAccount(id, runAccount, true)).summary;
    },
    'providers:manage': () => shell.openExternal('https://chatgpt.com/settings/usage'),
    'providers:cancel': () => codexLogin?.abort(),
    'providers:save': providers.save,
    'providers:login': async id => {
      if (codexLogin) throw Error('请先完成当前授权。');
      const attempt = codexLogin = new AbortController();
      try {
        return await providers.addChatGPT(() => runAccount({
          signal: attempt.signal,
          open: url => {
            attempt.url = url;
            return shell.openExternal(url).catch(() => {});
          },
        }), attempt.signal, id);
      } finally { codexLogin = null; }
    },
    'settings:get': () => preferences.get(),
    'updates:get': updates.state,
    'updates:check': updates.check,
    'updates:install': () => {
      if (updates.state().phase !== 'ready' || restartForUpdate || quitting) return;
      restartForUpdate = true;
      app.quit();
    },
    'updates:download': updates.download,
    'updates:cancel': updates.cancel,
    'updates:release': () => shell.openExternal(updates.releaseUrl()),
    'updates:reveal': () => { if (updates.savedPath()) shell.showItemInFolder(updates.savedPath()); },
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
      projectAvailability.set(path, true);
      changed();
      return project;
    },
    'projects:save': input => {
      const changingFolder = input.id && db.project(input.id).path !== input.path;
      if (changingFolder && dirtyProjects.has(input.id)) {
        throw new Error('此项目有未保存的文件，请先在项目文件中保存或放弃修改，再更换文件夹。');
      }
      if (changingFolder && projectHasOpenTerminal(input.id)) {
        throw new Error('请先结束此项目中运行的终端，再更换文件夹。');
      }
      const project = db.saveProject(input);
      refreshProjectAvailability();
      changed();
      return project;
    },
    'projects:remove': id => {
      if (dirtyProjects.has(id)) throw new Error('移除前请保存或放弃该项目中未保存的修改。');
      if (projectHasOpenTerminal(id)) throw new Error('移除前请结束该项目中运行的终端。');
      const sessions = db.sessions().filter(session => session.projectId === id);
      db.removeProject(id);
      for (const session of sessions) {
        clearDiscovery(session.id);
        sessionAlerts.delete(session.id);
        sessionDeliveries.delete(session.id);
      }
      for (const item of terminals.list()) if (item.projectId === id) runtimeOptions.delete(item.id);
      terminals.discardProject(id);
      historyCache.delete(id);
      changed();
    },
    'projects:reveal': id => shell.showItemInFolder(attachedProjectPath(id)),
    'projects:worktree-branches': async id => listProjectBranches({ project: attachedProjectPath(id), env: await loginEnvironment(agentBin), t: message }),
    'agents:refresh': () => refreshAgents(),
    'agents:install': id => startAgentInstall(id),
    'agents:download-flyenv': () => shell.openExternal('https://flyenv.com/download'),
    'agents:help': id => {
      const agent = agents.find(agent => agent.id === id);
      if (agent) return shell.openExternal(agent.site);
    },
    'session:start': input => startSession(input),
    'session:history': async ({ projectId, refresh, sessionId }) => {
      if (!sessionId) return (await projectHistory(projectId, refresh === true)).items;
      const session = db.session(sessionId);
      if (session.projectId !== projectId) throw new Error('此会话属于其他项目。');
      if (!isAvailable(session.cwd)) throw new Error(message('原会话目录不可用（{0}）。', session.cwd));
      await getEnvironment();
      return listNativeHistory({ cwd: session.cwd, env, agents: [session.agent] });
    },
    'session:resume-history': async input => {
      if (!validAgentNativeId(input.agent, input.nativeId)) throw new Error('此原生会话无法续接。');
      const { items } = await projectHistory(input.projectId);
      const match = items.find(item => item.agent === input.agent && item.nativeId === input.nativeId);
      if (!match) throw new Error('此会话已不在当前项目的原生历史中，请刷新列表。');
      return startSession({ projectId: input.projectId, yolo: input.yolo, worktree: input.worktree }, match);
    },
    'session:import': async input => {
      const cwd = attachedProjectPath(input.projectId);
      if (!validAgentNativeId(input.agent, input.nativeId)) throw new Error('请选择 Agent 并输入完整的原生会话 ID。');
      const nativeId = validNativeId(input.nativeId) ? input.nativeId.toLowerCase() : input.nativeId;
      const target = input.id ? db.session(input.id) : null;
      if (target && (target.projectId !== input.projectId || target.agent !== input.agent)) throw new Error('此会话属于其他项目或 Agent。');
      const known = db.linkedNativeSession(input.projectId, input.agent, nativeId);
      if (known && input.id && known.id !== input.id) throw new Error('此原生会话已经关联到此项目的另一条记录。');
      const linked = target ?? known;
      let sessionCwd = linked?.cwd ?? cwd;
      if (!known && sessionCwd === cwd) {
        await getEnvironment();
        const worktrees = await listProjectWorktrees({ dataPath, projectId: input.projectId, project: cwd });
        const matches = [];
        for (const worktree of worktrees) {
          const history = await listNativeHistory({ cwd: worktree.cwd, env, agents: [input.agent] });
          if (history.some(item => item.nativeId === nativeId)) matches.push(worktree.cwd);
        }
        if (matches.length === 1) sessionCwd = matches[0];
      }
      if (attachedProjectPath(input.projectId) !== cwd) throw new Error('项目的文件夹已经更改，请重试。');
      if (input.id && (preparingSessions.has(input.id) || terminals.running().some(terminal => terminal.id === input.id))) {
        throw new Error('请先结束此会话，再修改原生会话 ID。');
      }
      const session = linked ?? db.createSession(input.projectId, input.agent, input.title || agents.find(item => item.id === input.agent)?.label, nativeId);
      const updated = db.updateSession(session.id, { nativeId, cwd: sessionCwd });
      if (input.id) clearDiscovery(input.id);
      changed();
      return updated;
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
    'session:reveal-file': async ({ id, path }) => {
      const { projectId } = db.session(id);
      const delivery = sessionDeliveries.get(id);
      const target = await resolveAgentFile(delivery, path);
      if (delivery.reported && Object.hasOwn(delivery.reported, path)) {
        const location = await findReportedFileLocation(target);
        shell.showItemInFolder(target);
        return location;
      }
      const project = db.project(projectId).path;
      let worktreeFiles = null;
      if (relative(project, delivery.cwd)) {
        const worktrees = await listProjectWorktrees({ dataPath, projectId, project });
        const worktree = worktrees.find(item => !relative(item.cwd, delivery.cwd));
        if (!worktree) throw new Error('交付文件所在的工作目录不可用。');
        worktreeFiles = worktreeFilesFor(projectId, worktree);
      }
      shell.showItemInFolder(target);
      return { projectId, worktreeFiles, path };
    },
    'session:remove': id => {
      if (preparingSessions.has(id) || terminals.running().some(terminal => terminal.id === id)) throw new Error('请先结束此会话。');
      clearDiscovery(id);
      db.removeSession(id);
      sessionAlerts.delete(id);
      sessionDeliveries.delete(id);
      runtimeOptions.delete(id);
      changed();
    },
    'terminal:attach': id => terminals.attach(id),
    'terminal:git-head': async id => {
      const terminal = terminals.list().find(item => item.id === id && item.projectId);
      return terminal?.cwd ? readGitHead(terminal.cwd, await getEnvironment()) : null;
    },
    'terminal:draft': id => {
      const options = runtimeOptions.get(id);
      return options?.draft ? { text: options.draft, prompt: options.prompt } : null;
    },
    'terminal:draft-applied': id => {
      const options = runtimeOptions.get(id);
      if (options) { options.draft = null; changed(); }
    },
    'terminal:clipboard-text': () => clipboard.readText(),
    'terminal:open-link': async uri => {
      const url = typeof uri === 'string' ? URL.parse(uri) : null;
      if (!url || !['http:', 'https:'].includes(url.protocol)) {
        throw new Error('终端只支持打开 HTTP 或 HTTPS 链接。');
      }
      const { response } = await dialog.showMessageBox(window, {
        type: 'question',
        title: 'FlyADE',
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
    'git:status': async id => projectGitStatus(await projectWorkspaceRoot(id), await getEnvironment()),
    'git:action': async input => runProjectGitAction(await projectWorkspaceRoot(input.projectId), await getEnvironment(), input),
    'files:read': input => files.read(input),
    'files:preview-image': input => files.previewImage(input),
    'files:render-markdown': async text => {
      if (typeof text !== 'string' || Buffer.byteLength(text) > 2 * 1024 * 1024) throw new Error(message('无法预览 Markdown。'));
      markdownRenderer ??= import('./vendor/flyenv-markdown/markdown.mjs')
        .then(({ createMarkdownRenderer }) => createMarkdownRenderer())
        .catch(error => { markdownRenderer = undefined; throw error; });
      return (await markdownRenderer).renderAsync(text);
    },
    'files:save': input => files.save(input),
    'files:create': input => files.create(input),
    'files:rename': input => files.rename(input),
    'files:transfer': input => files.transfer(input),
    'files:review-copy': input => files.reviewCopy(input),
    'files:apply-copy': input => files.applyCopy(input),
    'files:cancel-copy': input => files.cancelCopy(input),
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
      if (!paths.length) return { paths: [] };
      return files.importFiles({ ...input, paths });
    },
    'files:write-clipboard': async ({ projectId, paths }) => {
      if (!Array.isArray(paths) || !paths.length || paths.length > 128) throw new Error('请选择要复制的文件。');
      const absolute = await Promise.all(paths.map(path => files.resolve({ projectId, path })));
      await copyClipboardFiles(clipboard, ClipboardItem, absolute);
    },
    'terminal:stop': id => {
      const options = runtimeOptions.get(id);
      options?.route?.dispose();
      options?.deliveryConnection?.dispose();
      options?.files?.cancel();
      terminals.stop(id);
      changed();
    },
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
      const detected = available.length ? available : await (agentRefresh ?? refreshAgents(false));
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
    'delivery:configure-agents': async client => {
      const detected = client == null && (available.length ? available : await (agentRefresh ?? refreshAgents(false)));
      const ids = detected ? detected.filter(agent => agent.available).map(agent => agent.id) : [client];
      return (await getDeliverySetup()).configure(ids, preferences.get().language);
    },
    'delivery:agent-rules': () => deliveryRules(preferences.get().language),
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
    'context:get': ({ projectId, selection }) => projectContext(projectId, selection),
    'util:copy': value => {
      if (typeof value === 'string' && value.length <= 6_000_000) return clipboard.writeText(value);
    },
  };

  const trusted = event => event.sender === window?.webContents && event.senderFrame === event.sender.mainFrame;
  for (const [channel, handler] of Object.entries(handlers)) {
    ipcMain.handle(channel, async (event, input) => {
      if (!trusted(event)) return { error: message('无法从此窗口执行操作。') };
      try {
        if (channel.startsWith('memory:')) await getMemory();
        return { value: await handler(input) };
      } catch (error) {
        const problem = error.code?.startsWith('ERR_SQLITE') ? '工作台数据操作失败，请重试。' : error.message;
        return { error: message(problem || '操作失败，请重试。') };
      }
    });
  }
  ipcMain.on('workbench:ready', event => {
    if (trusted(event)) startBackground();
  });
  ipcMain.on('files:dirty-count', (event, payload) => {
    if (!trusted(event) || !Number.isSafeInteger(payload?.total) || payload.total < 0 || !Array.isArray(payload.projects)) return;
    dirtyFiles = payload.total;
    dirtyProjects = new Set(payload.projects.filter(item => typeof item?.id === 'string' && item.count > 0).map(item => item.id));
  });
  ipcMain.on('terminal:write', (event, { id, data, submit }) => {
    if (!trusted(event)) return;
    const alert = sessionAlerts.get(id);
    const waiting = alert?.managed && ['approval', 'input', 'auth'].includes(alert.reason);
    const files = runtimeOptions.get(id)?.files;
    if (data === '\x03') files?.cancel();
    else if (submit === true && data === '\r' && files && terminals.isWritable(id)) files.start();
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
    const previous = windowState.get();
    window = new BrowserWindow({
      title: 'FlyADE',
      icon: join(assetPath, process.platform === 'win32' ? 'flyade-app.png' : 'flyade-desktop.png'),
      width: 1440,
      height: 940,
      ...minimum,
      ...previous?.bounds,
      show: false,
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
    windowState.restore(window);
    windowState.track(window);
    window.on('focus', () => {
      if (!startup) return;
      refreshProjectAvailability();
      changed();
    });
    window.on('blur', () => globalShortcut.setSuspended(false));
    window.once('closed', () => capture.abort());
    window.on('close', event => {
      if (quitting || updates.state().phase === 'installing') return;
      event.preventDefault();
      windowState.remember(window);
      window.hide();
    });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', event => event.preventDefault());
    window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    void window.loadFile(join(import.meta.dirname, '../dist/index.html'));
    window.show();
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
      { id: 'show', label: message('显示 FlyADE'), click: showWindow },
      { type: 'separator' },
      { id: 'quit', label: message('退出 FlyADE'), click: () => app.quit() },
    ]));
  }

  app.on('second-instance', showWindow);
  app.on('activate', showWindow);
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
  app.on('before-quit', event => {
    if (quitting) return;
    capture.abort();
    if (!closingTerminals && (dirtyFiles || terminals.running().length) && window && !window.isDestroyed() && !window.isVisible()) showWindow();
    if (!closingTerminals && updates.state().phase !== 'installing' && !confirmDiscardingFiles()) {
      restartForUpdate = false;
      event.preventDefault();
      return;
    }
    const running = terminals.running();
    if (running.length && !closingTerminals) {
      event.preventDefault();
      const choice = dialog.showMessageBoxSync({
        type: 'warning', title: message('退出 FlyADE'), message: message('退出将结束正在运行的终端和 Agent。'),
        detail: message('Agent 已保存的原生会话可以在下次打开时继续。'),
        buttons: [message('取消'), message('结束并退出')], defaultId: 0, cancelId: 0,
      });
      if (choice === 0) { restartForUpdate = false; return; }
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
    if (restartForUpdate && updates.state().phase === 'ready') {
      event.preventDefault();
      closingTerminals = true;
      setImmediate(() => updates.install());
      return;
    }
    for (const item of running.filter(item => item.agent !== 'shell')) {
      db.updateSession(item.id, { endedAt: Date.now(), userStopped: true });
    }
    quitting = true;
    clearTimeout(startupTimer);
    if (window && !window.isDestroyed()) windowState.remember(window);
    for (const options of runtimeOptions.values()) {
      options.notifications?.dispose();
      options.files?.cancel();
    }
    tray?.destroy();
    tray = null;
    for (const id of discoveries.keys()) clearDiscovery(id);
    capture.disposeShortcut();
    nativeTheme.off('updated', refreshWindowBackground);
    event.preventDefault();
    void Promise.all([
      updates.close(),
      windowState.flush(),
      deliveryMcp.close(),
      memoryLoading?.then(service => service.close()).catch(error => console.error('FlyADE memory shutdown:', error.message)),
    ]).finally(() => {
      db.close();
      app.quit();
    });
  });

  if (process.platform !== 'darwin') Menu.setApplicationMenu(null);
  const trayAsset = { darwin: 'flyade-trayTemplate.png', win32: 'flyade-tray.ico', linux: 'flyade-tray-linux.png' };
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
    if (!app.isPackaged) app.dock?.setIcon(join(assetPath, 'flyade-desktop.png'));
  }
  tray = new Tray(trayIcon);
  tray.setToolTip('FlyADE');
  tray.on('click', showWindow);
  refreshTrayMenu();
  createWindow();
  // Keep MCP autostart available if the renderer cannot report its first frame.
  startupTimer = setTimeout(startBackground, 3000);
  startupTimer.unref();

  function startBackground() {
    if (startup || quitting) return;
    clearTimeout(startupTimer);
    refreshProjectAvailability();
    void getMemory().catch(error => console.error('FlyADE memory startup:', error.message));
    startup = (async () => {
      await (agentRefresh ?? refreshAgents(false));
      if (quitting) return;
      const worktreesByProject = new Map();
      for (const session of db.sessions().filter(item => !item.nativeId)) {
        if (quitting || closingTerminals) return;
        const { path: project } = db.project(session.projectId);
        const worktree = session.cwd !== project;
        if (worktree) {
          if (!worktreesByProject.has(session.projectId)) {
            const worktrees = await listProjectWorktrees({ dataPath, projectId: session.projectId, project });
            worktreesByProject.set(session.projectId, new Set(worktrees.map(item => item.cwd)));
          }
          if (!worktreesByProject.get(session.projectId).has(session.cwd)) continue;
        }
        const job = scheduleDiscovery(session, { worktree });
        if (!job) continue;
        job.endedAt = session.endedAt ?? Date.now();
        job.remaining = 1;
        await job.tick();
      }
    })().catch(error => console.error('FlyADE agent startup:', error.message));
  }
}
