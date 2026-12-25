import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    fetchOpencodeModelInventory,
    getOpencodeModelsCachePath,
    needsOpencodeModelsRefresh,
    parseOpencodeModelList,
    parseOpencodeVerboseModelOutput,
} from '../../src/agent/opencode-models.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));

// Shaped after real `opencode models` output: one provider/model id per line,
// providers in the CLI's own order.
const OPENCODE_OUTPUT = [
    'google/gemini-3.6-flash',
    'google/gemini-3.1-pro-preview',
    'opencode-go/kimi-k2.7-code',
    'opencode-go/deepseek-v4.1-flash',
    'openrouter/anthropic/claude-opus-5',
    'progrok/grok-4.6',
    '',
].join('\n');

test('OCM-001: lists opencode-go first and keeps the CLI order for the rest', () => {
    const inventory = parseOpencodeModelList(OPENCODE_OUTPUT)!;
    assert.deepEqual(inventory.models, [
        'opencode-go/kimi-k2.7-code',
        'opencode-go/deepseek-v4.1-flash',
        'google/gemini-3.6-flash',
        'google/gemini-3.1-pro-preview',
        'openrouter/anthropic/claude-opus-5',
        'progrok/grok-4.6',
    ]);
    assert.equal(inventory.source, 'opencode models');
});

test('OCM-002: log lines and bare words are never models', () => {
    const noisy = `INFO  2026-09-24 service=models loading\nwarning\n${OPENCODE_OUTPUT}`;
    const inventory = parseOpencodeModelList(noisy)!;
    assert.equal(inventory.models.length, 6);
    assert.equal(inventory.models.some((m) => m.includes(' ')), false);
});

test('OCM-003: duplicates collapse to one choice', () => {
    const inventory = parseOpencodeModelList('opencode-go/glm-5.3\nopencode-go/glm-5.3\n')!;
    assert.deepEqual(inventory.models, ['opencode-go/glm-5.3']);
});

test('OCM-004: an empty listing answers null so the static seed stays', () => {
    assert.equal(parseOpencodeModelList(''), null);
    assert.equal(parseOpencodeModelList('no providers configured\n'), null);
});

test('OCM-005: live registry widens OpenCode models and keeps a served default', async () => {
    mock.module(resolve(__dirname, '../../src/agent/kiro-models.js'), {
        namedExports: { fetchKiroModelInventory: async () => null },
    });
    mock.module(resolve(__dirname, '../../src/agent/opencode-models.js'), {
        namedExports: {
            fetchOpencodeModelInventory: async () => ({
                models: ['opencode-go/kimi-k2.7-code', 'opencode-go/qwen3.8-max', 'google/gemini-3.6-flash'],
                source: 'opencode models',
            }),
        },
    });

    const { buildLiveCliRegistry } = await import('../../src/cli/registry-live.ts');
    const registry = await buildLiveCliRegistry() as Record<string, Record<string, unknown>>;

    assert.deepEqual(registry['opencode']?.['models'], ['opencode-go/kimi-k2.7-code', 'opencode-go/qwen3.8-max', 'google/gemini-3.6-flash']);
    assert.equal(registry['opencode']?.['modelSource'], 'opencode models');
    // The static default is still served, so it must not move.
    assert.equal(registry['opencode']?.['defaultModel'], 'opencode-go/kimi-k2.7-code');
});

const VERBOSE_OUTPUT = [
    'anthropic/claude-opus-5-6',
    JSON.stringify({
        id: 'claude-opus-5-6',
        providerID: 'anthropic',
        name: 'Claude Opus 5.6',
        status: 'active',
        limit: { context: 1000000, output: 64000 },
        variants: { max: {}, low: {}, high: {}, medium: {}, custom_deep: {} },
    }, null, 2),
    'google/gemini-4-neon',
    JSON.stringify({
        id: 'gemini-4-neon',
        providerID: 'google',
        name: 'Gemini 4 Neon',
        status: 'active',
        limit: { context: 1048576, output: 65536 },
        variants: { high: {}, minimal: {}, low: {} },
    }, null, 2),
    'opencode-go/kimi-k2.7-code',
    JSON.stringify({
        id: 'kimi-k2.7-code',
        providerID: 'opencode-go',
        name: 'Kimi K2.7 Code',
        status: 'active',
        limit: { context: 262144, output: 32768 },
        variants: { high: {}, medium: {}, low: {} },
    }, null, 2),
    'opencode-go/legacy-old',
    JSON.stringify({
        id: 'legacy-old',
        providerID: 'opencode-go',
        name: 'Legacy',
        status: 'deprecated',
        limit: { context: 128000, output: 4096 },
        variants: { low: {} },
    }, null, 2),
    'openai/o-single',
    JSON.stringify({
        id: 'o-single',
        providerID: 'openai',
        name: 'O Single',
        status: 'active',
        limit: { context: 200000, output: 16000 },
        variants: { xhigh: {} },
    }, null, 2),
].join('\n');

test('OCM-006: parseOpencodeVerboseModelOutput sorts opencode-go first, skips deprecated, extracts variants/defaults/context', () => {
    const parsed = parseOpencodeVerboseModelOutput(VERBOSE_OUTPUT)!;
    assert.equal(parsed.source, 'opencode models --verbose');
    assert.deepEqual(parsed.models, [
        'opencode-go/kimi-k2.7-code',
        'anthropic/claude-opus-5-6',
        'google/gemini-4-neon',
        'openai/o-single',
    ]);
    assert.deepEqual(parsed.effortsByModel?.['anthropic/claude-opus-5-6'], ['low', 'medium', 'high', 'max', 'custom_deep']);
    assert.deepEqual(parsed.effortsByModel?.['google/gemini-4-neon'], ['minimal', 'low', 'high']);
    assert.equal(parsed.defaultEffortByModel?.['anthropic/claude-opus-5-6'], 'high');
    assert.equal(parsed.defaultEffortByModel?.['google/gemini-4-neon'], 'high');
    assert.equal(parsed.defaultEffortByModel?.['opencode-go/kimi-k2.7-code'], 'medium');
    assert.equal(parsed.defaultEffortByModel?.['openai/o-single'], 'xhigh');
    assert.equal(parsed.contextWindowByModel?.['opencode-go/kimi-k2.7-code'], 262144);
    assert.equal(parsed.contextWindowByModel?.['anthropic/claude-opus-5-6'], 1000000);

    // When only deprecated entries exist, keep them rather than returning empty.
    const onlyDeprecated = parseOpencodeVerboseModelOutput(
        'opencode-go/old-only\n' + JSON.stringify({ id: 'old-only', providerID: 'opencode-go', status: 'deprecated', limit: { context: 64000 } }),
    )!;
    assert.deepEqual(onlyDeprecated.models, ['opencode-go/old-only']);
});

test('OCM-007: cache staleness check honors XDG_CACHE_HOME, 24h TTL, and override env vars', () => {
    const dir = fs.mkdtempSync(join(os.tmpdir(), 'jaw-opencode-cache-'));
    try {
        const cacheFile = join(dir, 'opencode', 'models.json');
        assert.equal(getOpencodeModelsCachePath({ XDG_CACHE_HOME: dir }), cacheFile);
        assert.equal(getOpencodeModelsCachePath({ XDG_CACHE_HOME: dir, OPENCODE_MODELS_PATH: '/custom' }), null);
        assert.equal(getOpencodeModelsCachePath({ XDG_CACHE_HOME: dir, OPENCODE_MODELS_URL: 'https://example.test' }), null);
        assert.equal(getOpencodeModelsCachePath({ XDG_CACHE_HOME: dir, OPENCODE_DISABLE_MODELS_FETCH: '1' }), null);

        // Missing file needs refresh
        assert.equal(needsOpencodeModelsRefresh({ XDG_CACHE_HOME: dir }, Date.now()), true);

        fs.mkdirSync(join(dir, 'opencode'), { recursive: true });
        fs.writeFileSync(cacheFile, '{}');
        const now = Date.now();
        assert.equal(needsOpencodeModelsRefresh({ XDG_CACHE_HOME: dir }, now), false);
        assert.equal(needsOpencodeModelsRefresh({ XDG_CACHE_HOME: dir }, now + 25 * 60 * 60 * 1000), true);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('OCM-008: fetchOpencodeModelInventory uses --verbose --refresh when stale and falls back to plain models', async () => {
    const dir = fs.mkdtempSync(join(os.tmpdir(), 'jaw-opencode-bin-'));
    const prevCache = process.env['XDG_CACHE_HOME'];
    process.env['XDG_CACHE_HOME'] = dir;
    try {
        const verboseStub = join(dir, 'opencode-verbose.sh');
        const argsLog = join(dir, 'args.log');
        fs.writeFileSync(verboseStub, `#!/bin/sh\necho "$@" >> "${argsLog}"\ncat <<'EOF'\n${VERBOSE_OUTPUT}\nEOF\n`, { mode: 0o755 });
        const inv = await fetchOpencodeModelInventory(verboseStub);
        assert.equal(inv?.source, 'opencode models --verbose');
        assert.equal(inv?.models[0], 'opencode-go/kimi-k2.7-code');
        assert.match(fs.readFileSync(argsLog, 'utf8'), /models --verbose --refresh/);

        // Stub that fails on --verbose falls back cleanly to plain `opencode models`
        const fallbackStub = join(dir, 'opencode-plain.sh');
        fs.writeFileSync(fallbackStub, `#!/bin/sh\nfor a in "$@"; do if [ "$a" = "--verbose" ]; then exit 1; fi; done\necho "opencode-go/kimi-k2.7-code"\n`, { mode: 0o755 });
        const plain = await fetchOpencodeModelInventory(fallbackStub);
        assert.equal(plain?.source, 'opencode models');
        assert.deepEqual(plain?.models, ['opencode-go/kimi-k2.7-code']);
    } finally {
        if (prevCache === undefined) delete process.env['XDG_CACHE_HOME'];
        else process.env['XDG_CACHE_HOME'] = prevCache;
        fs.rmSync(dir, { recursive: true, force: true });
    }
});
