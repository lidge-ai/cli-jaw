import { realpathSync } from 'node:fs';
import { CLI_KEYS, CLI_REGISTRY } from '../cli/registry.js';
import {
    detectCliBinary,
    listCliBinaryCandidates,
    selectSpawnableCliPath,
    type CliDetection,
    type RejectedCliCandidate,
} from './cli-detect.js';

export function isUnifiedGrokBinaryPath(binaryPath: string): boolean {
    const raw = typeof binaryPath === 'string' ? binaryPath.trim() : '';
    if (!raw) return false;
    let resolved = raw;
    try {
        resolved = realpathSync(raw);
    } catch {
        resolved = raw;
    }
    for (const candidate of [resolved, raw]) {
        const lower = candidate.replaceAll('\\', '/').toLowerCase();
        if (lower.includes('/.grok/') || lower.includes('/caskroom/grok-build/')) {
            return true;
        }
        const base = lower.split('/').pop() ?? '';
        if (
            base === 'grok'
            || base === 'grok.exe'
            || base === 'agent-host'
            || base === 'agent-host.exe'
            || base.startsWith('agent-host-')
        ) {
            return true;
        }
    }
    return false;
}

export function isGrokVersionOutput(output: string): boolean {
    if (typeof output !== 'string' || !output) return false;
    return /\bgrok\b/i.test(output) || output.toLowerCase().includes('[unified]');
}

export function detectCli(name: string): CliDetection {
    const entry = (CLI_REGISTRY as Record<string, { binary?: string } | undefined>)[name];
    const binary = entry?.binary || name;
    if (name === 'kiro-code') return detectKiroCode();
    if (name === 'pi') return detectPi();
    if (name === 'cursor') return detectCursor(binary);
    return detectCliBinary(binary);
}

function detectCursor(binary: string): CliDetection {
    const scan = listCliBinaryCandidates(binary);
    const rejected: RejectedCliCandidate[] = [];
    const remaining: string[] = [];
    for (const candidate of scan.candidates) {
        if (isUnifiedGrokBinaryPath(candidate.path)) {
            rejected.push({ path: candidate.path, reason: 'unified grok binary (not cursor-agent)' });
            continue;
        }
        remaining.push(candidate.path);
    }
    const selected = selectSpawnableCliPath(remaining);
    const allRejected = [...rejected, ...(selected.rejected || [])];
    return {
        ...selected,
        ...(allRejected.length ? { rejected: allRejected } : {}),
        ...(scan.scanError ? { scanError: scan.scanError } : {}),
    };
}

function detectPi(): CliDetection {
    const explicit = process.env["PI_CODING_AGENT_BIN"];
    if (explicit) {
        const explicitDetected = detectCliBinary(explicit);
        if (explicitDetected.available) return explicitDetected;
    }
    const pathDetected = detectCliBinary('pi');
    if (pathDetected.available) return pathDetected;
    const npmDetected = detectCliBinary('npm');
    if (npmDetected.available) {
        return mergeRejectedDetections({
            available: true,
            path: npmDetected.path,
            rejected: [{ path: 'pi', reason: 'using npm-exec @earendil-works/pi-coding-agent fallback' }],
        }, pathDetected);
    }
    return mergeRejectedDetections({ available: false, path: null }, pathDetected, npmDetected);
}

function detectKiroCode(): CliDetection {
    const explicit = process.env["KIRO_CODE_BIN"];
    if (explicit) {
        const explicitDetected = detectCliBinary(explicit);
        if (explicitDetected.available) return explicitDetected;
    }
    const aliasDetected = detectCliBinary('kiro-code');
    if (aliasDetected.available) return aliasDetected;
    return detectCliBinary('kiro-cli');
}

export function detectAllCli(): Record<string, CliDetection> {
    const out: Record<string, CliDetection> = {};
    for (const key of CLI_KEYS) out[key] = detectCli(key);
    return out;
}

function mergeRejectedDetections(result: CliDetection, ...sources: Array<CliDetection | null>): CliDetection {
    const rejected = sources
        .flatMap((source) => source?.rejected || [])
        .filter((entry) => entry.reason !== 'ENOENT');
    return {
        ...result,
        ...(rejected.length || result.rejected?.length
            ? { rejected: [...(result.rejected || []), ...rejected] }
            : {}),
    };
}
