// Model/effort pre-validation prevents unsupported combinations from hanging.
// The source of truth is model_catalog_json in $CODEX_HOME/config.toml.
import fs from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { resolveHomePath } from '../core/path-expand.js';

export type CatalogEfforts = Map<string, Set<string>>;

export interface CodexModelsCacheEntry {
    id: string;
    efforts: string[];
    defaultEffort?: string;
}

export interface CodexModelsCacheResult {
    models: string[];
    entries: CodexModelsCacheEntry[];
    source: string;
}

export function readCodexModelsCache(
    env: NodeJS.ProcessEnv = process.env,
): CodexModelsCacheResult | null {
    const rawHome = env['CODEX_HOME']?.trim();
    const codexHome = rawHome ? resolveHomePath(rawHome) : join(homedir(), '.codex');
    const cachePath = join(codexHome, 'models_cache.json');
    let raw: string;
    try {
        raw = fs.readFileSync(cachePath, 'utf8');
    } catch {
        return null;
    }
    let parsed: unknown;
    try {
        parsed = JSON.parse(raw.replace(/^\uFEFF/, '')) as unknown;
    } catch {
        return null;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const modelsRaw = (parsed as { models?: unknown }).models;
    if (!Array.isArray(modelsRaw)) return null;

    const seen = new Set<string>();
    const models: string[] = [];
    const entries: CodexModelsCacheEntry[] = [];
    for (const item of modelsRaw) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
        const rec = item as Record<string, unknown>;
        const visibility = rec['visibility'];
        if (visibility !== undefined && visibility !== null && visibility !== 'list') continue;
        const slug = typeof rec['slug'] === 'string' ? rec['slug'].trim() : '';
        if (!slug || seen.has(slug)) continue;
        seen.add(slug);

        const efforts: string[] = [];
        const seenEfforts = new Set<string>();
        const levels = rec['supported_reasoning_levels'];
        if (Array.isArray(levels)) {
            for (const level of levels) {
                if (!level || typeof level !== 'object' || Array.isArray(level)) continue;
                const effortRaw = (level as Record<string, unknown>)['effort'];
                const effort = typeof effortRaw === 'string' ? effortRaw.trim() : '';
                if (!effort || seenEfforts.has(effort)) continue;
                seenEfforts.add(effort);
                efforts.push(effort);
            }
        }

        const defaultRaw = rec['default_reasoning_level'];
        const defaultEffort = typeof defaultRaw === 'string' && defaultRaw.trim()
            ? defaultRaw.trim()
            : undefined;

        models.push(slug);
        entries.push({
            id: slug,
            efforts,
            ...(defaultEffort ? { defaultEffort } : {}),
        });
    }

    if (models.length === 0) return null;
    return { models, entries, source: 'codex-models-cache' };
}

export function resolveCatalogPath(env: NodeJS.ProcessEnv = process.env): string | null {
    const home = env['CODEX_HOME'] || null;
    if (!home) return null;
    const configPath = `${home}/config.toml`;
    let toml: string;
    try {
        toml = fs.readFileSync(configPath, 'utf8');
    } catch {
        return null;
    }
    const match = toml.match(/^\s*model_catalog_json\s*=\s*"([^"]+)"/m);
    return match?.[1] ?? null;
}

export function loadCatalogEfforts(catalogPath: string): CatalogEfforts {
    const efforts: CatalogEfforts = new Map();
    let raw: string;
    try {
        raw = fs.readFileSync(catalogPath, 'utf8');
    } catch {
        return efforts;
    }
    try {
        const parsed = JSON.parse(raw) as {
            models?: Array<{
                slug?: string;
                supported_reasoning_levels?: Array<{ effort?: string }>;
            }>;
        };
        for (const entry of parsed.models || []) {
            if (!entry.slug) continue;
            efforts.set(entry.slug, new Set(
                (entry.supported_reasoning_levels || [])
                    .map((level) => level.effort)
                    .filter((effort): effort is string => Boolean(effort)),
            ));
        }
    } catch {
        // Fail open when the external catalog is malformed.
    }
    return efforts;
}

export type EffortValidation =
    | { ok: true; skipped: 'no-catalog' | 'model-not-listed' }
    | { ok: true }
    | { ok: false; error: string };

export function validateModelEffort(
    model: string,
    effort: string,
    efforts: CatalogEfforts,
): EffortValidation {
    if (efforts.size === 0) return { ok: true, skipped: 'no-catalog' };
    const baseModel = model.replace(/\[[^\]]+\]$/, '');
    const supported = efforts.get(model) || (baseModel !== model ? efforts.get(baseModel) : undefined);
    if (!supported) return { ok: true, skipped: 'model-not-listed' };
    if (!effort || supported.has(effort)) return { ok: true };
    return {
        ok: false,
        error: `effort "${effort}" is not supported by ${model} (supported: ${[...supported].join(', ')})`,
    };
}
