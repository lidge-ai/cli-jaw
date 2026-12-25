// ─── CLI Registry (single source of truth) ──────────

import { CLAUDE_EFFORT_CHOICES, getDefaultClaudeChoices, getDefaultClaudeModel } from './claude-models.js';
import { CURSOR_EFFORT_CHOICES, CURSOR_REGISTRY_MODELS } from '../agent/cursor-runtime.js';
import type { CliEngine } from '../types/cli-engine.js';
import type { RuntimeTransport } from '../shared/runtime-contract.js';
import { isSwitchableNativeCli } from '../agent/runtime/selection.js';

export const CODEX_MODEL_CHOICES = [
    'gpt-6.3-astra',
    'gpt-6.2-sol',
    'gpt-6.1-terra',
    'gpt-6-luna',
    'gpt-6-sol',
    'gpt-5.6-sol',
    'gpt-5.6-terra',
    'gpt-5.6-luna',
    'gpt-5.5',
    'gpt-5.4',
    'gpt-5.4-mini',
    'gpt-5.3-codex-spark',
];
/**
 * Static effort fallback for Codex when opencodex and ~/.codex/models_cache.json
 * are unavailable. When live discovery is available, registry-live.ts replaces
 * this with per-model sets (`gpt-6.3-astra` reaches `persistent`, `gpt-6.2-sol`
 * and `gpt-6.1-terra` reach `ultra`, `gpt-6-luna` stops at `max`).
 *
 * `minimal` is left out. It appears in the live union because some routed models
 * advertise it, but none of the static GPT ids in `CODEX_MODEL_CHOICES` take it.
 */
export const CODEX_EFFORT_CHOICES = ['low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent'];

export const CLI_REGISTRY = {
    aside: {
        label: 'Aside', binary: 'aside', experimental: true,
        defaultModel: 'default', defaultEffort: '', efforts: [], models: ['default'],
        modelNote: 'Models come from the explicitly selected local Aside account.',
    },
    agy: {
        label: 'Antigravity',
        binary: 'agy',
        experimental: true,
        defaultModel: 'Gemini Neon (Medium)',
        defaultEffort: '',
        efforts: ['none', 'low', 'medium', 'high', 'xhigh', 'max'],
        // Tier-bearing label forms and Dec 2026 Antigravity 1.6.x roster
        // (Gemini 4 Neon/Hydrogen/Carbon/Helium, Orchestrator, and hosted Claude 5.x).
        // When the selected model already carries a tier suffix, args.ts omits --effort;
        // when a base slug is selected and `agy --help` advertises --effort, args.ts forwards it.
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
    },
    pi: {
        label: 'Pi',
        binary: 'pi',
        experimental: true,
        defaultProvider: 'progrok',
        defaultModel: 'grok-composer-2.5-fast',
        defaultEffort: 'medium',
        efforts: ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
        effortNote: 'Pi thinking level via RPC set_thinking_level',
        models: ['grok-composer-2.5-fast', 'grok-4.7', 'grok-4.6', 'grok-4.5', 'grok-4.3'],
    },
    claude: {
        label: 'Claude',
        binary: 'claude',
        defaultModel: getDefaultClaudeModel(),
        defaultEffort: 'medium',
        // `ultracode` is a Claude Code session setting, not a wire effort; it is
        // normalized to xhigh plus a settings flag in src/agent/args.ts and
        // src/agent/runtime/claude-sdk-options.ts. Live registry narrows it per model.
        efforts: [...CLAUDE_EFFORT_CHOICES],
        models: getDefaultClaudeChoices(),
    },
    codex: {
        label: 'Codex',
        binary: 'codex',
        defaultModel: 'gpt-6.3-astra',
        defaultEffort: 'medium',
        efforts: CODEX_EFFORT_CHOICES,
        models: CODEX_MODEL_CHOICES,
    },
    'codex-app': {
        label: 'Codex App',
        binary: 'codex',
        defaultModel: 'gpt-6.3-astra',
        defaultEffort: 'medium',
        efforts: CODEX_EFFORT_CHOICES,
        models: CODEX_MODEL_CHOICES,
    },
    cursor: {
        label: 'Cursor',
        binary: 'cursor-agent',
        experimental: true,
        defaultModel: 'composer-2.5',
        defaultEffort: 'medium',
        efforts: [...CURSOR_EFFORT_CHOICES],
        effortNote: 'Cursor effort resolves to model IDs; cli-jaw never passes --effort',
        models: [...CURSOR_REGISTRY_MODELS],
    },
    grok: {
        label: 'Grok',
        binary: 'grok',
        defaultModel: 'grok-build',
        defaultEffort: '',
        efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
        effortNote: 'Grok CLI forwards --reasoning-effort; ACP initialize advertises per-model efforts',
        models: ['grok-build', 'grok-composer-2.5-fast', 'grok-4.7'],
    },
    'kiro-code': {
        label: 'Kiro',
        binary: 'kiro-cli',
        defaultModel: 'auto',
        defaultEffort: 'medium',
        efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
        effortNote: 'Kiro CLI forwards --effort; cli-jaw maps xhigh to Kiro max on the wire',
        // Static fallback for when `kiro-cli` is absent or its inventory probe
        // fails (registry-live.ts replaces this wholesale on success). Mirrors
        // opencodex KIRO_MODELS (src/providers/kiro-models.ts) in dot form.
        // `claude-fable-5` is cli-jaw-only and intentionally retained.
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
    },
    opencode: {
        label: 'OpenCode',
        binary: 'opencode',
        defaultModel: 'opencode-go/kimi-k3.1-pro',
        defaultEffort: '',
        efforts: ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'thinking'],
        // Live opencode-go roster verified 2026-12-25 against `opencode 1.19.6 models --verbose` (34 ids).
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
    },
    copilot: {
        label: 'Copilot',
        binary: 'copilot',
        defaultModel: 'claude-sonnet-4.6',
        defaultEffort: 'high',
        efforts: ['low', 'medium', 'high', 'xhigh'],
        effortNote: '→ ~/.copilot/config.json',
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
    },
};

export const CLI_KEYS = Object.keys(CLI_REGISTRY) as CliEngine[];
const envDefaultCli = process.env['CLI_JAW_DEFAULT_CLI'];
export const DEFAULT_CLI: CliEngine = (envDefaultCli && CLI_KEYS.includes(envDefaultCli as CliEngine))
    ? envDefaultCli as CliEngine
    : CLI_KEYS.includes('codex-app') ? 'codex-app' : (CLI_KEYS[0] ?? 'codex-app');

export function buildDefaultPerCli() {
    const out: Record<string, { model: string; effort: string; transport?: RuntimeTransport }> = {};
    for (const key of CLI_KEYS) {
        const entry = CLI_REGISTRY[key as keyof typeof CLI_REGISTRY];
        out[key] = {
            model: entry.defaultModel,
            effort: entry.defaultEffort || '',
            ...(isSwitchableNativeCli(key) ? { transport: 'native' as const } : {}),
            ...('defaultProvider' in entry ? { provider: entry.defaultProvider } : {}),
        };
    }
    return out;
}

export function buildModelChoicesByCli() {
    const out: Record<string, string[]> = {};
    for (const key of CLI_KEYS) out[key] = [...(CLI_REGISTRY[key as keyof typeof CLI_REGISTRY].models || [])];
    return out;
}
