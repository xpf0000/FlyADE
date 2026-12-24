import { t } from './i18n.mjs';
import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { promptBuffer, saveMessage } from './messages.mjs';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { Bell, Camera, ClipboardPaste, Columns2, FileInput, FolderOpen, GitBranch, Keyboard, LoaderCircle, Send, Square, Terminal as TerminalIcon } from 'lucide-react';
import { terminalDraftText, terminalPathText } from './terminal-input.mjs';
import { activateWebgl, terminalFont } from './terminal-renderer.mjs';
import { codexTerminalOutput, codexTerminalTheme } from './codex-terminal-colors.mjs';
import '@fontsource/jetbrains-mono/latin-400.css';
import '@fontsource/jetbrains-mono/latin-700.css';
import './terminal-fonts.css';
import '@xterm/xterm/css/xterm.css';
import './terminal-pane.css';

const projectFileType = 'application/x-flyade-file';
const platform = navigator.platform.startsWith('Win') ? 'win32' : undefined;
const mac = navigator.platform.startsWith('Mac');
// ConPTY's Win32 input sequence carries the virtual key, scan code and Ctrl modifier.
const windowsCtrlJ = '\x1b[74;36;10;1;8;1_';
// ConPTY can hold a bare ESC byte while waiting for the rest of a VT sequence.
const escapeKey = platform === 'win32' ? '\x1b[27;1;27;1;0;1_' : '\x1b';
// Windows Codex can treat Enter as part of a paste burst for 120 ms after input.
const windowsCodexPasteDelay = 180;
const installResults = {
  running: '正在安装…', checking: '正在刷新 PATH 并检测…', success: '安装完成，已检测到 CLI',
  failed: '安装失败 · 退出码 {0}', cancelled: '安装已取消', undetected: '安装命令已完成，CLI 检测未通过',
};
const terminalThemes = {
  dark: {
    background: '#1e211f', foreground: '#eeece5', cursor: '#e99573', cursorAccent: '#1e211f',
    selectionBackground: '#554b41', black: '#363b37', brightBlack: '#88928a',
    red: '#ed907d', green: '#abce96', yellow: '#dfc98f', blue: '#99bdf0',
    magenta: '#d5abda', cyan: '#91cccc', white: '#eeece5',
    brightRed: '#ffad9d', brightGreen: '#c8e8ae', brightYellow: '#f5dc9f', brightBlue: '#b8d4ff',
    brightMagenta: '#edbdf0', brightCyan: '#b0e5e0', brightWhite: '#ffffff',
  },
  light: {
    background: '#fffcf6', foreground: '#2f352d', cursor: '#973f26', cursorAccent: '#fffcf6',
    selectionBackground: '#e4dbca', black: '#343b34', brightBlack: '#626c63',
    red: '#a1382c', green: '#346441', yellow: '#775515', blue: '#2e5595',
    magenta: '#764388', cyan: '#206774', white: '#343b34',
    brightRed: '#9a473a', brightGreen: '#446c37', brightYellow: '#7d5b21', brightBlue: '#3a5990',
    brightMagenta: '#834b87', brightCyan: '#287277', brightWhite: '#20261f',
  },
};
const codexThemes = Object.fromEntries(Object.entries(terminalThemes).map(([appearance, palette]) =>
  [appearance, codexTerminalTheme(palette, appearance)]));
const primaryFontReady = Promise.allSettled([
  document.fonts.load('400 13px "JetBrains Mono"', '0'),
  document.fonts.load('700 13px "JetBrains Mono"', '0'),
]);
let cjkFontReady;
function loadCjkFont() {
  cjkFontReady ??= document.fonts.load('400 13px "FlyADE Terminal CJK"', '中文').catch(() => []);
  return cjkFontReady;
}

function hasFilePaths(transfer) {
  return transfer?.types.includes('Files') || transfer?.types.includes(projectFileType);
}

function TerminalPane({ item, position, active, label, select, session, sessionAction, stop, draft, onDraftApplied, capture, capturing, notice, theme, fillTerminal }) {
  const auth = useRef(false);
  auth.current = session?.alert?.reason === 'auth';
  const [record] = useState(() => item.projectId && !item.installation && item.agent !== 'shell'
    ? promptBuffer(text => !auth.current && saveMessage(item.projectId, { text }, notice)) : () => {});
  const inserting = useRef(false);
  const { id } = item;
  const api = window.flyade;
  const element = useRef(null);
  const editor = useRef(null);
  const submitTimer = useRef(null);
  const terminal = useRef(null);
  const fitCurrent = useRef(null);
  const available = useRef(false);
  const colors = useRef(null);
  const codex = item.agent === 'codex';
  colors.current = (codex ? codexThemes : terminalThemes)[theme];
  const visible = position > 0;
  const isVisible = useRef(visible);
  const [opened, setOpened] = useState(visible);
  const [ready, setReady] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [inputOpen, setInputOpen] = useState(false);
  const [inputText, setInputText] = useState('');
  const [gitHead, setGitHead] = useState(null);
  const canInput = item.running && !item.stopping;
  const interactive = visible && canInput && ready;
  useLayoutEffect(() => {
    isVisible.current = visible;
    if (visible) {
      setOpened(true);
      fitCurrent.current?.();
    } else {
      setDragging(false);
    }
  }, [visible]);
  useLayoutEffect(() => {
    available.current = interactive;
    return () => { available.current = false; };
  }, [interactive]);

  useEffect(() => {
    if (!visible || !item.projectId || !item.cwd) return;
    let active = true;
    let timer;
    async function refreshGitHead() {
      const head = await api.terminalGitHead(id).catch(() => null);
      if (!active) return;
      setGitHead(previous => previous?.branch === head?.branch && previous?.commit === head?.commit ? previous : head);
      if (item.running) timer = setTimeout(refreshGitHead, 2400);
    }
    void refreshGitHead();
    return () => { active = false; clearTimeout(timer); };
  }, [api, id, item.cwd, item.projectId, item.running, visible]);

  useEffect(() => {
    if (!opened) return;
    const openLink = (_event, uri) => {
      void api.openTerminalLink(uri).catch(error => notice(error.message, true));
    };
    const term = new Terminal({
      fontFamily: terminalFont,
      fontSize: 13,
      lineHeight: 1.2,
      letterSpacing: 0,
      allowTransparency: false,
      cursorBlink: true,
      cursorStyle: 'bar',
      scrollback: 5000,
      minimumContrastRatio: 4.5,
      linkHandler: { activate: openLink },
      theme: colors.current,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.loadAddon(new WebLinksAddon(openLink));
    let disposed = false;
    const rendererLifetime = new AbortController();
    let attached = false;
    let historyEnd = 0;
    const queued = [];
    // Disable clipboard control sequences. Clipboard shortcuts still work through the app.
    const oscClipboard = term.parser.registerOscHandler(52, () => true);
    term.attachCustomKeyEventHandler(event => {
      if (event.type !== 'keydown' || !event.ctrlKey || event.altKey || event.metaKey) return true;
      if (event.code === 'KeyC' && term.hasSelection()) {
        event.preventDefault();
        void api.copy(term.getSelection()).catch(error => notice(error.message, true));
        return false;
      }
      if (platform === 'win32' && event.code === 'KeyV') {
        event.preventDefault();
        if (attached && available.current) {
          const forwardEmptyClipboard = !event.shiftKey;
          void api.readTerminalClipboard().then(text => {
            if (disposed || !available.current || document.activeElement !== term.textarea) return;
            if (text) paste(text);
            else if (forwardEmptyClipboard) api.write(id, '\x16');
          }).catch(error => notice(error.message, true));
        }
        return false;
      }
      if (platform === 'win32' && event.code === 'KeyJ' && !event.shiftKey) {
        event.preventDefault();
        if (attached && available.current) {
          record('\n');
          api.write(id, windowsCtrlJ);
        }
        return false;
      }
      return true;
    });
    let submitKey = false;
    let keyboardInput = false;
    const keyInput = term.onKey(({ key, domEvent }) => {
      keyboardInput = true;
      clearTimeout(submitTimer.current);
      submitKey = key === '\r' && domEvent.key === 'Enter' && !domEvent.isComposing
        && !domEvent.shiftKey && !domEvent.ctrlKey && !domEvent.altKey && !domEvent.metaKey;
    });
    const input = term.onData(data => {
      if (attached) {
        const submit = submitKey && data === '\r';
        api.write(id, data === '\x1b' ? escapeKey : data, submit);
        // xterm emits device reports and focus events here as well as user input.
        if (!inserting.current && document.activeElement === term.textarea &&
            (keyboardInput || !data.startsWith('\x1b') || data.startsWith('\x1b[200~'))) {
          record(auth.current ? '\x03' : data, submit);
        }
      }
      submitKey = false;
      keyboardInput = false;
    });
    let lastSize;
    const syncSize = () => {
      const size = `${term.cols}:${term.rows}`;
      if (size === lastSize) return;
      lastSize = size;
      api.resize(id, term.cols, term.rows);
    };
    const resize = term.onResize(syncSize);
    const styleOutput = codex ? codexTerminalOutput() : null;
    const onChunk = chunk => {
      if (chunk.seq <= historyEnd) return;
      historyEnd = chunk.seq;
      term.write(styleOutput ? styleOutput(chunk.data) : chunk.data);
    };
    const detach = api.onData(chunk => {
      if (chunk.id !== id) return;
      if (attached) onChunk(chunk);
      else queued.push(chunk);
    });
    const fitTerminal = () => {
      const host = element.current;
      if (disposed || !isVisible.current || !host || host.clientWidth <= 40 || host.clientHeight <= 40) return;
      fit.fit();
      syncSize();
    };
    const observer = new ResizeObserver(fitTerminal);
    const render = primaryFontReady.then(() => {
      if (disposed) return;
      term.options.theme = colors.current;
      term.open(element.current);
      terminal.current = term;
      fitCurrent.current = fitTerminal;
      fitTerminal();
      observer.observe(element.current);
      // Keep rendering with the DOM while fonts load. xterm shares its WebGL atlas
      // across panes, but clearing it invalidates only the calling pane's model.
      void Promise.all([loadCjkFont(), import('@xterm/addon-webgl').catch(() => null)]).then(([, webgl]) => {
        if (disposed) return;
        if (!webgl || !activateWebgl(term, webgl.WebglAddon, fitTerminal, rendererLifetime.signal)) {
          fitTerminal();
          term.refresh(0, term.rows - 1);
        }
      });
    });
    Promise.all([render, api.attach(id)]).then(([, state]) => {
      if (disposed) return;
      if (!state) throw new Error(t("终端已关闭。"));
      fitTerminal();
      for (const chunk of state.chunks) onChunk(chunk);
      const finishAttach = () => {
        if (disposed) return;
        for (const chunk of queued) onChunk(chunk);
        queued.length = 0;
        attached = true;
        term.write('', () => {
          if (disposed) return;
          fitTerminal();
          setReady(true);
        });
      };
      // A new PTY can query the terminal during startup. Replaying an existing
      // PTY's output must not send those device responses into the live prompt.
      if (state.replay) term.write('', finishAttach);
      else finishAttach();
    }).catch(() => { if (!disposed) term.writeln(t("无法连接终端，请从左侧重新打开。")); });
    return () => {
      disposed = true;
      rendererLifetime.abort();
      clearTimeout(submitTimer.current);
      terminal.current = null;
      fitCurrent.current = null;
      detach();
      observer.disconnect();
      keyInput.dispose();
      input.dispose();
      resize.dispose();
      oscClipboard.dispose();
      term.dispose();
    };
  }, [api, id, opened, codex]);

  useEffect(() => {
    if (terminal.current) terminal.current.options.theme = colors.current;
  }, [theme]);

  function focus() {
    if (isVisible.current && !document.querySelector('dialog[open]')) terminal.current?.focus();
  }

  useEffect(() => {
    if (active && ready && document.activeElement !== editor.current) focus();
  }, [active, ready]);

  useEffect(() => {
    if (inputOpen && interactive) editor.current?.focus();
  }, [inputOpen, interactive]);

  function paste(text, { allowHidden = false, message = text } = {}) {
    if (!terminal.current || !(allowHidden ? canInput && ready : available.current)) return false;
    if (text.length > 500_000) throw new Error(t("插入的内容过长，请分批粘贴。"));
    if (!text) return false;
    clearTimeout(submitTimer.current);
    inserting.current = true;
    try { terminal.current.paste(text); }
    finally { inserting.current = false; }
    if (auth.current) record('\x03');
    else record(message, false, true);
    focus();
    return true;
  }

  function useScreenshot(path) {
    if (paste(`${terminalPathText([path], platform)} `, { allowHidden: true })) notice(t("截图路径已插入终端。"));
    else notice(t("截图已保存至 {0}", path));
  }

  useEffect(() => {
    if (!opened) return;
    return api.onCaptureResult(result => {
      if (result.terminalId === id && result.path) useScreenshot(result.path);
    });
  }, [api, canInput, id, notice, opened, ready]);

  function fileDrag(event) {
    if (!hasFilePaths(event.dataTransfer)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = interactive ? 'copy' : 'none';
    setDragging(interactive);
  }

  async function insertFiles(event) {
    if (!hasFilePaths(event.dataTransfer)) return;
    event.preventDefault();
    event.stopPropagation();
    setDragging(false);
    if (!interactive) return;
    try {
      const reference = event.dataTransfer.getData(projectFileType);
      const paths = reference
        ? [await api.files.resolve(JSON.parse(reference))]
        : api.files.dropPaths(Array.from(event.dataTransfer.files));
      if (!paths.length || paths.some(path => typeof path !== 'string' || !path)) {
        throw new Error(t("无法读取拖入文件的路径。"));
      }
      if (!paste(`${terminalPathText(paths, platform)} `)) throw new Error(t("终端已关闭，无法插入文件路径。"));
    } catch (error) {
      notice(error.message, true);
    }
  }

  async function insertScreenshot() {
    try {
      const path = await capture(id);
      if (!path) {
        focus();
        return;
      }
      useScreenshot(path);
    } catch (error) {
      notice(error.message, true);
    }
  }

  function pasteEditedText(text, message) {
    const bracketed = Boolean(terminal.current?.modes.bracketedPasteMode);
    if (!paste(terminalDraftText(text, bracketed), { message })) return false;
    if (!bracketed && /[\r\n]/.test(text)) notice(t("已插入终端，换行已转换为空格。"));
    return true;
  }

  useImperativeHandle(fillTerminal, () => text => {
    try { return pasteEditedText(text); }
    catch (error) { notice(error.message, true); return false; }
  });

  function insertDraft() {
    try {
      if (pasteEditedText(draft.text, draft.prompt)) onDraftApplied(id);
    } catch (error) {
      notice(error.message, true);
    }
  }

  function insertInput(submit) {
    try {
      if (pasteEditedText(inputText, inputText)) {
        if (submit) {
          const send = () => {
            api.write(id, '\r', true);
            record('\r', true);
          };
          if (platform === 'win32' && codex) submitTimer.current = setTimeout(send, windowsCodexPasteDelay);
          else send();
        }
        setInputText('');
        setInputOpen(false);
      }
    } catch (error) {
      notice(error.message, true);
    }
  }

  function forwardEscape(event) {
    if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing ||
      event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !interactive ||
      element.current?.contains(event.target)) return;
    event.preventDefault();
    clearTimeout(submitTimer.current);
    record('\x1b');
    api.write(id, escapeKey);
  }

  if (!opened) return null;
  const result = item.stopping ? t("正在结束") : item.installation
    ? t(item.installation.error && item.installation.status === 'failed' ? '安装失败' : installResults[item.installation.status], item.exitCode ?? t('未知'))
    : item.running ? t("已连接") : item.userStopped ? t("已结束") : t("已退出 · {0}", item.exitCode ?? t('未知'));
  const attention = session?.attention;
  const deliveryCount = session?.delivery?.paths.length ?? 0;
  const deliveryLabel = t('查看交付文件（{0}）', deliveryCount);
  const headLabel = gitHead && (gitHead.branch ?? t('分离 HEAD · {0}', gitHead.commit));
  return <section className="terminal-pane" data-position={position} inert={!visible} onKeyDown={forwardEscape}>
    <div className="terminal-pane-header">
      <TerminalIcon size={15} /><strong title={item.cwd ? `${label}\n${item.cwd}` : label}>{label}</strong>
      {headLabel && <span className="terminal-git-head" title={gitHead.branch ? t('Git 分支 {0}', headLabel) : headLabel}>
        <GitBranch size={13} /><span className="truncate">{headLabel}</span>
      </span>}
      {item.worktree && <span className="terminal-mode" title={item.cwd}>Worktree</span>}
      {item.yolo && <span className="terminal-mode" title={t("YOLO 模式")}>YOLO</span>}
      <span className="terminal-result" data-install={Boolean(item.installation)} role={item.installation ? 'status' : undefined} title={item.installation ? result : undefined}>{result}</span>
      <div className="terminal-pane-actions">
        {canInput && <button type="button" className="stop-button terminal-input-toggle" disabled={!interactive}
          aria-expanded={inputOpen} aria-controls={`terminal-input-${id}`}
          aria-label={t("输入框")} title={t("输入框")} onClick={() => {
            if (inputOpen) focus();
            setInputOpen(!inputOpen);
          }}><Keyboard size={14} /><span>{t("输入框")}</span></button>}
        {canInput && draft && <button type="button" className="stop-button terminal-draft" onClick={insertDraft}
          disabled={!interactive} title={t("粘贴任务草稿")} aria-label={t("粘贴任务草稿")}>
          <ClipboardPaste size={14} /><span>{t("粘贴任务草稿")}</span>
        </button>}
        {canInput && <button type="button" className="stop-button terminal-capture" onClick={insertScreenshot}
          disabled={!interactive || Boolean(capturing)} aria-busy={capturing === id}
          title={capturing ? t("正在选择截图区域，Esc 取消") : t("选择区域并插入截图路径")} aria-label={t("截图到终端")}>
          {capturing === id ? <LoaderCircle size={14} className="terminal-capture-spinner" /> : <Camera size={14} />}<span>{t("截图")}</span>
        </button>}
        {deliveryCount > 0 && <button type="button" className="stop-button terminal-delivery"
          title={deliveryLabel} aria-label={deliveryLabel} onClick={() => sessionAction('delivery', session)}>
          <FolderOpen size={14} /><span>{t('交付文件')}</span>
        </button>}
        {item.agent !== 'shell' && <button type="button" className="stop-button terminal-bell" aria-pressed={attention || false}
          title={attention ? t("取消等我") : t("标为等我")} aria-label={attention ? t("取消等我") : t("标为等我")} onClick={() => { if (session) sessionAction('attention', session); }}>
          <Bell size={13} />
        </button>}
        {canInput && <button type="button" className="stop-button terminal-stop" onClick={() => stop(item)} title={t("结束终端")} aria-label={t("结束")}>
          <Square size={12} /><span>{t("结束")}</span>
        </button>}
      </div>
    </div>
    {item.installation?.error && <p className="terminal-install-error" role="alert">{t(item.installation.error)}</p>}
    <div className="terminal-surface" onFocus={active ? undefined : select} onDragEnter={fileDrag} onDragOver={fileDrag} onDrop={insertFiles}
      onDragLeave={event => {
        if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false);
      }}>
      <div className="xterm-host" aria-label={label} ref={element} />
      {interactive && dragging && <div className="terminal-drop-target"><FileInput size={19} />{t("放开以插入文件路径")}</div>}
    </div>
    {canInput && <div className="terminal-input-editor" id={`terminal-input-${id}`} data-open={inputOpen} inert={!inputOpen}>
      <textarea ref={editor} rows={2} value={inputText} aria-label={t("终端输入")} placeholder={t("编辑要插入终端的内容")}
        spellCheck={false} onFocus={active ? undefined : select} onChange={event => setInputText(event.target.value)} />
      <div className="terminal-input-actions">
        <button type="button" className="stop-button" disabled={!inputText} onClick={() => {
          setInputText('');
          editor.current?.focus();
        }}>{t("清空输入")}</button>
        <button type="button" className="stop-button" disabled={!interactive || !inputText} onClick={() => insertInput(false)}>{t("插入终端")}</button>
        <button type="button" className="stop-button" disabled={!interactive || !inputText.trim()} onClick={() => insertInput(true)}>
          <Send size={13} />{t("发送")}
        </button>
      </div>
    </div>}
  </section>;
}

export function TerminalDeck({
  terminal, other, firstPaneId, variants, labelFor, choose, setSplit, stop, sessionFor, sessionAction, theme,
  draftFor = () => null, onDraftApplied = () => {}, notice = () => {}, fillTerminal,
}) {
  const captureLock = useRef(false);
  const [capturing, setCapturing] = useState(null);
  const primaryId = terminal?.id;
  const otherFirst = other && other.id === firstPaneId;
  const firstId = otherFirst ? other.id : primaryId;
  const secondId = otherFirst ? primaryId : other?.id;
  const shortcuts = [
    ...(platform === 'win32' ? ['Ctrl+J 换行', 'Ctrl+V 粘贴', '鼠标模式下 Shift 拖选'] : []),
    'Ctrl+C 复制选中文字或中断进程',
  ].map(label => t(label)).join(' · ');
  async function capture(id) {
    if (captureLock.current) return null;
    captureLock.current = true;
    setCapturing(id);
    try {
      return await window.flyade.capture({ terminalId: id });
    } finally {
      captureLock.current = false;
      setCapturing(null);
    }
  }

  if (!variants.length) return null;
  return <div className="terminal-deck" hidden={!terminal}>
    <div className="terminal-tabs">
      <div className="terminal-tab-list" aria-label={t("打开的终端")}>
        {variants.map(item => <button type="button" key={item.id} aria-current={item.id === primaryId ? 'true' : undefined}
          className={item.id === primaryId ? 'selected' : ''} onClick={() => choose(item)}>
          <TerminalIcon size={15} /><span>{labelFor(item)}</span>{item.running && <i className="status-dot green" />}
        </button>)}
      </div>
      <button type="button" className={other ? 'icon-button selected' : 'icon-button'} title={other ? t("关闭分屏") : t("分屏查看")}
        aria-label={other ? t("关闭分屏") : t("分屏查看")} disabled={!other && variants.length < 2} onClick={setSplit}><Columns2 size={16} /></button>
    </div>
    <div className={other ? 'terminal-panes split' : 'terminal-panes'}>
      {variants.map(item =>
        <TerminalPane key={`${item.id}:${item.startedAt}`} item={item} active={item.id === primaryId} label={labelFor(item)} select={() => choose(item)}
          fillTerminal={item.id === primaryId ? fillTerminal : null}
          position={item.id === firstId ? 1 : item.id === secondId ? 2 : 0}
          session={sessionFor(item.id)} sessionAction={sessionAction} stop={stop} draft={draftFor(item.id)}
          onDraftApplied={onDraftApplied} capture={capture} capturing={capturing} notice={notice} theme={theme} />)}
    </div>
    <div className="terminal-foot">
      <span className="truncate" title={shortcuts}>{shortcuts}</span>
      <span>{t(mac ? "⌘K 启动新会话" : "Ctrl+K 启动新会话")}</span></div>
  </div>;
}
