import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough, Writable } from 'node:stream';
import type { ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import {
    detectCli,
    isGrokVersionOutput,
    isUnifiedGrokBinaryPath,
} from '../../src/core/cli-detection.ts';
import { __setLookupExecForTests } from '../../src/core/cli-detect.ts';
import { createCursorSession, type CursorSessionOptions } from '../../src/agent/runtime/acp/cursor-session.ts';
import { AcpConnection } from '../../src/agent/runtime/acp/connection.ts';
import { AcpCallbacks, type AcpRequestOwner } from '../../src/agent/runtime/acp/callbacks.ts';
import { configureAcpModel, type AcpConfigPort } from '../../src/agent/runtime/acp/config.ts';
import { RuntimeRequests } from '../../src/agent/runtime/requests.ts';

test('isUnifiedGrokBinaryPath detects .grok, caskroom/grok-build, grok, agent-host, and symlinks', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jaw-grok-id-'));
    try {
        const grokDir = path.join(dir, '.grok', 'bin');
        const localBin = path.join(dir, '.local', 'bin');
        fs.mkdirSync(grokDir, { recursive: true });
        fs.mkdirSync(localBin, { recursive: true });

        const grokTarget = path.join(grokDir, 'agent-host');
        fs.writeFileSync(grokTarget, '#!/bin/sh\necho "grok 2.0.15 [unified]"\n', { mode: 0o755 });
        const link = path.join(localBin, 'cursor-agent');
        fs.symlinkSync(grokTarget, link);

        assert.equal(isUnifiedGrokBinaryPath(link), true);
        assert.equal(isUnifiedGrokBinaryPath(grokTarget), true);
        assert.equal(isUnifiedGrokBinaryPath('/opt/homebrew/Caskroom/grok-build/1.0/bin/agent'), true);
        assert.equal(isUnifiedGrokBinaryPath('/usr/local/bin/grok'), true);
        assert.equal(isUnifiedGrokBinaryPath('/usr/local/bin/agent-host'), true);
        assert.equal(isUnifiedGrokBinaryPath('/usr/local/bin/agent-host-darwin-arm64'), true);

        const realCursor = path.join(localBin, 'real-cursor-agent');
        fs.writeFileSync(realCursor, '#!/bin/sh\necho "2026.12.04-abc"\n', { mode: 0o755 });
        assert.equal(isUnifiedGrokBinaryPath(realCursor), false);
        assert.equal(isUnifiedGrokBinaryPath(''), false);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('isGrokVersionOutput matches grok and [unified] case-insensitively', () => {
    assert.equal(isGrokVersionOutput('grok 2.0.15 [unified]'), true);
    assert.equal(isGrokVersionOutput('Grok Build 1.9.0'), true);
    assert.equal(isGrokVersionOutput('agent-host 2.0 [UNIFIED]'), true);
    assert.equal(isGrokVersionOutput('2026.12.04-abc1234'), false);
    assert.equal(isGrokVersionOutput('cursor-agent 2026.12.04'), false);
    assert.equal(isGrokVersionOutput(''), false);
});

test('detectCli("cursor") skips unified Grok symlinks and picks genuine cursor-agent or unavailable', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jaw-detect-cursor-'));
    try {
        const grokDir = path.join(dir, '.grok', 'bin');
        const binA = path.join(dir, 'bin-a');
        const binB = path.join(dir, 'bin-b');
        fs.mkdirSync(grokDir, { recursive: true });
        fs.mkdirSync(binA, { recursive: true });
        fs.mkdirSync(binB, { recursive: true });

        const grokHost = path.join(grokDir, 'agent-host');
        fs.writeFileSync(grokHost, '#!/bin/sh\necho "grok 2.0.15 [unified]"\n', { mode: 0o755 });
        const grokCursorLink = path.join(binA, 'cursor-agent');
        fs.symlinkSync(grokHost, grokCursorLink);

        const realCursor = path.join(binB, 'cursor-agent');
        fs.writeFileSync(realCursor, '#!/bin/sh\necho "2026.12.04-abc"\n', { mode: 0o755 });

        __setLookupExecForTests(() => `${grokCursorLink}\n`);
        try {
            const onlyGrok = detectCli('cursor');
            assert.equal(onlyGrok.available, false);
            assert.equal(onlyGrok.path, null);
            assert.ok(onlyGrok.rejected?.some(entry => entry.path === grokCursorLink));
        } finally {
            __setLookupExecForTests(null);
        }

        __setLookupExecForTests(() => `${grokCursorLink}\n${realCursor}\n`);
        try {
            const withFallback = detectCli('cursor');
            assert.equal(withFallback.available, true);
            assert.equal(withFallback.path, realCursor);
            assert.ok(withFallback.rejected?.some(entry => entry.path === grokCursorLink));
        } finally {
            __setLookupExecForTests(null);
        }
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

type Wire = Record<string, unknown>;

function cursorSessionFixture(t: TestContext, agentInfo?: Record<string, unknown>) {
    const calls: Array<{ command: string; args: string[] }> = [];
    const wire: Wire[] = [];
    let kills = 0;
    const child = Object.assign(new EventEmitter(), {
        pid: 45101,
        exitCode: null as number | null,
        signalCode: null as NodeJS.Signals | null,
        stdout: new PassThrough(),
        stderr: new PassThrough(),
        stdin: new Writable(),
    });
    const reply = (id: unknown, result: unknown) => setImmediate(() => {
        if (child.exitCode === null) child.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n');
    });
    const exit = () => {
        if (child.exitCode !== null) return;
        child.exitCode = 143;
        child.emit('exit', 143, null);
        child.emit('close', 143, null);
    };
    child.stdin = new Writable({
        write(chunk, _encoding, callback) {
            const message = JSON.parse(String(chunk)) as Wire;
            wire.push(message);
            if (message['method'] === 'initialize') {
                reply(message['id'], {
                    protocolVersion: 1,
                    authMethods: [{ id: 'cursor_login' }],
                    agentCapabilities: { loadSession: true },
                    ...(agentInfo ? { agentInfo } : {}),
                });
            } else if (message['method'] === 'authenticate') {
                reply(message['id'], {});
            } else if (message['method'] === 'session/new') {
                reply(message['id'], {
                    sessionId: 'cursor-s1',
                    configOptions: [
                        { id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: 'auto',
                            options: [{ value: 'auto', name: 'Auto' }, { value: 'claude-opus-5-6', name: 'Opus 5.6' }] },
                        { id: 'effort', name: 'Effort', category: 'thought_level', type: 'select', currentValue: 'medium',
                            options: [{ value: 'low', name: 'Low' }, { value: 'medium', name: 'Medium' }, { value: 'high', name: 'High' }] },
                    ],
                });
            } else if (message['method'] === 'session/set_config_option') {
                const params = message['params'] as Record<string, string>;
                reply(message['id'], {
                    configOptions: [
                        { id: 'model', name: 'Model', category: 'model', type: 'select',
                            currentValue: params['configId'] === 'model' ? params['value'] : 'auto',
                            options: [{ value: 'auto', name: 'Auto' }, { value: 'claude-opus-5-6', name: 'Opus 5.6' }] },
                        { id: 'effort', name: 'Effort', category: 'thought_level', type: 'select',
                            currentValue: params['configId'] === 'effort' ? params['value'] : 'medium',
                            options: [{ value: 'low', name: 'Low' }, { value: 'medium', name: 'Medium' }, { value: 'high', name: 'High' }] },
                    ],
                });
            }
            callback();
        },
    });
    const options: CursorSessionOptions = {
        binary: 'cursor-agent',
        env: { PATH: '/fixture' },
        cwd: process.cwd(),
        permissions: 'auto',
        promptTimeoutMs: 5_000,
        spawnImpl: ((command: string, args: string[]) => {
            calls.push({ command, args });
            return child;
        }) as unknown as typeof spawn,
        ownedProcessOptions: { terminateTree: () => { kills += 1; queueMicrotask(exit); } },
    };
    t.after(() => {
        exit();
        child.stdin.destroy();
        child.stdout.destroy();
        child.stderr.destroy();
    });
    return { options, calls, wire, get kills() { return kills; } };
}

test('createCursorSession passes --disable-auto-update acp and rejects Grok binary or agentInfo', { timeout: 5000 }, async t => {
    const okFixture = cursorSessionFixture(t, { name: 'cursor-agent', title: 'Cursor CLI', version: '2026.12.04' });
    const session = await createCursorSession(okFixture.options);
    assert.deepEqual(okFixture.calls[0]?.args, ['--disable-auto-update', 'acp']);
    await session.close();

    const grokBinFixture = cursorSessionFixture(t);
    await assert.rejects(
        createCursorSession({ ...grokBinFixture.options, binary: '/Users/me/.grok/bin/agent-host' }),
        /cursor_acp_grok_binary/,
    );
    assert.equal(grokBinFixture.calls.length, 0);

    for (const badInfo of [
        { name: 'grok-cli', version: '2.0.15' },
        { name: 'agent', title: 'Grok Build' },
        { name: 'agent', version: '2.0.15-grok' },
    ]) {
        const badFixture = cursorSessionFixture(t, badInfo);
        await assert.rejects(createCursorSession(badFixture.options), /cursor_acp_grok_agent/);
        assert.equal(badFixture.kills, 1);
        assert.equal(badFixture.wire.some(entry => entry['method'] === 'authenticate'), false);
    }
});

test('AcpCallbacks responds with {} for cursor/* extension methods while refusing other unsupported methods', { timeout: 5000 }, async t => {
    const writes: Array<Record<string, unknown>> = [];
    const changes = new EventEmitter();
    const child = Object.assign(new EventEmitter(), {
        stdout: new PassThrough(),
        stderr: new PassThrough(),
        stdin: new Writable({
            write(chunk, _encoding, callback) {
                writes.push(JSON.parse(String(chunk)) as Record<string, unknown>);
                changes.emit('change');
                callback();
            },
        }),
    });
    let callbacks!: AcpCallbacks;
    const connection = new AcpConnection(child as unknown as ChildProcessWithoutNullStreams, {
        frame: frame => callbacks.handle(frame),
        failed: () => callbacks?.dispose(),
    });
    const owner: AcpRequestOwner = {
        nativeSessionId: 'native',
        binding: { runId: 'run', sessionId: 'chat', scope: 'scope', turnId: 'turn' },
        isCurrent: () => true,
        emit: () => null,
    };
    callbacks = new AcpCallbacks(connection, {
        permissions: 'safe',
        registry: new RuntimeRequests(),
        getOwner: () => owner,
    });
    t.after(() => {
        callbacks.dispose();
        connection.close();
        child.stdin.destroy();
        child.stdout.destroy();
        child.stderr.destroy();
    });

    const waitCount = (n: number) => writes.length >= n
        ? Promise.resolve()
        : new Promise<void>(resolve => {
            const onChange = () => { if (writes.length >= n) { changes.off('change', onChange); resolve(); } };
            changes.on('change', onChange);
        });

    child.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: 'c1', method: 'cursor/update_todos', params: { todos: [] } }) + '\n');
    child.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: 'c2', method: 'cursor/ask_question', params: {} }) + '\n');
    child.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: 'f1', method: 'fs/read_text_file', params: {} }) + '\n');
    await waitCount(3);

    assert.deepEqual(writes[0], { jsonrpc: '2.0', id: 'c1', result: {} });
    assert.deepEqual(writes[1], { jsonrpc: '2.0', id: 'c2', result: {} });
    assert.equal((writes[2]?.['error'] as Record<string, unknown>)?.['code'], -32601);
});

test('configureAcpModel falls back from *-fast effort to base effort when *-fast is not advertised', async () => {
    let snapshot: unknown = [
        { id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: 'm1', options: [{ value: 'm1', name: 'M1' }] },
        { id: 'effort', name: 'Effort', category: 'thought_level', type: 'select', currentValue: 'low',
            options: [{ value: 'low', name: 'Low' }, { value: 'medium', name: 'Medium' }, { value: 'extra-high', name: 'Extra High' }] },
    ];
    const writes: Array<[string, string]> = [];
    const port: AcpConfigPort = {
        getConfigOptions: () => snapshot,
        async setConfigOption(id, value) {
            writes.push([id, value]);
            snapshot = (snapshot as Array<Record<string, unknown>>).map(entry =>
                entry['id'] === id ? { ...entry, currentValue: value } : entry,
            );
        },
    };

    await configureAcpModel(port, { effort: 'medium-fast' });
    await configureAcpModel(port, { effort: 'xhigh-fast' });
    assert.deepEqual(writes, [['effort', 'medium'], ['effort', 'extra-high']]);

    await assert.rejects(configureAcpModel(port, { effort: 'ultra-fast' }), /acp_config_unsupported_effort/);
});
