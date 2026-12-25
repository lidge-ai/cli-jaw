import test from 'node:test';
import assert from 'node:assert/strict';
import {
    migrateLegacyClaudeValue,
    getDefaultClaudeModel,
    getDefaultClaudeChoices,
    getClaudeModelKind,
    isClaudeCanonicalModel,
    isClaudeMandatoryThinkingModel,
    claudeModelNeedsCatalogEntry,
    claudeModelSupportsXhigh,
    buildClaudeEffortsByModel,
    normalizeClaudeSdkEffort,
    CLAUDE_CANONICAL_MODELS,
    CLAUDE_LEGACY_VALUE_MAP,
    CLAUDE_EFFORT_CHOICES,
    CLAUDE_WIRE_EFFORTS,
    PREVIOUS_DEFAULT_CLAUDE_MODEL,
    PREVIOUS_DEFAULT_CLAUDE_MODELS,
} from '../../src/cli/claude-models.ts';

// ─── Canonical set ───────────────────────────────────

test('CM-001: canonical set contains exactly 4 short aliases', () => {
    assert.equal(CLAUDE_CANONICAL_MODELS.length, 4);
    assert.deepEqual([...CLAUDE_CANONICAL_MODELS].sort(), ['haiku', 'opus', 'sonnet', 'sonnet[1m]']);
});

test('CM-002: isClaudeCanonicalModel accepts all canonical values', () => {
    for (const m of CLAUDE_CANONICAL_MODELS) {
        assert.ok(isClaudeCanonicalModel(m), `${m} should be canonical`);
    }
});

test('CM-003: isClaudeCanonicalModel rejects non-canonical values', () => {
    assert.equal(isClaudeCanonicalModel('claude-sonnet-4-6'), false);
    assert.equal(isClaudeCanonicalModel('gpt-5.4'), false);
    assert.equal(isClaudeCanonicalModel(''), false);
});

// ─── Legacy migration ────────────────────────────────

test('CM-004: migrateLegacyClaudeValue passes full Claude IDs through unchanged', () => {
    assert.equal(migrateLegacyClaudeValue('claude-sonnet-4-6[1m]'), 'claude-sonnet-4-6[1m]');
    assert.equal(migrateLegacyClaudeValue('claude-opus-4-6[1m]'), 'claude-opus-4-6[1m]');
    assert.equal(migrateLegacyClaudeValue('claude-opus-4-7'), 'claude-opus-4-7');
    assert.equal(migrateLegacyClaudeValue('claude-opus-4-7[1m]'), 'claude-opus-4-7[1m]');
});

test('CM-005: migrateLegacyClaudeValue passes pinned Haiku/Sonnet IDs through unchanged', () => {
    assert.equal(migrateLegacyClaudeValue('claude-sonnet-4-6'), 'claude-sonnet-4-6');
    assert.equal(migrateLegacyClaudeValue('claude-opus-4-6'), 'claude-opus-4-6');
    assert.equal(migrateLegacyClaudeValue('claude-haiku-4-5'), 'claude-haiku-4-5');
    assert.equal(migrateLegacyClaudeValue('claude-haiku-4-5-20251001'), 'claude-haiku-4-5-20251001');
});

test('CM-007: migrateLegacyClaudeValue preserves unknown explicit values', () => {
    assert.equal(
        migrateLegacyClaudeValue('claude-sonnet-4-7-preview[1m]'),
        'claude-sonnet-4-7-preview[1m]',
    );
});

test('CM-008: migrateLegacyClaudeValue is idempotent on canonical alias values', () => {
    for (const m of CLAUDE_CANONICAL_MODELS) {
        assert.equal(migrateLegacyClaudeValue(m), m);
    }
});

// ─── Legacy map ──────────────────────────────────────

test('CM-009: legacy map contains only dot-form → hyphen-form migrations', () => {
    for (const [from, to] of Object.entries(CLAUDE_LEGACY_VALUE_MAP)) {
        assert.ok(from.includes('.'), `legacy key "${from}" should be a dot-form`);
        assert.ok(!to.includes('.'), `legacy target "${to}" should be hyphen-form`);
    }
    assert.equal(CLAUDE_LEGACY_VALUE_MAP['claude-opus-4.7'], 'claude-opus-4-7');
    assert.equal(CLAUDE_LEGACY_VALUE_MAP['claude-sonnet-4.6'], 'claude-sonnet-4-6');
    assert.equal(CLAUDE_LEGACY_VALUE_MAP['claude-haiku-4.5'], 'claude-haiku-4-5');
});

test('CM-009b: migrateLegacyClaudeValue upgrades dot-form to hyphen-form', () => {
    assert.equal(migrateLegacyClaudeValue('claude-opus-5.6'), 'claude-opus-5-6');
    assert.equal(migrateLegacyClaudeValue('claude-sonnet-5.6'), 'claude-sonnet-5-6');
    assert.equal(migrateLegacyClaudeValue('claude-opus-5.5'), 'claude-opus-5-5');
    assert.equal(migrateLegacyClaudeValue('claude-sonnet-5.5'), 'claude-sonnet-5-5');
    assert.equal(migrateLegacyClaudeValue('claude-haiku-5.5'), 'claude-haiku-5-5');
    assert.equal(migrateLegacyClaudeValue('claude-fable-5.2'), 'claude-fable-5-2');
    assert.equal(migrateLegacyClaudeValue('claude-fable-5.1'), 'claude-fable-5-1');
    assert.equal(migrateLegacyClaudeValue('claude-opus-4.7'), 'claude-opus-4-7');
    assert.equal(migrateLegacyClaudeValue('claude-opus-4.6'), 'claude-opus-4-6');
    assert.equal(migrateLegacyClaudeValue('claude-sonnet-4.6'), 'claude-sonnet-4-6');
    assert.equal(migrateLegacyClaudeValue('claude-sonnet-4.5'), 'claude-sonnet-4-5');
    assert.equal(migrateLegacyClaudeValue('claude-haiku-4.5'), 'claude-haiku-4-5');
});

// ─── Helpers ─────────────────────────────────────────

test('CM-011: getDefaultClaudeModel returns Opus 5.6 full ID and previous defaults list', () => {
    assert.equal(getDefaultClaudeModel(), 'claude-opus-5-6');
    assert.equal(PREVIOUS_DEFAULT_CLAUDE_MODEL, 'claude-opus-5-5');
    assert.deepEqual([...PREVIOUS_DEFAULT_CLAUDE_MODELS], ['claude-opus-5-5', 'claude-opus-4-8']);
});

test('CM-012: getDefaultClaudeChoices returns aliases + verified pinned full IDs', () => {
    const choices = getDefaultClaudeChoices();
    assert.deepEqual([...choices].sort(), [
        'claude-fable-5',
        'claude-fable-5-1',
        'claude-fable-5-2',
        'claude-fable-5[1m]',
        'claude-haiku-4-5',
        'claude-haiku-5-5',
        'claude-opus-4-6',
        'claude-opus-4-6[1m]',
        'claude-opus-4-7',
        'claude-opus-4-7[1m]',
        'claude-opus-4-8',
        'claude-opus-4-8[1m]',
        'claude-opus-5',
        'claude-opus-5-5',
        'claude-opus-5-5[1m]',
        'claude-opus-5-6',
        'claude-opus-5[1m]',
        'claude-sonnet-4-6',
        'claude-sonnet-4-6[1m]',
        'claude-sonnet-5',
        'claude-sonnet-5-5',
        'claude-sonnet-5-6',
        'claude-sonnet-5[1m]',
        'haiku',
        'opus',
        'sonnet',
        'sonnet[1m]',
    ]);
});

test('CM-014: isClaudeMandatoryThinkingModel covers 5.6/5.5/fable/haiku-5-5 and family aliases', () => {
    for (const model of [
        'claude-opus-5-6', 'claude-opus-5-6[1m]', 'claude-sonnet-5-6', 'claude-opus-5-5',
        'claude-opus-5-5[1m]', 'claude-sonnet-5-5', 'claude-fable-5-2', 'claude-fable-5-1',
        'claude-fable-5', 'claude-fable-5[1m]', 'claude-haiku-5-5',
        'opus', 'sonnet', 'sonnet[1m]', 'fable', 'fable[1m]', 'haiku',
    ]) {
        assert.equal(isClaudeMandatoryThinkingModel(model), true, `${model} should require thinking`);
    }
    for (const model of ['claude-opus-4-8', 'claude-sonnet-4-6', 'claude-haiku-4-5', 'default', '']) {
        assert.equal(isClaudeMandatoryThinkingModel(model), false, `${model} should not require thinking`);
    }
});

test('CM-015: claudeModelNeedsCatalogEntry matches 5.5/5.6/fable-5-2/haiku-5-5 ids', () => {
    for (const model of [
        'claude-opus-5-6', 'claude-opus-5-6[1m]', 'claude-sonnet-5-6', 'claude-fable-5-2',
        'claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5', 'claude-opus-5-5[1m]',
    ]) {
        assert.equal(claudeModelNeedsCatalogEntry(model), true, model);
    }
    for (const model of ['claude-opus-4-8', 'claude-opus-5', 'opus', 'haiku']) {
        assert.equal(claudeModelNeedsCatalogEntry(model), false, model);
    }
});

test('CM-016: claudeModelSupportsXhigh enables haiku-5-5 and haiku alias, excludes claude-3 and haiku-4-5/3', () => {
    for (const model of ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-fable-5-2', 'claude-haiku-5-5', 'haiku', 'opus']) {
        assert.equal(claudeModelSupportsXhigh(model), true, model);
    }
    for (const model of ['claude-haiku-4-5', 'claude-haiku-4-5-20251001', 'claude-haiku-3-5', 'claude-3-5-sonnet-20241022', '']) {
        assert.equal(claudeModelSupportsXhigh(model), false, model);
    }
    const efforts = buildClaudeEffortsByModel(['claude-haiku-5-5', 'haiku', 'claude-haiku-4-5']);
    assert.deepEqual(efforts['claude-haiku-5-5'], [...CLAUDE_EFFORT_CHOICES]);
    assert.deepEqual(efforts['haiku'], [...CLAUDE_EFFORT_CHOICES]);
    assert.deepEqual(efforts['claude-haiku-4-5'], [...CLAUDE_WIRE_EFFORTS]);
});

test('CM-017: normalizeClaudeSdkEffort splits ultracode into wire xhigh + ultracode flag', () => {
    assert.deepEqual(normalizeClaudeSdkEffort('ultracode'), { effort: 'xhigh', ultracode: true });
    for (const effort of CLAUDE_WIRE_EFFORTS) {
        assert.deepEqual(normalizeClaudeSdkEffort(effort), { effort, ultracode: false });
    }
    assert.deepEqual(normalizeClaudeSdkEffort(undefined), { ultracode: false });
    assert.deepEqual(normalizeClaudeSdkEffort(''), { ultracode: false });
    assert.deepEqual(normalizeClaudeSdkEffort('unknown'), { ultracode: false });
});

test('CM-013: getClaudeModelKind classifies correctly', () => {
    assert.equal(getClaudeModelKind('sonnet'), 'canonical');
    assert.equal(getClaudeModelKind('opus'), 'canonical');
    assert.equal(getClaudeModelKind('claude-sonnet-4-6'), 'explicit');
    assert.equal(getClaudeModelKind('claude-opus-4-6[1m]'), 'explicit');
    assert.equal(getClaudeModelKind('claude-opus-4-7'), 'explicit');
    assert.equal(getClaudeModelKind('claude-sonnet-4-7-preview'), 'explicit');
    assert.equal(getClaudeModelKind('default'), 'explicit');
    assert.equal(getClaudeModelKind('claude-opus-4.7'), 'legacy');
    assert.equal(getClaudeModelKind('claude-sonnet-4.6'), 'legacy');
});
