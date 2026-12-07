/**
 * `jaw design edit` with an editor that cannot be launched must report a clean
 * error and exit 1, not crash with an unhandled ChildProcess 'error' event.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const cli = join(process.cwd(), 'bin/cli-jaw.ts');

function jaw(env: NodeJS.ProcessEnv, ...args: string[]) {
    return spawnSync(process.execPath, ['--import', 'tsx', cli, 'design', ...args], {
        env: { ...process.env, ...env },
        encoding: 'utf8',
    });
}

test('design edit reports an unlaunchable editor instead of crashing', () => {
    const dashboardHome = mkdtempSync(join(tmpdir(), 'jaw-design-home-'));
    const project = mkdtempSync(join(tmpdir(), 'jaw-design-project-'));
    const env = { CLI_JAW_DASHBOARD_HOME: dashboardHome };
    try {
        const created = jaw(env, 'create', '--title', 'edit-missing-editor', '--project', project, '--json');
        assert.equal(created.status, 0, created.stderr);
        const id = JSON.parse(created.stdout).page.id as string;

        const result = jaw(env, 'edit', id, '--editor', join(dashboardHome, 'no-such-editor'));
        assert.equal(result.status, 1, `stdout: ${result.stdout}\nstderr: ${result.stderr}`);
        assert.match(result.stderr, /could not launch editor/);
        assert.doesNotMatch(result.stderr, /Unhandled 'error' event/);
    } finally {
        rmSync(dashboardHome, { recursive: true, force: true });
        rmSync(project, { recursive: true, force: true });
    }
});
