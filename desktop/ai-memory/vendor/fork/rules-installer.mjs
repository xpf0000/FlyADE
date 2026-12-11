import { constants } from 'node:fs';
import { access, lstat, mkdir, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { openRegularFile } from './RegularFile.mjs';
import { AtomicFile } from './AtomicFile.mjs';
import { museConfigHome, piAgentHome } from '../../../agents.mjs';
const CLIENTS = [
    'claudeCode',
    'codex',
    'antigravity',
    'copilotCli',
    'openCode',
    'kimi',
    'zcode',
    'muse',
    'pi',
    'kiro'
];

function blockIn(existing, start, end) {
    const from = existing.indexOf(start);
    const close = existing.indexOf(end);
    if (from < 0 && close < 0) return null;
    if (from < 0 || close < from || existing.lastIndexOf(start) !== from || existing.lastIndexOf(end) !== close) {
        throw new Error('rules_invalid');
    }
    return { from, to: close + end.length, content: existing.slice(from + start.length, close).trim() };
}

const normalize = rules => rules.trim().replaceAll('\r\n', '\n');
const fingerprint = stat => `${stat.dev}/${stat.ino}/${stat.size}/${stat.mtimeNs}/${stat.ctimeNs}`;

export class MemoryRulesInstaller {
    home;
    env;
    flights = new Map();
    constructor(home = homedir(), env = process.env, kind = 'ai-memory'){
        this.home = home;
        this.env = env;
        this.kind = kind;
        this.startMarker = '<!-- flyade-' + kind + ':start -->';
        this.endMarker = '<!-- flyade-' + kind + ':end -->';
    }
    async destination(client, projectPath) {
        let directory;
        let filename = client === 'claudeCode' ? 'CLAUDE.md' : client === 'antigravity' ? 'GEMINI.md' : client === 'copilotCli' ? 'copilot-instructions.md' : 'AGENTS.md';
        if (client === 'kiro' && projectPath === undefined) filename = this.kind === 'ai-memory' ? 'flyade-memory.md' : 'flyade-' + this.kind + '.md';
        if (projectPath !== undefined) {
            if (typeof projectPath !== 'string' || !isAbsolute(projectPath) || projectPath.includes('\0') || !(await stat(projectPath)).isDirectory()) throw new Error('rules_invalid_project');
            directory = await realpath(projectPath);
            if (client === 'copilotCli') directory = join(directory, '.github');
        } else {
            const base = (name, fallback)=>this.env[name] || fallback;
            directory = ({
                claudeCode: base('CLAUDE_CONFIG_DIR', join(this.home, '.claude')),
                codex: base('CODEX_HOME', join(this.home, '.codex')),
                antigravity: base('GEMINI_HOME', join(this.home, '.gemini')),
                copilotCli: base('COPILOT_HOME', base('COPILOT_CONFIG_DIR', join(this.home, '.copilot'))),
                openCode: base('OPENCODE_CONFIG_DIR', join(base('XDG_CONFIG_HOME', join(this.home, '.config')), 'opencode')),
                kimi: base('KIMI_CODE_HOME', join(this.home, '.kimi-code')),
                zcode: join(this.env.HOME?.trim() || this.env.USERPROFILE?.trim() || this.home, '.zcode'),
                muse: museConfigHome(this.env, this.home),
                pi: piAgentHome(this.env, this.home),
                kiro: join(this.home, '.kiro', 'steering')
            })[client];
        }
        if (!isAbsolute(directory)) throw new Error('rules_invalid');
        const overrides = client === 'codex' ? ['AGENTS.override.md']
            : client === 'pi' ? ['AGENTS.override.md', 'AGENTS.md', 'AGENTS.MD', 'CLAUDE.md', 'CLAUDE.MD'] : [];
        for (const override of overrides) {
            try {
                await access(join(directory, override));
                filename = override;
                break;
            } catch (error) {
                if (error?.code !== 'ENOENT') throw error;
            }
        }
        return join(directory, filename);
    }

    async matches(client, rules) {
        try {
            const path = await this.destination(client);
            const file = await openRegularFile(path, constants.O_RDONLY, 0, () => { throw new Error('rules_unavailable'); });
            try {
                if ((await file.stat()).size > 1024 * 1024) return false;
                const existing = await file.readFile('utf8');
                const block = blockIn(existing, this.startMarker, this.endMarker);
                return !!block && normalize(block.content) === normalize(rules);
            } finally {
                await file.close();
            }
        } catch {
            return false;
        }
    }

    async install(client, rules, projectPath) {
        if (!CLIENTS.includes(client) || typeof rules !== 'string' || !rules.trim() || Buffer.byteLength(rules) > 16 * 1024 ||
            [this.startMarker, this.endMarker].some(marker => rules.includes(marker))) throw new Error('rules_invalid');
        const path = await this.destination(client, projectPath);
        const prior = this.flights.get(path);
        if (prior) {
            await prior;
            return this.install(client, rules, projectPath);
        }
        const flight = this.writeRules(path, rules, client === 'codex' ? 32 * 1024 : 1024 * 1024);
        this.flights.set(path, flight);
        try {
            return await flight;
        } finally{
            this.flights.delete(path);
        }
    }
    async writeRules(path, rules, maxBytes) {
        await mkdir(dirname(path), {
            recursive: true
        });
        const file = await openRegularFile(path, constants.O_RDWR | constants.O_CREAT, 0o600, ()=>{
            throw new Error('rules_unavailable');
        });
        let metadata;
        let content;
        try {
            metadata = await file.stat({ bigint: true });
            if (!metadata.isFile() || metadata.size > BigInt(maxBytes)) throw new Error('rules_unavailable');
            const buffer = await file.readFile();
            if (buffer.length > maxBytes) throw new Error('rules_unavailable');
            const existing = new TextDecoder('utf-8', {
                fatal: true, ignoreBOM: true,
            }).decode(buffer);
            const owned = blockIn(existing, this.startMarker, this.endMarker);
            if (owned && normalize(owned.content) === normalize(rules)) return { path, unchanged: true };
            const newline = existing.includes('\r\n') ? '\r\n' : '\n';
            const block = `${this.startMarker}\n${normalize(rules)}\n${this.endMarker}`.replaceAll('\n', newline);
            content = owned ? existing.slice(0, owned.from) + block + existing.slice(owned.to)
                : existing + (existing ? (existing.endsWith('\n') ? newline : newline + newline) : '') + block + newline;
            if (Buffer.byteLength(content) > maxBytes) throw new Error('rules_too_large');
        } finally{
            await file.close();
        }
        if (fingerprint(await lstat(path, { bigint: true })) !== fingerprint(metadata)) throw new Error('rules_unavailable');
        await new AtomicFile().replace(path, content, Number(metadata.mode) & 0o777);
        return { path };
    }
}
