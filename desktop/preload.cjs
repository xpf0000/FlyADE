const { contextBridge, ipcRenderer, webUtils } = require('electron');

const invoke = channel => async input => {
  const result = await ipcRenderer.invoke(channel, input);
  if (result.error) throw new Error(result.error);
  return result.value;
};

const subscribe = (channel, callback) => {
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

function dropPaths(items) {
  if (!Array.isArray(items)) return [];
  return items.flatMap(file => {
    try {
      const path = webUtils.getPathForFile(file);
      return path ? [path] : [];
    } catch { return []; }
  });
}

contextBridge.exposeInMainWorld('flyade', {
  providers: {
    onPrompt: callback => subscribe('providers:prompt', callback), answer: invoke('providers:answer'),
    get: invoke('providers:get'), save: invoke('providers:save'), login: invoke('providers:login'),
    cancel: invoke('providers:cancel'),
    testApi: invoke('providers:test-api'), testModel: invoke('providers:test-model'),
    authLink: invoke('providers:auth-link'), usage: invoke('providers:usage'), manage: invoke('providers:manage'),
  },
  settings: invoke('settings:get'),
  updates: {
    state: invoke('updates:get'), check: invoke('updates:check'), install: invoke('updates:install'), download: invoke('updates:download'),
    cancel: invoke('updates:cancel'), release: invoke('updates:release'), reveal: invoke('updates:reveal'),
    onChanged: callback => subscribe('updates:changed', callback),
  },
  updateSettings: invoke('settings:update'),
  captureTarget: invoke('capture:target'),
  suspendCaptureShortcut: invoke('capture:suspend-shortcut'),
  captureDesktop: invoke('capture:start'),
  openCaptureFolder: invoke('capture:folder'),
  clearCaptureFolder: invoke('capture:clear'),
  onCaptureResult: callback => subscribe('capture:result', callback),
  workspace: invoke('workspace:get'),
  workbenchReady: () => ipcRenderer.send('workbench:ready'),
  onWorkspace: callback => subscribe('workspace:changed', callback),
  openProject: invoke('projects:open'),
  chooseProject: invoke('projects:choose'),
  saveProject: invoke('projects:save'),
  removeProject: invoke('projects:remove'),
  revealProject: invoke('projects:reveal'),
  worktreeBranches: invoke('projects:worktree-branches'),
  refreshAgents: invoke('agents:refresh'),
  installAgent: invoke('agents:install'),
  downloadFlyEnv: invoke('agents:download-flyenv'),
  agentHelp: invoke('agents:help'),
  start: invoke('session:start'),
  importSession: invoke('session:import'),
  nativeHistory: invoke('session:history'),
  resumeHistory: invoke('session:resume-history'),
  editSession: invoke('session:edit'),
  readSessionAlert: invoke('session:read-alert'),
  revealSessionFile: invoke('session:reveal-file'),
  removeSession: invoke('session:remove'),
  stop: invoke('terminal:stop'),
  attach: invoke('terminal:attach'),
  terminalGitHead: invoke('terminal:git-head'),
  terminalDraft: invoke('terminal:draft'),
  onMessage: callback => subscribe('terminal:message', callback),
  draftApplied: invoke('terminal:draft-applied'),
  readTerminalClipboard: invoke('terminal:clipboard-text'),
  openTerminalLink: invoke('terminal:open-link'),
  capture: invoke('terminal:capture'),
  files: {
    trackDirty: count => ipcRenderer.send('files:dirty-count', count),
    onCapturesChanged: callback => subscribe('files:captures-changed', callback),
    list: invoke('files:list'),
    gitStatus: invoke('git:status'),
    gitAction: invoke('git:action'),
    read: invoke('files:read'),
    previewImage: invoke('files:preview-image'),
    renderMarkdown: invoke('files:render-markdown'),
    save: invoke('files:save'),
    create: invoke('files:create'),
    rename: invoke('files:rename'),
    transfer: invoke('files:transfer'),
    reviewCopy: invoke('files:review-copy'),
    applyCopy: invoke('files:apply-copy'),
    cancelCopy: invoke('files:cancel-copy'),
    trash: invoke('files:trash'),
    reveal: invoke('files:reveal'),
    resolve: invoke('files:resolve'),
    open: invoke('files:open'),
    clipboard: invoke('files:clipboard'),
    writeClipboard: invoke('files:write-clipboard'),
    importDrop: (input, items) => invoke('files:import')({ ...input, paths: dropPaths(items) }),
    dropPaths,
  },
  onData: callback => subscribe('terminal:data', callback),
  write: (id, data, submit) => ipcRenderer.send('terminal:write', { id, data, submit }),
  resize: (id, cols, rows) => ipcRenderer.send('terminal:size', { id, cols, rows }),
  notes: invoke('memory:list'),
  saveNote: invoke('memory:save'),
  removeNote: invoke('memory:remove'),
  onMemoryChanged: callback => subscribe('memory:changed', callback),
  memory: {
    universe: invoke('memory:universe'),
    universeForProject: (projectId, filters) => invoke('memory:project-universe')({ projectId, filters }),
    callForProject: (projectId, method, input) => invoke('memory:project-call')({ projectId, method, input }),
    listProjects: invoke('memory:projects'),
    relinkProject: invoke('memory:relink-project'),
    search: invoke('memory:search'),
    get: invoke('memory:get'),
    store: invoke('memory:store'),
    update: invoke('memory:update'),
    forget: invoke('memory:forget'),
    calls: invoke('memory:calls'),
    serviceStatus: invoke('memory:service-status'),
    startService: invoke('memory:start-service'),
    stopService: invoke('memory:stop-service'),
    onServiceChanged: callback => subscribe('memory:service-changed', callback),
    configuredClients: invoke('memory:configured-clients'),
    quickSetup: invoke('memory:quick-setup'),
    configureClient: invoke('memory:configure-client'),
    configSnippet: invoke('memory:config-snippet'),
    rules: invoke('memory:rules'),
    installRules: (client, projectPath) => invoke('memory:install-rules')({ client, projectPath }),
    configureDeliveries: invoke('delivery:configure-agents'),
    deliveryRules: invoke('delivery:agent-rules'),
    backup: invoke('memory:backup'),
    restoreBackup: invoke('memory:restore'),
  },
  context: (projectId, selection) => invoke('context:get')({ projectId, selection }),
  copy: invoke('util:copy'),
});
