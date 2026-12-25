import { isRetiredCliSelection, retiredRuntimeLabel } from '../../../../../../../src/types/cli-engine';
export { isRetiredCliSelection, retiredRuntimeLabel };
import type { RuntimeTransport } from '../../../../../../../src/shared/runtime-contract';

export type CliMeta = {
    label: string;
    models: ReadonlyArray<string>;
    efforts: ReadonlyArray<string>;
    defaultProvider?: string;
    providers?: ReadonlyArray<string>;
    modelsByProvider?: Record<string, ReadonlyArray<string>>;
    effortsByProvider?: Record<string, ReadonlyArray<string>>;
    /**
     * Per-model reasoning-effort sets from a live opencodex catalog. An entry
     * that exists but is EMPTY means the model takes no effort at all, so it
     * must not fall back to `efforts`.
     */
    effortsByModel?: Record<string, ReadonlyArray<string>>;
    defaultEffortByModel?: Record<string, string>;
    /**
     * Provider-scoped per-model efforts, used by runtimes whose model list is
     * split by provider (`ai-e`). A flat map would collide on ids shared across
     * providers — `gpt-5.6-sol` exists under both codex and kiro with different
     * allowed efforts.
     */
    effortsByModelByProvider?: Record<string, Record<string, ReadonlyArray<string>>>;
    defaultEffortByModelByProvider?: Record<string, Record<string, string>>;
    modelSource?: string;
    effortNote?: string;
    modelNote?: string;
};

export type PerCliEntry = {
    account?: string;
    host?: string;
    transport?: RuntimeTransport;
    provider?: string;
    model?: string;
    effort?: string;
    fastMode?: boolean;
    [key: string]: unknown;
};

export type ActiveOverride = {
    provider?: string;
    model?: string;
    effort?: string;
};

const CODEX_MODELS: ReadonlyArray<string> = [
    'gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6-luna', 'gpt-6-sol',
    'gpt-5.6-sol', 'gpt-5.6-terra', 'gpt-5.6-luna',
    'gpt-5.5', 'gpt-5.4', 'gpt-5.4-mini', 'gpt-5.3-codex-spark',
];

export const PRIMARY_CLIS: ReadonlyArray<string> = ['pi', 'claude', 'agy', 'codex', 'cursor', 'kiro-code', 'gemini'];

export const CLI_META: Record<string, CliMeta> = {
    aside: { label: 'Aside (experimental)', models: [], efforts: [] },
    agy: {
        label: 'Antigravity',
        models: [
            'Gemini Neon (XHigh)',
            'Gemini Neon (High)',
            'Gemini Neon (Medium)',
            'Gemini Neon (Low)',
            'Gemini Hydrogen (XHigh)',
            'Gemini Hydrogen (High)',
            'Gemini Hydrogen (Medium)',
            'Gemini Hydrogen (Low)',
            'Gemini Carbon (High)',
            'Gemini Carbon (Medium)',
            'Gemini Carbon (Low)',
            'Gemini Helium (XHigh)',
            'Gemini Helium (High)',
            'Gemini Helium (Medium)',
            'Gemini Helium (Low)',
            'Orchestrator (Neon)',
            'Orchestrator (Carbon)',
            'Claude Opus 5.6',
            'Claude Sonnet 5.6',
            'Claude Fable 5.2',
            'Claude Opus 5.5',
        ],
        efforts: ['none', 'low', 'medium', 'high', 'xhigh', 'max'],
        modelNote: 'AGY model override is version-dependent. cli-jaw probes the installed binary and emits --model and --effort only when supported. Leave empty to use native AGY selection.',
        effortNote: 'Tier-bearing AGY labels apply directly; base slugs forward --effort when supported.',
    },
    pi: {
        label: 'Pi',
        defaultProvider: 'progrok',
        providers: ['progrok'],
        models: ['grok-composer-2.5-fast', 'grok-4.7', 'grok-4.6', 'grok-4.5', 'grok-4.3'],
        efforts: ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
        effortNote: 'Pi runs through --mode rpc. grok-composer-2.5-fast is the verified default; bare grok-composer-2.5 currently has no team access.',
    },
    claude: {
        label: 'Claude',
        models: [
            'opus',
            'sonnet',
            'sonnet[1m]',
            'haiku',
            'claude-opus-5-6',
            'claude-sonnet-5-6',
            'claude-fable-5-2',
            'claude-haiku-5-5',
            'claude-fable-5-1',
            'claude-fable-5',
            'claude-fable-5[1m]',
            'claude-sonnet-5',
            'claude-sonnet-5[1m]',
            'claude-sonnet-5-5',
            'claude-opus-5-5',
            'claude-opus-5-5[1m]',
            'claude-opus-5',
            'claude-opus-5[1m]',
            'claude-opus-4-8',
            'claude-opus-4-8[1m]',
            'claude-opus-4-7',
            'claude-opus-4-7[1m]',
            'claude-opus-4-6',
            'claude-opus-4-6[1m]',
            'claude-sonnet-4-6',
            'claude-sonnet-4-6[1m]',
            'claude-haiku-4-5',
        ],
        efforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultracode'],
    },
    codex: {
        label: 'Codex',
        models: CODEX_MODELS,
        efforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent'],
    },
    'codex-app': {
        label: 'Codex App',
        models: CODEX_MODELS,
        efforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent'],
    },
    cursor: {
        label: 'Cursor',
        models: [
            'auto', 'composer-2.5',
            'gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6.1-terra', 'gpt-6-luna',
            'gpt-5.5', 'gpt-5.6-sol', 'gpt-5.6-terra', 'gpt-5.6-luna', 'gpt-5.4', 'gpt-5.4-mini', 'gpt-5.4-nano',
            'gpt-5.3-codex', 'gpt-5.2', 'gpt-5.2-codex',
            'gpt-5.1-codex-max', 'gpt-5.1-codex-mini', 'gpt-5.1',
            'claude-opus-5-6', 'claude-sonnet-5-6', 'claude-fable-5-2', 'claude-haiku-5-5',
            'claude-sonnet-5', 'claude-fable-5', 'claude-fable-5-thinking',
            'claude-opus-5-5',
            'claude-opus-5',
            'claude-opus-4-8', 'claude-opus-4-8-thinking',
            'claude-opus-4-7', 'claude-opus-4-7-thinking',
            'claude-4.6-opus', 'claude-4.6-sonnet',
            'claude-4.5-opus-high', 'claude-4.5-sonnet', 'claude-4-sonnet',
            'gemini-4-neon', 'gemini-4-hydrogen', 'gemini-4-argon',
            'gemini-3.1-pro', 'gemini-3-flash', 'gemini-3-pro', 'gemini-3.5-flash',
            'grok-4.6', 'grok-4.7', 'grok-4.5', 'gpt-5-mini', 'glm-5.2', 'glm-5.3', 'gpt-5.5-extra', 'kimi-k2.7-code', 'kimi-k3',
            'gemini-3.6-flash', 'gemini-3.7-flash',
        ],
        efforts: ['none', 'none-fast', 'minimal', 'minimal-fast', 'low', 'low-fast', 'medium', 'medium-fast', 'high', 'high-fast', 'xhigh', 'xhigh-fast', 'max', 'max-fast'],
        effortNote: 'Cursor effort resolves to model IDs; no separate --effort flag',
    },
    'kiro-code': {
        label: 'Kiro',
        models: [
            'auto',
            'gpt-6.3-astra',
            'gpt-6.2-sol',
            'gpt-6.2-astra',
            'gpt-6.1-sol',
            'gpt-6.1-terra',
            'gpt-6-sol',
            'gpt-6-luna',
            'gpt-5.6-sol',
            'gpt-5.6-terra',
            'gpt-5.6-luna',
            'claude-opus-5.5',
            'claude-sonnet-5.5',
            'claude-haiku-5.5',
            'claude-fable-5',
            'claude-sonnet-5',
            'claude-opus-5',
            'claude-opus-4.8',
            'claude-opus-4.7',
            'claude-opus-4.6',
            'claude-sonnet-4.6',
            'claude-opus-4.5',
            'claude-sonnet-4.5',
            'claude-sonnet-4',
            'claude-haiku-4.5',
            'deepseek-3.2',
            'minimax-m2.5',
            'minimax-m2.1',
            'glm-5',
            'qwen3-coder-next',
        ],
        efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
        effortNote: 'Kiro CLI forwards --effort; cli-jaw maps xhigh to Kiro max on the wire',
    },
    gemini: {
        label: 'Gemini',
        models: ['gemini-3-pro-preview', 'gemini-2.5-pro', 'gemini-3-flash-preview'],
        efforts: [],
    },
    grok: {
        label: 'Grok',
        models: ['grok-build', 'grok-composer-2.5-fast', 'grok-4.7'],
        efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
        effortNote: 'Grok CLI forwards --reasoning-effort; ACP initialize advertises per-model efforts',
    },
    opencode: {
        label: 'OpenCode',
        models: [
            'opencode-go/kimi-k3.1-pro',
            'opencode-go/kimi-k3.1-pro-fast',
            'opencode-go/kimi-k3.2-flash',
            'opencode-go/kimi-k3',
            'opencode-go/glm-5.4',
            'opencode-go/glm-5.3',
            'opencode-go/glm-5.3-fast',
            'opencode-go/glm-5.3-flash',
            'opencode-go/gpt-6-luna',
            'opencode-go/gpt-5.6-luna',
            'opencode-go/claude-haiku-5-5',
            'opencode-go/gemini-4-argon',
            'opencode-go/grok-4.7',
            'opencode-go/deepseek-v4.1-flash',
            'opencode-go/deepseek-v4.1-flash-fast',
            'opencode-go/deepseek-v4-pro',
            'opencode-go/minimax-m4',
            'opencode-go/minimax-m3.1-flash',
            'opencode-go/minimax-m3',
            'opencode-go/qwen4-max',
            'opencode-go/qwen3.8-max',
            'opencode-go/qwen3.8-flash',
            'opencode-go/qwen3.7-plus',
            'opencode-go/mimo-v2.6-pro',
            'opencode-go/mimo-v2.6-flash',
            'opencode-go/muse-ember-1.1',
            'opencode-go/hy4',
            'opencode-go/hy4-flash',
            'opencode-go/longcat-2.5',
            'opencode-go/step-5',
            'opencode-go/beam-contributor',
            'opencode-go/iceman-contributor-free',
            'opencode-go/subq-savant-1.5',
            'opencode-go/subq-savant-1.4',
        ],
        efforts: ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'thinking'],
    },
    copilot: {
        label: 'Copilot',
        models: [
            'auto',
            'gpt-6.3-astra',
            'gpt-6.2-sol',
            'gpt-6.2-astra',
            'gpt-6.1-sol',
            'gpt-6.1-terra',
            'gpt-6-sol',
            'gpt-6-luna',
            'gpt-5.6-sol',
            'gpt-5.6-terra',
            'gpt-5.6-luna',
            'gpt-5.5',
            'claude-fable-5',
            'claude-opus-4.8',
            'claude-opus-4.7',
            'claude-sonnet-4.6',
            'claude-haiku-4.5',
            'gpt-5.4',
            'gpt-5.4-mini',
            'gpt-5.3-codex',
            'gpt-5.2-codex',
            'gpt-5.1-codex',
            'gpt-4.1',
            'gpt-5-mini',
            'mai-code-2-flash',
        ],
        efforts: ['low', 'medium', 'high', 'xhigh'],
    },
};

function stringArray(value: unknown): string[] {
    return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : [];
}

function stringArrayRecord(value: unknown): Record<string, string[]> | undefined {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
    const out: Record<string, string[]> = {};
    for (const [key, raw] of Object.entries(value as Record<string, unknown>)) out[key] = stringArray(raw);
    return out;
}

function stringRecord(value: unknown): Record<string, string> | undefined {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
    const out: Record<string, string> = {};
    for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
        if (typeof raw === 'string') out[key] = raw;
    }
    return out;
}

function nestedStringArrayRecord(value: unknown): Record<string, Record<string, string[]>> | undefined {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
    const out: Record<string, Record<string, string[]>> = {};
    for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
        const inner = stringArrayRecord(raw);
        if (inner) out[key] = inner;
    }
    return out;
}

function nestedStringRecord(value: unknown): Record<string, Record<string, string>> | undefined {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
    const out: Record<string, Record<string, string>> = {};
    for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
        const inner = stringRecord(raw);
        if (inner) out[key] = inner;
    }
    return out;
}

export function normalizeCliMetaRegistry(raw: unknown): Record<string, CliMeta> {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const out: Record<string, CliMeta> = {};
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
        if (isRetiredCliSelection(key)) continue;
        if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
        const record = value as Record<string, unknown>;
        const modelsByProvider = stringArrayRecord(record['modelsByProvider']);
        const effortsByProvider = stringArrayRecord(record['effortsByProvider']);
        const effortsByModel = stringArrayRecord(record['effortsByModel']);
        const defaultEffortByModel = stringRecord(record['defaultEffortByModel']);
        const effortsByModelByProvider = nestedStringArrayRecord(record['effortsByModelByProvider']);
        const defaultEffortByModelByProvider = nestedStringRecord(record['defaultEffortByModelByProvider']);
        out[key] = {
            label: typeof record['label'] === 'string' ? record['label'] : key,
            models: stringArray(record['models']),
            efforts: stringArray(record['efforts']),
            ...(typeof record['defaultProvider'] === 'string' ? { defaultProvider: record['defaultProvider'] } : {}),
            ...(record['providers'] ? { providers: stringArray(record['providers']) } : {}),
            ...(modelsByProvider ? { modelsByProvider } : {}),
            ...(effortsByProvider ? { effortsByProvider } : {}),
            ...(effortsByModel ? { effortsByModel } : {}),
            ...(defaultEffortByModel ? { defaultEffortByModel } : {}),
            ...(effortsByModelByProvider ? { effortsByModelByProvider } : {}),
            ...(defaultEffortByModelByProvider ? { defaultEffortByModelByProvider } : {}),
            ...(typeof record['modelSource'] === 'string' ? { modelSource: record['modelSource'] } : {}),
            ...(typeof record['effortNote'] === 'string' ? { effortNote: record['effortNote'] } : {}),
            ...(typeof record['modelNote'] === 'string' ? { modelNote: record['modelNote'] } : {}),
        };
    }
    return out;
}

/**
 * Effort choices for one model.
 *
 * A live opencodex catalog advertises a different effort set per model, and the
 * chosen value reaches the wire as `-c model_reasoning_effort=`, so the
 * per-model set wins. An entry that exists but is EMPTY means the model takes
 * no effort and must not fall back to the provider/registry lists.
 */
export function effortChoicesForModel(
    meta: CliMeta,
    model: string,
    providerEfforts?: ReadonlyArray<string>,
    provider?: string,
): ReadonlyArray<string> {
    const key = (model || '').trim();
    // Provider-scoped map wins for provider-split runtimes. When the map exists
    // but the model is absent (e.g. a Claude model under ai-e/claude), fall back
    // to the provider list rather than inventing an empty "no effort" set.
    if (provider) {
        const scoped = meta.effortsByModelByProvider?.[provider]?.[key];
        if (scoped) return scoped;
    }
    const byModel = meta.effortsByModel?.[key];
    if (byModel) return byModel;
    return providerEfforts ?? meta.efforts;
}

/** Keep a saved effort only when the model still advertises it. */
export function coerceEffortForModel(
    meta: CliMeta,
    model: string,
    effort: string,
    providerEfforts?: ReadonlyArray<string>,
    provider?: string,
): string {
    const choices = effortChoicesForModel(meta, model, providerEfforts, provider);
    if (effort && choices.includes(effort)) return effort;
    const key = (model || '').trim();
    const fallback = (provider ? meta.defaultEffortByModelByProvider?.[provider]?.[key] : undefined)
        ?? meta.defaultEffortByModel?.[key]
        ?? '';
    return choices.includes(fallback) ? fallback : '';
}

export function metaFor(cli: string, registry?: Record<string, CliMeta> | null): CliMeta {
    if (isRetiredCliSelection(cli)) return { label: retiredRuntimeLabel(cli), models: [], efforts: [] };
    return registry?.[cli] || CLI_META[cli] || { label: cli, models: [], efforts: [] };
}

export function selectableRuntimeOptions(cliOptions: ReadonlyArray<string>): string[] {
    return cliOptions.filter(value => !isRetiredCliSelection(value));
}

export function auxiliaryRuntimeOptions(cliOptions: ReadonlyArray<string>): string[] {
    return selectableRuntimeOptions(cliOptions).filter(cli => cli !== 'aside');
}

export function orderRuntimeCliOptions(input: ReadonlyArray<string>): string[] {
    const cliOptions = selectableRuntimeOptions(input);
    const primary = PRIMARY_CLIS.filter((value) => cliOptions.includes(value));
    const secondary = cliOptions.filter((value) => !PRIMARY_CLIS.includes(value));
    return [...primary, ...secondary];
}

export function runtimeModelFor(
    cli: string,
    perCli: Record<string, PerCliEntry> = {},
    activeOverrides: Record<string, ActiveOverride> = {},
): string {
    return activeOverrides[cli]?.model || perCli[cli]?.model || '';
}

export function runtimeEffortFor(
    cli: string,
    perCli: Record<string, PerCliEntry> = {},
    activeOverrides: Record<string, ActiveOverride> = {},
): string {
    return activeOverrides[cli]?.effort || perCli[cli]?.effort || '';
}

export function optionList(values: ReadonlyArray<string>, current = ''): Array<{ value: string; label: string }> {
    const unique = new Set<string>();
    if (current) unique.add(current);
    for (const value of values) unique.add(value);
    return Array.from(unique).map((value) => ({ value, label: value }));
}
