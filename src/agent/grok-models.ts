/**
 * Live Grok model inventory, read from `grok models`.
 *
 * The registry carried two ids by hand. The CLI lists what the signed-in account
 * actually serves, which includes opencodex-routed `ocx-*` entries that no static
 * list could have predicted.
 */
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { detectCli } from '../core/cli-detection.js';
import { detectCliBinary } from '../core/cli-detect.js';
import { resolveWindowsLaunchSpec, launchArgv } from '../core/windows-launch-spec.js';
import { mergeEnvWindowsSafe } from './spawn-env.js';

const execFileAsync = promisify(execFile);
const GROK_ACP_INITIALIZE_TIMEOUT_MS = 8_000;
const GROK_ACP_MAX_LINE_BYTES = 4 * 1024 * 1024;
const GROK_EFFORT_RANK = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
const GROK_EFFORT_TOKEN_RE = /^[a-z0-9][a-z0-9._-]{0,31}$/i;

export interface GrokModelInventory {
    models: string[];
    /** The id the CLI marks as its default, when it names one. */
    defaultModel?: string;
    /** Advertised reasoning effort tokens per model id, in canonical rank order when known. */
    effortsByModel?: Record<string, string[]>;
    /** Default or current reasoning effort per model id. */
    defaultEffortByModel?: Record<string, string>;
    /** Advertised context window token count per model id (`_meta.totalContextTokens`). */
    contextWindowByModel?: Record<string, number>;
    source: string;
}

export interface GrokAcpProbeOptions {
    timeoutMs?: number;
    env?: NodeJS.ProcessEnv;
    spawnImpl?: typeof spawn;
    platform?: NodeJS.Platform;
}

function asRecord(value: unknown): Record<string, unknown> | null {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
        ? value as Record<string, unknown>
        : null;
}

function nonEmptyString(value: unknown): string | undefined {
    if (typeof value !== 'string') return undefined;
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
}

function isValidGrokEffortToken(value: string): boolean {
    return GROK_EFFORT_TOKEN_RE.test(value);
}

/**
 * Parse the `initialize` RPC result returned by `grok agent stdio`.
 * Reads `_meta.modelState` (`currentModelId` and `availableModels[]`) to extract
 * model ids, default model, per-model reasoning efforts, default efforts, and
 * context window sizes (`_meta.totalContextTokens`).
 */
export function parseGrokAcpInitializeModels(initResult: unknown): GrokModelInventory | null {
    const root = asRecord(initResult);
    const rootMeta = asRecord(root?.['_meta']);
    const state = asRecord(rootMeta?.['modelState']);
    if (!state) return null;
    const currentModelId = nonEmptyString(state['currentModelId']);
    const rawModels = state['availableModels'];
    if (!Array.isArray(rawModels)) return null;

    const models: string[] = [];
    const seen = new Set<string>();
    const effortsByModel: Record<string, string[]> = {};
    const defaultEffortByModel: Record<string, string> = {};
    const contextWindowByModel: Record<string, number> = {};
    let defaultModel = '';

    for (const rawModel of rawModels) {
        const entry = asRecord(rawModel);
        if (!entry) continue;
        const modelId = nonEmptyString(entry['modelId']);
        if (!modelId || seen.has(modelId)) continue;
        seen.add(modelId);
        models.push(modelId);
        if (currentModelId && modelId === currentModelId && !defaultModel) {
            defaultModel = modelId;
        }
        const meta = asRecord(entry['_meta']);
        if (!meta) continue;
        const totalContext = meta['totalContextTokens'];
        if (typeof totalContext === 'number' && Number.isFinite(totalContext) && totalContext > 0) {
            contextWindowByModel[modelId] = totalContext;
        }
        if (meta['supportsReasoningEffort'] === false) continue;
        const rawEfforts = meta['reasoningEfforts'];
        if (!Array.isArray(rawEfforts)) continue;

        const seenEfforts = new Set<string>();
        const parsedEfforts: Array<{ id: string; advertisedDefault: boolean }> = [];
        for (const rawChoice of rawEfforts) {
            const choice = asRecord(rawChoice);
            if (!choice) continue;
            const val = nonEmptyString(choice['value']);
            const id = nonEmptyString(choice['id']);
            const token = (val && isValidGrokEffortToken(val) ? val : undefined)
                ?? (id && isValidGrokEffortToken(id) ? id : undefined);
            if (!token || seenEfforts.has(token)) continue;
            seenEfforts.add(token);
            parsedEfforts.push({
                id: token,
                advertisedDefault: choice['default'] === true || choice['isDefault'] === true,
            });
        }
        if (parsedEfforts.length === 0) continue;

        const currentEffort = nonEmptyString(meta['reasoningEffort']);
        const validCurrent = currentEffort && seenEfforts.has(currentEffort) ? currentEffort : undefined;
        const defaults = parsedEfforts.filter((e) => e.advertisedDefault).map((e) => e.id);
        const advertisedDefault = (validCurrent && defaults.includes(validCurrent) ? validCurrent : undefined)
            ?? defaults[0];
        const rankOf = (token: string) => GROK_EFFORT_RANK.indexOf(token as (typeof GROK_EFFORT_RANK)[number]);
        if (parsedEfforts.every((e) => rankOf(e.id) >= 0)) {
            parsedEfforts.sort((a, b) => rankOf(a.id) - rankOf(b.id));
        }
        effortsByModel[modelId] = parsedEfforts.map((e) => e.id);
        const resolvedDefault = validCurrent ?? advertisedDefault;
        if (resolvedDefault) {
            defaultEffortByModel[modelId] = resolvedDefault;
        }
    }

    if (models.length === 0) return null;

    return {
        models,
        ...(defaultModel ? { defaultModel } : {}),
        effortsByModel,
        defaultEffortByModel,
        contextWindowByModel,
        source: 'grok acp initialize',
    };
}

/**
 * Bounded ACP `initialize`-only probe against `grok agent stdio`.
 * Never sends `authenticate` or `session/new`, and kills the child immediately
 * once the `initialize` response arrives (or on timeout/error).
 */
export async function probeGrokAcpInitialize(
    binary: string,
    options: GrokAcpProbeOptions = {},
): Promise<Record<string, unknown> | null> {
    if (!binary || !binary.trim()) return null;
    const timeoutMs = options.timeoutMs ?? GROK_ACP_INITIALIZE_TIMEOUT_MS;
    const platform = options.platform ?? process.platform;
    const args = ['agent', 'stdio'];
    const baseEnv: NodeJS.ProcessEnv = {
        ...(options.env ?? process.env),
        NO_COLOR: '1',
        GROK_DISABLE_AUTOUPDATER: '1',
    };
    const launch = platform === 'win32'
        ? resolveWindowsLaunchSpec(binary, args, { which: (name) => detectCliBinary(name).path || null })
        : null;
    if (platform === 'win32' && !launch) return null;

    let child: ReturnType<typeof spawn>;
    try {
        child = (options.spawnImpl ?? spawn)(
            launch?.command ?? binary,
            launch ? launchArgv(launch) : args,
            {
                env: launch ? mergeEnvWindowsSafe(baseEnv, launch.envDelta) : baseEnv,
                stdio: ['pipe', 'pipe', 'ignore'],
                shell: false,
                windowsHide: true,
            },
        );
    } catch {
        return null;
    }

    return await new Promise<Record<string, unknown> | null>((resolve) => {
        let settled = false;
        let buffer = '';
        let killTimer: ReturnType<typeof setTimeout> | undefined;

        const cleanupChild = () => {
            if (child.exitCode === null && child.signalCode === null) {
                try { child.kill('SIGTERM'); } catch { /* ignore */ }
                killTimer = setTimeout(() => {
                    if (child.exitCode === null && child.signalCode === null) {
                        try { child.kill('SIGKILL'); } catch { /* ignore */ }
                    }
                }, 500);
                killTimer.unref?.();
            }
            child.stdin?.destroy();
            child.stdout?.destroy();
        };

        const finish = (result: Record<string, unknown> | null) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            cleanupChild();
            resolve(result);
        };

        const timer = setTimeout(() => finish(null), timeoutMs);
        timer.unref?.();

        child.once('error', () => finish(null));
        child.once('exit', () => {
            if (killTimer) clearTimeout(killTimer);
            finish(null);
        });
        child.once('close', () => {
            if (killTimer) clearTimeout(killTimer);
            finish(null);
        });
        child.stdin?.on('error', () => { /* BrokenPipe on early exit is handled via exit/close. */ });
        child.stdout?.on('error', () => finish(null));

        child.stdout?.on('data', (chunk: Buffer | string) => {
            if (settled) return;
            buffer += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
            if (Buffer.byteLength(buffer) > GROK_ACP_MAX_LINE_BYTES) {
                finish(null);
                return;
            }
            let newline: number;
            while ((newline = buffer.indexOf('\n')) !== -1) {
                const line = buffer.slice(0, newline).trim();
                buffer = buffer.slice(newline + 1);
                if (!line) continue;
                let frame: unknown;
                try {
                    frame = JSON.parse(line) as unknown;
                } catch {
                    continue;
                }
                const message = asRecord(frame);
                if (!message || message['id'] !== 1 || 'method' in message) continue;
                if ('error' in message && message['error'] !== undefined) {
                    finish(null);
                    return;
                }
                const result = asRecord(message['result']);
                if (!result) {
                    finish(null);
                    return;
                }
                const version = result['protocolVersion'];
                if (typeof version === 'number' && (!Number.isSafeInteger(version) || version < 1)) {
                    finish(null);
                    return;
                }
                finish(result);
                return;
            }
        });

        const request = JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'initialize',
            params: {
                protocolVersion: 1,
                clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
                clientInfo: { name: 'cli-jaw', version: '1' },
                _meta: { clientType: 'extension' },
            },
        });
        try {
            child.stdin?.write(`${request}\n`);
        } catch {
            finish(null);
        }
    });
}

/**
 * Parse `grok models` output.
 *
 * The listing is human-formatted: a `Default model: <id>` line, then bullets where
 * the default is starred and the rest are dashed.
 *
 *   Default model: grok-4.6
 *   Available models:
 *     * grok-4.6 (default)
 *     - grok-4.5
 *
 * The bullet is the authority for membership; the header line only names which of
 * them is default, and a listing without it still parses.
 */
export function parseGrokModelList(stdout: string): GrokModelInventory | null {
    const models: string[] = [];
    const seen = new Set<string>();
    let starred = '';
    let declaredDefault = '';

    for (const rawLine of stdout.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;

        const header = /^Default model:\s*(\S+)/i.exec(line);
        if (header) {
            declaredDefault = header[1]!;
            continue;
        }

        const bullet = /^([*-])\s+([A-Za-z0-9][A-Za-z0-9._\/-]*)/.exec(line);
        if (!bullet) continue;
        const id = bullet[2]!;
        if (seen.has(id)) continue;
        seen.add(id);
        models.push(id);
        if (bullet[1] === '*' && !starred) starred = id;
    }

    if (models.length === 0) return null;

    // Prefer the starred row: it is inside the list, so it cannot name a model the
    // account does not serve. The header is the fallback, and only when it does.
    const defaultModel = starred
        || (declaredDefault && seen.has(declaredDefault) ? declaredDefault : '');

    return {
        models,
        ...(defaultModel ? { defaultModel } : {}),
        source: 'grok models',
    };
}

export const parseGrokModelOutput = parseGrokModelList;

/** Run the CLI (ACP `initialize` probe first, falling back to `grok models`). Any failure answers null. */
export async function fetchGrokModelInventory(binary?: string): Promise<GrokModelInventory | null> {
    const resolvedBinary = binary || detectCli('grok').path;
    if (!resolvedBinary) return null;
    try {
        const initResult = await probeGrokAcpInitialize(resolvedBinary);
        const acpInventory = initResult ? parseGrokAcpInitializeModels(initResult) : null;
        if (acpInventory) return acpInventory;
    } catch {
        // Fall back to `grok models` text listing.
    }
    try {
        const { stdout } = await execFileAsync(resolvedBinary, ['models'], {
            encoding: 'utf8',
            timeout: 15000,
            env: { ...process.env, NO_COLOR: '1', GROK_DISABLE_AUTOUPDATER: '1' },
        });
        return parseGrokModelList(stdout);
    } catch {
        return null;
    }
}
