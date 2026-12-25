/**
 * Live OpenCode model inventory, read from `opencode models --verbose` (with
 * fallback to plain `opencode models`).
 *
 * The registry carried the opencode-go roster by hand, copied from opencodex
 * metadata. The CLI lists every model the user's configured providers serve,
 * including providers no static list could have predicted.
 */
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { detectCli } from '../core/cli-detection.js';

const execFileAsync = promisify(execFile);

/** The provider the static roster and the default model belong to. */
const PREFERRED_PROVIDER = 'opencode-go';
/** A sanity bound; a real listing across many providers stays well below it. */
const MAX_MODELS = 2000;
/** Catalogs older than 24h are refreshed via `--refresh` unless overridden. */
const MODELS_CACHE_STALE_MS = 24 * 60 * 60 * 1000;
const MODEL_ID_RE = /^[A-Za-z0-9][\w.@:+-]*\/\S+$/;
const VARIANT_ORDER = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'thinking'] as const;
const VARIANT_RANK = new Map<string, number>(VARIANT_ORDER.map((key, index) => [key, index]));

export interface OpencodeModelInventory {
    /** `provider/model` ids, the form `opencode run -m` takes. */
    models: string[];
    source: string;
    effortsByModel?: Record<string, string[]>;
    defaultEffortByModel?: Record<string, string>;
    contextWindowByModel?: Record<string, number>;
}

/**
 * Parse `opencode models` output.
 *
 * Each line is one `provider/model` id. Model ids may themselves contain slashes
 * (`openrouter/anthropic/claude-x`), so only the first segment is the provider.
 *
 *   opencode-go/kimi-k2.7-code
 *   google/gemini-3.6-flash
 *
 * Lines without a slash or with whitespace are logs, never models. The
 * opencode-go provider is listed first because the default lives there; the
 * rest keep the CLI's order.
 */
export function parseOpencodeModelList(stdout: string): OpencodeModelInventory | null {
    const preferred: string[] = [];
    const rest: string[] = [];
    const seen = new Set<string>();

    for (const rawLine of stdout.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!MODEL_ID_RE.test(line)) continue;
        if (seen.has(line)) continue;
        if (seen.size >= MAX_MODELS) break;
        seen.add(line);
        (line.startsWith(`${PREFERRED_PROVIDER}/`) ? preferred : rest).push(line);
    }

    const models = [...preferred, ...rest];
    if (models.length === 0) return null;
    return { models, source: 'opencode models' };
}

function orderOpencodeVariants(keys: readonly string[]): string[] {
    const unique: string[] = [];
    const seen = new Set<string>();
    for (const rawKey of keys) {
        const key = rawKey.trim();
        if (!key || seen.has(key)) continue;
        seen.add(key);
        unique.push(key);
    }
    return unique
        .map((key, index) => ({ key, index, rank: VARIANT_RANK.get(key) ?? Number.MAX_SAFE_INTEGER }))
        .sort((a, b) => (a.rank - b.rank) || (a.index - b.index))
        .map((entry) => entry.key);
}

function inferOpencodeDefaultEffort(provider: string, variants: readonly string[]): string | undefined {
    if (variants.length === 0) return undefined;
    if (variants.length === 1) return variants[0];
    const has = (name: string) => variants.includes(name);
    if (provider === 'anthropic' || provider.startsWith('google')) {
        return has('high') ? 'high' : undefined;
    }
    if (provider === 'openai' || provider === 'opencode' || provider === 'opencode-go') {
        if (has('medium')) return 'medium';
        return has('high') ? 'high' : undefined;
    }
    return undefined;
}

function updateJsonBraceDepth(line: string, state: { depth: number; inString: boolean; escaped: boolean }): void {
    for (let i = 0; i < line.length; i += 1) {
        const ch = line[i]!;
        if (state.inString) {
            if (state.escaped) {
                state.escaped = false;
            } else if (ch === '\\') {
                state.escaped = true;
            } else if (ch === '"') {
                state.inString = false;
            }
            continue;
        }
        if (ch === '"') {
            state.inString = true;
        } else if (ch === '{') {
            state.depth += 1;
        } else if (ch === '}') {
            state.depth -= 1;
        }
    }
}

interface ParsedVerboseEntry {
    slug: string;
    deprecated: boolean;
    efforts: string[];
    defaultEffort?: string;
    contextWindow?: number;
}

/**
 * Parse `opencode models --verbose` output.
 *
 * Each model is printed as a `<provider>/<model>` header line immediately
 * followed by a JSON object `{ id, providerID, name, status, limit, variants }`.
 */
export function parseOpencodeVerboseModelOutput(stdout: string): OpencodeModelInventory | null {
    const lines = stdout.split(/\r?\n/);
    const activeEntries: ParsedVerboseEntry[] = [];
    const deprecatedEntries: ParsedVerboseEntry[] = [];
    const seen = new Set<string>();

    let i = 0;
    while (i < lines.length && seen.size < MAX_MODELS) {
        const header = lines[i]!.trim();
        i += 1;
        if (!MODEL_ID_RE.test(header)) continue;

        let j = i;
        while (j < lines.length && !lines[j]!.trim()) j += 1;
        if (j >= lines.length || !lines[j]!.trim().startsWith('{')) continue;

        const state = { depth: 0, inString: false, escaped: false };
        const jsonLines: string[] = [];
        while (j < lines.length) {
            const current = lines[j]!;
            jsonLines.push(current);
            updateJsonBraceDepth(current, state);
            j += 1;
            if (state.depth <= 0 && !state.inString) break;
        }
        i = j;

        let parsed: unknown;
        try {
            parsed = JSON.parse(jsonLines.join('\n')) as unknown;
        } catch {
            continue;
        }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
        if (seen.has(header)) continue;
        seen.add(header);

        const record = parsed as Record<string, unknown>;
        const slashIdx = header.indexOf('/');
        const providerFromHeader = slashIdx > 0 ? header.slice(0, slashIdx) : '';
        const provider = typeof record['providerID'] === 'string' && record['providerID'].trim()
            ? record['providerID'].trim()
            : providerFromHeader;

        const variantsRaw = record['variants'];
        const efforts = variantsRaw && typeof variantsRaw === 'object' && !Array.isArray(variantsRaw)
            ? orderOpencodeVariants(Object.keys(variantsRaw as Record<string, unknown>))
            : [];
        const defaultEffort = inferOpencodeDefaultEffort(provider, efforts);

        const limitRaw = record['limit'];
        let contextWindow: number | undefined;
        if (limitRaw && typeof limitRaw === 'object' && !Array.isArray(limitRaw)) {
            const ctx = (limitRaw as Record<string, unknown>)['context'];
            if (typeof ctx === 'number' && Number.isFinite(ctx) && ctx > 0) {
                contextWindow = ctx;
            }
        }

        const entry: ParsedVerboseEntry = {
            slug: header,
            deprecated: record['status'] === 'deprecated',
            efforts,
            ...(defaultEffort ? { defaultEffort } : {}),
            ...(contextWindow !== undefined ? { contextWindow } : {}),
        };
        (entry.deprecated ? deprecatedEntries : activeEntries).push(entry);
    }

    const chosen = activeEntries.length > 0 ? activeEntries : deprecatedEntries;
    if (chosen.length === 0) return null;

    const preferred: ParsedVerboseEntry[] = [];
    const rest: ParsedVerboseEntry[] = [];
    for (const entry of chosen) {
        (entry.slug.startsWith(`${PREFERRED_PROVIDER}/`) ? preferred : rest).push(entry);
    }
    const ordered = [...preferred, ...rest];

    const models: string[] = [];
    const effortsByModel: Record<string, string[]> = {};
    const defaultEffortByModel: Record<string, string> = {};
    const contextWindowByModel: Record<string, number> = {};

    for (const entry of ordered) {
        models.push(entry.slug);
        if (entry.efforts.length > 0) effortsByModel[entry.slug] = entry.efforts;
        if (entry.defaultEffort) defaultEffortByModel[entry.slug] = entry.defaultEffort;
        if (entry.contextWindow !== undefined) contextWindowByModel[entry.slug] = entry.contextWindow;
    }

    return {
        models,
        effortsByModel,
        defaultEffortByModel,
        contextWindowByModel,
        source: 'opencode models --verbose',
    };
}

export function getOpencodeModelsCachePath(
    env: NodeJS.ProcessEnv = process.env,
    homeDir = os.homedir(),
): string | null {
    for (const key of ['OPENCODE_MODELS_PATH', 'OPENCODE_MODELS_URL', 'OPENCODE_DISABLE_MODELS_FETCH']) {
        if (env[key]?.trim()) return null;
    }
    const xdgCache = env['XDG_CACHE_HOME']?.trim();
    const cacheBase = xdgCache || (homeDir ? join(homeDir, '.cache') : '');
    if (!cacheBase) return null;
    return join(cacheBase, 'opencode', 'models.json');
}

export function needsOpencodeModelsRefresh(
    env: NodeJS.ProcessEnv = process.env,
    nowMs = Date.now(),
    homeDir = os.homedir(),
): boolean {
    const cachePath = getOpencodeModelsCachePath(env, homeDir);
    if (!cachePath) return false;
    try {
        const stat = fs.statSync(cachePath);
        return nowMs - stat.mtimeMs > MODELS_CACHE_STALE_MS;
    } catch {
        return true;
    }
}

/** Run the CLI and parse its listing. Any failure answers null. */
export async function fetchOpencodeModelInventory(binary?: string): Promise<OpencodeModelInventory | null> {
    const resolvedBinary = binary || detectCli('opencode').path;
    if (!resolvedBinary) return null;
    const execEnv = { ...process.env, NO_COLOR: '1' };
    const shouldRefresh = needsOpencodeModelsRefresh(process.env);

    if (shouldRefresh) {
        try {
            const { stdout } = await execFileAsync(resolvedBinary, ['models', '--verbose', '--refresh'], {
                encoding: 'utf8',
                timeout: 15000,
                maxBuffer: 16 * 1024 * 1024,
                env: execEnv,
            });
            const parsed = parseOpencodeVerboseModelOutput(stdout);
            if (parsed) return parsed;
        } catch {
            /* fall through to non-refresh verbose listing */
        }
    }

    try {
        const { stdout } = await execFileAsync(resolvedBinary, ['models', '--verbose'], {
            encoding: 'utf8',
            timeout: 20000,
            maxBuffer: 16 * 1024 * 1024,
            env: execEnv,
        });
        const parsed = parseOpencodeVerboseModelOutput(stdout);
        if (parsed) return parsed;
    } catch {
        /* fall through to plain listing */
    }

    try {
        const { stdout } = await execFileAsync(resolvedBinary, ['models'], {
            encoding: 'utf8',
            timeout: 20000,
            maxBuffer: 4 * 1024 * 1024,
            env: execEnv,
        });
        return parseOpencodeModelList(stdout);
    } catch {
        return null;
    }
}
