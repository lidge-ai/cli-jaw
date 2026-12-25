import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, Writable } from 'node:stream';
import type { ChildProcess, spawn } from 'node:child_process';
import {
    parseGrokAcpInitializeModels,
    parseGrokModelOutput,
    probeGrokAcpInitialize,
} from '../../src/agent/grok-models.ts';
import { probeGrokModels } from '../../src/core/probe-exec.ts';

test('parseGrokAcpInitializeModels extracts models, default, ranked efforts, default effort and context windows', () => {
    const initResult = {
        protocolVersion: 1,
        _meta: {
            modelState: {
                currentModelId: 'grok-4.6',
                availableModels: [
                    {
                        modelId: 'grok-4.6',
                        name: 'Grok 4.6',
                        _meta: {
                            totalContextTokens: 256000,
                            reasoningEffort: 'medium',
                            reasoningEfforts: [
                                { id: 'high', value: 'high' },
                                { id: 'low' },
                                { value: 'medium', default: true },
                                { value: 'bad effort!' },
                            ],
                        },
                    },
                    {
                        modelId: 'grok-fast',
                        name: 'Grok Fast',
                        _meta: {
                            totalContextTokens: 131072,
                            supportsReasoningEffort: false,
                            reasoningEfforts: [{ value: 'high' }],
                        },
                    },
                    {
                        modelId: 'grok-4.5',
                        name: 'Grok 4.5',
                        _meta: {
                            reasoningEfforts: [{ id: 'high', isDefault: true }, { id: 'low' }],
                        },
                    },
                ],
            },
        },
    };

    const inventory = parseGrokAcpInitializeModels(initResult)!;
    assert.deepEqual(inventory.models, ['grok-4.6', 'grok-fast', 'grok-4.5']);
    assert.equal(inventory.defaultModel, 'grok-4.6');
    assert.deepEqual(inventory.effortsByModel, {
        'grok-4.6': ['low', 'medium', 'high'],
        'grok-4.5': ['low', 'high'],
    });
    assert.deepEqual(inventory.defaultEffortByModel, {
        'grok-4.6': 'medium',
        'grok-4.5': 'high',
    });
    assert.deepEqual(inventory.contextWindowByModel, {
        'grok-4.6': 256000,
        'grok-fast': 131072,
    });
    assert.equal(inventory.source, 'grok acp initialize');

    assert.equal(parseGrokAcpInitializeModels({}), null);
    assert.equal(parseGrokAcpInitializeModels({ _meta: { modelState: { availableModels: [] } } }), null);
    assert.equal(parseGrokModelOutput('Default model: grok-4.6\n  * grok-4.6\n')?.defaultModel, 'grok-4.6');
});

test('probeGrokAcpInitialize sends initialize-only with extension meta and kills child immediately', async () => {
    const sent: Array<Record<string, unknown>> = [];
    const kills: Array<NodeJS.Signals | undefined> = [];
    let spawnArgs: string[] = [];
    let spawnEnv: NodeJS.ProcessEnv | undefined;

    const child = Object.assign(new EventEmitter(), {
        exitCode: null as number | null,
        signalCode: null as NodeJS.Signals | null,
        stdout: new PassThrough(),
        stderr: new PassThrough(),
        stdin: new Writable({
            write(chunk, _enc, cb) {
                const frame = JSON.parse(String(chunk)) as Record<string, unknown>;
                sent.push(frame);
                setImmediate(() => {
                    child.stdout.write(JSON.stringify({
                        jsonrpc: '2.0',
                        id: 1,
                        result: {
                            protocolVersion: 1,
                            _meta: {
                                modelState: {
                                    currentModelId: 'grok-4.6',
                                    availableModels: [{ modelId: 'grok-4.6', name: 'Grok 4.6' }],
                                },
                            },
                        },
                    }) + '\n');
                });
                cb();
            },
        }),
        kill(sig?: NodeJS.Signals) {
            kills.push(sig);
            child.exitCode = 143;
            child.emit('exit', 143, sig ?? null);
            child.emit('close', 143, sig ?? null);
            return true;
        },
    });

    const spawnImpl = ((_cmd: string, args: string[], opts: { env?: NodeJS.ProcessEnv }) => {
        spawnArgs = args;
        spawnEnv = opts.env;
        return child as unknown as ChildProcess;
    }) as unknown as typeof spawn;

    const result = await probeGrokAcpInitialize('grok', { spawnImpl, timeoutMs: 2_000, platform: 'darwin' });
    assert.ok(result);
    assert.deepEqual(spawnArgs, ['agent', 'stdio']);
    assert.equal(spawnEnv?.['GROK_DISABLE_AUTOUPDATER'], '1');
    assert.equal(sent.length, 1);
    assert.equal(sent[0]!['method'], 'initialize');
    assert.deepEqual((sent[0]!['params'] as Record<string, unknown>)['_meta'], { clientType: 'extension' });
    assert.equal(kills.length, 1);
    assert.equal(kills[0], 'SIGTERM');
});

test('probeGrokModels checks XAI_API_KEY first, sets GROK_DISABLE_AUTOUPDATER, and rejects logged-out exit 0', () => {
    assert.equal(probeGrokModels('/nonexistent/grok', { env: { XAI_API_KEY: 'fixture-key' } }), 'XAI_API_KEY');

    const dir = mkdtempSync(join(tmpdir(), 'jaw-grok-probe-'));
    try {
        const loggedInBin = join(dir, 'grok-in');
        writeFileSync(loggedInBin, [
            '#!/bin/sh',
            'if [ "$GROK_DISABLE_AUTOUPDATER" != "1" ]; then exit 9; fi',
            'echo "You are logged in with grok.com."',
            'echo "Available models:"',
            'echo "  * grok-4.6 (default)"',
        ].join('\n'));
        chmodSync(loggedInBin, 0o755);

        const loggedOutBin = join(dir, 'grok-out');
        writeFileSync(loggedOutBin, [
            '#!/bin/sh',
            'echo "Not logged in. Run grok login."',
            'echo "Available models:"',
            'echo "  * grok-build"',
            'exit 0',
        ].join('\n'));
        chmodSync(loggedOutBin, 0o755);

        const notAuthBin = join(dir, 'grok-unauth');
        writeFileSync(notAuthBin, '#!/bin/sh\necho "Not authenticated"\nexit 0\n');
        chmodSync(notAuthBin, 0o755);

        const env = { PATH: process.env['PATH'] ?? '' };
        assert.ok(probeGrokModels(loggedInBin, { env })?.includes('You are logged in'));
        assert.equal(probeGrokModels(loggedOutBin, { env }), null);
        assert.equal(probeGrokModels(notAuthBin, { env }), null);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
