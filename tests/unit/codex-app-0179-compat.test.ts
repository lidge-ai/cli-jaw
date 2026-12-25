import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import { readCodexModelsCache } from '../../src/agent/codex-app-catalog.ts';
import {
    CodexAppClient,
    isActiveWriterConflictError,
    isModelProviderMismatchError,
} from '../../src/agent/codex-app-client.ts';
import {
    extractCodexErrorCode,
    extractFromCodexAppLaneEvent,
} from '../../src/agent/codex-app-events.ts';
import type { SpawnContext } from '../../src/types/agent.ts';

test('readCodexModelsCache parses visible models, efforts (including persistent), and defaultEffort', () => {
    const tmp = fs.mkdtempSync(join(os.tmpdir(), 'jaw-codex-cache-'));
    try {
        fs.writeFileSync(join(tmp, 'models_cache.json'), JSON.stringify({
            fetched_at: '2026-12-25T00:00:00Z',
            models: [
                {
                    slug: 'gpt-6-hidden',
                    visibility: 'hide',
                    supported_reasoning_levels: [{ effort: 'low' }],
                },
                {
                    slug: 'gpt-5.6-codex',
                    visibility: 'list',
                    default_reasoning_level: 'high',
                    supported_reasoning_levels: [
                        { effort: 'low' },
                        { effort: 'medium' },
                        { effort: 'high' },
                        { effort: 'persistent' },
                    ],
                },
                {
                    slug: 'gpt-5.6-mini',
                    default_reasoning_level: 'medium',
                    supported_reasoning_levels: [{ effort: 'low' }, { effort: 'medium' }],
                },
            ],
        }));

        const result = readCodexModelsCache({ CODEX_HOME: tmp });
        assert.deepEqual(result, {
            models: ['gpt-5.6-codex', 'gpt-5.6-mini'],
            entries: [
                {
                    id: 'gpt-5.6-codex',
                    efforts: ['low', 'medium', 'high', 'persistent'],
                    defaultEffort: 'high',
                },
                {
                    id: 'gpt-5.6-mini',
                    efforts: ['low', 'medium'],
                    defaultEffort: 'medium',
                },
            ],
            source: 'codex-models-cache',
        });

        // Missing file fails gracefully.
        assert.equal(readCodexModelsCache({ CODEX_HOME: join(tmp, 'nonexistent') }), null);

        // Corrupt JSON fails gracefully.
        fs.writeFileSync(join(tmp, 'models_cache.json'), '{not-json');
        assert.equal(readCodexModelsCache({ CODEX_HOME: tmp }), null);
    } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
    }
});

test('CodexAppClient.forkThread sends thread/fork with excludeTurns and binds new thread id', async () => {
    const client = new CodexAppClient();
    const requests: Array<{ method: string; params: Record<string, unknown> }> = [];
    Object.defineProperty(client, 'request', {
        value: async (method: string, params: Record<string, unknown>) => {
            requests.push({ method, params });
            if (method === 'thread/fork') return { thread: { id: 'thr-forked-1' } };
            return {};
        },
    });

    const id = await client.forkThread('scope-1', 'thr-orig-1', {
        model: 'gpt-5.6',
        effort: 'high',
        cwd: '/tmp/work',
        fastMode: true,
        approvalPolicy: 'on-request',
        sandbox: 'workspace-write',
        instructions: 'stay concise',
    });

    assert.equal(id, 'thr-forked-1');
    assert.equal(client.getThreadId('scope-1'), 'thr-forked-1');
    assert.equal(requests.length, 1);
    assert.equal(requests[0]!.method, 'thread/fork');
    assert.equal(requests[0]!.params['threadId'], 'thr-orig-1');
    assert.equal(requests[0]!.params['excludeTurns'], true);
    assert.equal(requests[0]!.params['model'], 'gpt-5.6');
    assert.equal(requests[0]!.params['cwd'], '/tmp/work');
    assert.equal(requests[0]!.params['approvalPolicy'], 'on-request');
    assert.equal(requests[0]!.params['sandbox'], 'workspace-write');
    assert.equal(requests[0]!.params['developerInstructions'], 'stay concise');
    client.cleanup();
});

test('isModelProviderMismatchError matches mismatch and fails closed on policy/config conflicts', () => {
    assert.equal(isModelProviderMismatchError({
        message: 'Cannot resume rollout: model provider mismatch',
    }), true);
    assert.equal(isModelProviderMismatchError({
        message: 'error',
        data: { type: 'modelProviderMismatch' },
    }), true);
    assert.equal(isModelProviderMismatchError({
        message: 'error',
        data: { model_provider_mismatch: {} },
    }), true);
    assert.equal(isModelProviderMismatchError({
        message: 'error',
        data: 'modelProviderMismatch',
    }), true);

    // Fail closed for policy conflict and not configured (structured and unstructured).
    assert.equal(isModelProviderMismatchError({
        message: 'provider mismatch',
        data: { type: 'modelProviderPolicyConflict' },
    }), false);
    assert.equal(isModelProviderMismatchError({
        message: 'provider mismatch',
        data: { type: 'modelProviderNotConfigured' },
    }), false);
    assert.equal(isModelProviderMismatchError({
        message: 'provider mismatch',
        data: { model_provider_policy_conflict: {} },
    }), false);
    assert.equal(isModelProviderMismatchError({
        message: 'modelProviderPolicyConflict: provider mismatch',
    }), false);
    assert.equal(isModelProviderMismatchError({
        message: 'modelProviderNotConfigured: provider mismatch',
    }), false);
});

test('isActiveWriterConflictError matches only -32600 active writer conflicts', () => {
    assert.equal(isActiveWriterConflictError({
        code: -32600,
        message: 'thread thr-1 Already Has An Active Writer',
    }), true);
    assert.equal(isActiveWriterConflictError(
        new Error('JSON-RPC error -32600: thread thr-1 already has an active writer'),
    ), true);

    assert.equal(isActiveWriterConflictError({
        code: -32602,
        message: 'thread thr-1 already has an active writer',
    }), false);
    assert.equal(isActiveWriterConflictError({
        code: -32600,
        message: 'invalid params',
    }), false);
    assert.equal(isActiveWriterConflictError(
        new Error('thread thr-1 already has an active writer'),
    ), false);
});

function createMinimalCtx(): SpawnContext {
    return {
        fullText: '',
        traceLog: [],
        toolLog: [],
        seenToolKeys: new Set<string>(),
        hasClaudeStreamEvents: false,
        sessionId: null,
        cost: null,
        turns: null,
        duration: null,
        tokens: null,
        stderrBuf: '',
        thinkingBuf: '',
    } as unknown as SpawnContext;
}

test('codex-app-events handleError parses 0.179.0 codexErrorInfo, additionalDetails, and usage-limit distinction', () => {
    const extract = (method: string, params: Record<string, unknown>) =>
        extractFromCodexAppLaneEvent(
            method,
            { threadId: 'thr-1', turnId: 'turn-1', ...params },
            createMinimalCtx(),
            'thr-1',
            'turn-1',
        );

    assert.equal(extractCodexErrorCode('gatewaySpendLimitExceeded'), 'gatewaySpendLimitExceeded');
    assert.equal(extractCodexErrorCode({ httpConnectionFailed: { httpStatusCode: 502 } }), 'httpConnectionFailed');
    assert.equal(extractCodexErrorCode('sk-unknown-secret'), undefined);

    const usageLimit = extract('error', {
        willRetry: false,
        error: {
            message: 'limit reached',
            additionalDetails: 'Quota exhausted until 3:37 PM.',
            codexErrorInfo: 'usageLimitExceeded',
        },
    });
    assert.equal(usageLimit?.errorCode, 'usageLimitExceeded');
    assert.equal(usageLimit?.isUsageLimit, true);
    assert.equal(usageLimit?.text, '\n❌ Codex usage limit exceeded: Quota exhausted until 3:37 PM.');

    const rateLimit = extract('error', {
        willRetry: true,
        error: {
            message: 'Reconnecting... 1/5',
            additionalDetails: 'Try again in 5s',
            codexErrorInfo: 'rateLimitExceeded',
        },
    });
    assert.equal(rateLimit?.errorCode, 'rateLimitExceeded');
    assert.equal(rateLimit?.isUsageLimit, undefined);
    assert.equal(rateLimit?.tool?.label, 'retrying (rateLimitExceeded): Try again in 5s');

    for (const code of [
        'gatewaySpendLimitExceeded',
        'apiKeySpendLimitExceeded',
        'projectSpendLimitExceeded',
        'organizationSpendLimitExceeded',
        'modelNotFound',
        'policyCapacityUnavailable',
        'bioPolicy',
        'inferenceHookDenied',
        'sessionBudgetExceeded',
        'misalignmentPolicyViolation',
        'tooManyDenials',
        'cyberPolicy',
        'flexUnavailable',
        'activeTurnNotSteerable',
    ]) {
        const res = extract('error', {
            willRetry: false,
            error: { message: 'err', codexErrorInfo: code },
        });
        assert.equal(res?.errorCode, code);
        assert.equal(res?.isUsageLimit, undefined);
    }
});

test('codex-app-events handles imageGeneration on item/started and item/completed', () => {
    const extract = (method: string, params: Record<string, unknown>) =>
        extractFromCodexAppLaneEvent(
            method,
            { threadId: 'thr-1', turnId: 'turn-1', ...params },
            createMinimalCtx(),
            'thr-1',
            'turn-1',
        );

    const started = extract('item/started', {
        item: { type: 'imageGeneration', id: 'img_1', revisedPrompt: 'a blue heron' },
    });
    assert.equal(started?.tool?.icon, '🖼️');
    assert.equal(started?.tool?.label, 'generate image: a blue heron');
    assert.equal(started?.tool?.status, 'running');

    const completed = extract('item/completed', {
        item: { type: 'imageGeneration', id: 'img_1', status: 'completed', savedPath: '/tmp/heron.png' },
    });
    assert.equal(completed?.tool?.icon, '🖼️');
    assert.equal(completed?.tool?.label, 'image generated: /tmp/heron.png');
    assert.equal(completed?.tool?.status, 'completed');

    const failed = extract('item/completed', {
        item: { type: 'imageGeneration', id: 'img_2', status: 'failed' },
    });
    assert.equal(failed?.tool?.icon, '❌');
    assert.equal(failed?.tool?.status, 'failed');
});
