import { readCodexModelsCache } from '../agent/codex-app-catalog.js';
import { fetchKiroModelInventory } from '../agent/kiro-models.js';
import { fetchAgyModelInventory } from '../agent/agy-models.js';
import { fetchOpencodeModelInventory } from '../agent/opencode-models.js';
import { fetchCopilotModelInventory } from '../agent/copilot-models.js';
import { fetchCursorModelInventory } from '../agent/cursor-model-inventory.js';
import { fetchGrokModelInventory } from '../agent/grok-models.js';
import { settings } from '../core/config.js';
import { readAsideCatalog, resolveAsideSelection } from '../agent/aside-catalog.js';
import type { AsideCatalog } from '../shared/aside-contract.js';
import { CLI_REGISTRY } from './registry.js';
import { claudeCatalogToChoices, resolveClaudeBundleCatalog } from './claude-model-discovery.js';
import { buildClaudeEffortsByModel } from './claude-models.js';
import { resolveOpenCodexCodexModelsDetailed } from './opencodex-models.js';
import { diagnoseOpenCodexExecution, resolveOpenCodexRuntime } from './opencodex-runtime.js';
import { readCodexRootOpenAiBaseUrl } from '../core/codex-config.js';
import { detectCli } from '../core/cli-detection.js';

/** Union of every per-model effort set, first-seen order preserved. */
function unionEfforts(effortsByModel: Record<string, string[]>): string[] {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const efforts of Object.values(effortsByModel)) {
        for (const effort of efforts) {
            if (seen.has(effort)) continue;
            seen.add(effort);
            out.push(effort);
        }
    }
    return out;
}

export async function buildLiveCliRegistry() {
    const registry = structuredClone(CLI_REGISTRY) as Record<string, Record<string, unknown>>;
    // Capture the explicit selector before any inventory await. No u0 fallback.
    const aside = settings['perCli']?.aside;
    const asideContext = { account: aside?.account, host: aside?.host };
    const asideCatalog = typeof asideContext.account === 'string' && asideContext.host === 'local'
        ? readAsideCatalog({ account: asideContext.account, host: 'local' }).catch(() => null)
        : Promise.resolve(null);

    const [kiroInventory, openCodexRuntime, claudeCatalog, cursorInventory, grokInventory, agyInventory, opencodeInventory, copilotInventory] = await Promise.all([
        fetchKiroModelInventory(),
        resolveOpenCodexRuntime(),
        resolveClaudeCatalogForRegistry(),
        fetchCursorModelInventory(),
        fetchGrokModelInventory(),
        fetchAgyModelInventory(),
        fetchOpencodeModelInventory(),
        fetchCopilotModelInventory(),
    ]);
    const codexResult = await resolveOpenCodexCodexModelsDetailed(openCodexRuntime);
    const resolvedCodex = codexResult.models.length > 0
        ? codexResult
        : readCodexModelsCache();

    const executionCoupling = diagnoseOpenCodexExecution(readCodexRootOpenAiBaseUrl(), openCodexRuntime);
    registry['codex'] = { ...registry['codex'], executionCoupling };
    registry['codex-app'] = { ...registry['codex-app'], executionCoupling };

    const codexModels = resolvedCodex?.models ?? [];
    if (codexModels.length > 0 && resolvedCodex) {
        const effortsByModel: Record<string, string[]> = {};
        const defaultEffortByModel: Record<string, string> = {};
        for (const entry of resolvedCodex.entries) {
            effortsByModel[entry.id] = [...entry.efforts];
            if (entry.defaultEffort) defaultEffortByModel[entry.id] = entry.defaultEffort;
        }
        const merged = unionEfforts(effortsByModel);
        const codexPatch: Record<string, unknown> = {
            models: codexModels,
            modelSource: resolvedCodex.source,
            effortsByModel,
            defaultEffortByModel,
            // Never widen to an empty list: an all-routed catalog would otherwise
            // strip the picker for every model at once.
            ...(merged.length > 0 ? { efforts: merged } : {}),
        };
        // `defaultModel`/`defaultEffort` stay static on purpose: buildDefaultPerCli()
        // seeds user settings from them, so live routing order must not silently
        // rewrite a user's default runtime.
        registry['codex'] = { ...registry['codex'], ...codexPatch };
        registry['codex-app'] = { ...registry['codex-app'], ...codexPatch };
    }

    if (kiroInventory?.models.length) {
        registry['kiro-code'] = {
            ...registry['kiro-code'],
            models: kiroInventory.models,
            defaultModel: kiroInventory.defaultModel,
            modelSource: kiroInventory.source,
            modelDetails: kiroInventory.entries,
        };
    }

    if (cursorInventory?.baseModels.length) {
        registry['cursor'] = {
            ...withSelectableDefault(registry['cursor'], cursorInventory.baseModels),
            models: cursorInventory.baseModels,
            modelSource: cursorInventory.source,
            effortsByModel: cursorInventory.effortsByModel,
            modelIds: cursorInventory.modelIds,
            ...(cursorInventory.defaultModel ? { observedDefaultModel: cursorInventory.defaultModel } : {}),
        };
    }

    if (grokInventory?.models.length) {
        const grokEffortsByModel = grokInventory.effortsByModel;
        const grokMerged = grokEffortsByModel ? unionEfforts(grokEffortsByModel) : [];
        registry['grok'] = {
            ...registry['grok'],
            models: grokInventory.models,
            modelSource: grokInventory.source,
            ...(grokInventory.defaultModel ? { observedDefaultModel: grokInventory.defaultModel } : {}),
            ...(grokEffortsByModel && Object.keys(grokEffortsByModel).length > 0 ? { effortsByModel: grokEffortsByModel } : {}),
            ...(grokInventory.defaultEffortByModel && Object.keys(grokInventory.defaultEffortByModel).length > 0
                ? { defaultEffortByModel: grokInventory.defaultEffortByModel }
                : {}),
            ...(grokMerged.length > 0 ? { efforts: grokMerged } : {}),
        };
    }

    if (agyInventory?.models.length) {
        // `defaultModel` stays static for the buildDefaultPerCli() seeding reason,
        // except when AGY no longer offers it: Google retires the previous Flash
        // generation from Antigravity, and a retired default would be unselectable.
        registry['agy'] = {
            ...withSelectableDefault(registry['agy'], agyInventory.models),
            models: agyInventory.models,
            modelSource: agyInventory.source,
        };
    }

    if (opencodeInventory?.models.length) {
        const opencodeEffortsByModel = opencodeInventory.effortsByModel;
        const opencodeMerged = opencodeEffortsByModel ? unionEfforts(opencodeEffortsByModel) : [];
        registry['opencode'] = {
            ...withSelectableDefault(registry['opencode'], opencodeInventory.models),
            models: opencodeInventory.models,
            modelSource: opencodeInventory.source,
            ...(opencodeEffortsByModel && Object.keys(opencodeEffortsByModel).length > 0
                ? { effortsByModel: opencodeEffortsByModel }
                : {}),
            ...(opencodeInventory.defaultEffortByModel && Object.keys(opencodeInventory.defaultEffortByModel).length > 0
                ? { defaultEffortByModel: opencodeInventory.defaultEffortByModel }
                : {}),
            ...(opencodeMerged.length > 0 ? { efforts: opencodeMerged } : {}),
        };
    }

    if (copilotInventory?.models.length) {
        // The list is the signed-in plan's entitlement, so the static default is
        // replaced when the plan does not include it. Efforts are narrowed per
        // model like Codex: Copilot advertises a different ladder per model and
        // none at all for some, and the value is written to ~/.copilot/config.json.
        const merged = unionEfforts(copilotInventory.effortsByModel);
        registry['copilot'] = {
            ...withSelectableDefault(registry['copilot'], copilotInventory.models),
            models: copilotInventory.models,
            modelSource: copilotInventory.source,
            effortsByModel: copilotInventory.effortsByModel,
            defaultEffortByModel: copilotInventory.defaultEffortByModel,
            ...(merged.length > 0 ? { efforts: merged } : {}),
        };
    }

    if (claudeCatalog) {
        // `defaultModel` stays static for the same reason it does for Codex:
        // buildDefaultPerCli() seeds user settings from it, so a bundle update must
        // not silently repoint a user's default. The one exception is a default the
        // live catalog no longer offers, which would be unselectable.
        //
        // Efforts are narrowed per model because `ultracode` needs xhigh support;
        // the flat `efforts` union stays for legacy consumers.
        const claudeEffortsByModel = buildClaudeEffortsByModel(claudeCatalog.models);
        const claudePatch: Record<string, unknown> = {
            models: claudeCatalog.models,
            modelSource: 'claude-bundle',
            modelAliases: claudeCatalog.aliases,
            effortsByModel: claudeEffortsByModel,
        };
        for (const cli of ['claude'] as const) {
            const entry = registry[cli];
            if (!entry) continue;
            const staticDefault = entry['defaultModel'];
            registry[cli] = {
                ...entry,
                ...claudePatch,
                ...(typeof staticDefault === 'string' && !claudeCatalog.models.includes(staticDefault)
                    ? { defaultModel: claudeCatalog.models[0] }
                    : {}),
            };
        }
    }

    const catalog = await asideCatalog;
    registry['aside'] = { ...registry['aside'], ...projectAsideCatalog(catalog) };
    return registry;
}

/** Safe picker projection; registered models and observed preference never imply auth. */
export function projectAsideCatalog(catalog: AsideCatalog | null) {
    const denied = catalog?.diagnostics.some(row => row.source === 'models' || row.source === 'context');
    const selectable = denied ? null : catalog;
    const models = selectable?.entries.map(entry => entry.id) ?? [];
    const effortsByModel: Record<string, string[]> = Object.fromEntries(
        (selectable?.entries ?? []).map(entry => [entry.id, [...entry.efforts]]));
    const defaultEffortByModel: Record<string, string> = {};
    const defaultModel = selectable?.defaultModel;
    if (defaultModel && selectable) {
        if (!models.includes(defaultModel)) models.push(defaultModel);
        const defaultEntry = selectable.entries.find(entry => entry.id === defaultModel);
        if (!defaultEntry || defaultEntry.capability === 'unknown') {
            // Missing effort metadata still permits the concrete observed preference.
            effortsByModel[defaultModel] = selectable.configuredDefault?.thinkingLevel
                ? [selectable.configuredDefault.thinkingLevel] : [];
        }
        try {
            const selection = resolveAsideSelection(selectable);
            models.unshift('default');
            effortsByModel['default'] = [...(effortsByModel[selection.model] ?? [])];
            if (selection.effort) {
                defaultEffortByModel['default'] = selection.effort;
                defaultEffortByModel[selection.model] = selection.effort;
            }
        } catch {
            // Keep unavailable saved choices visible without making the sentinel selectable.
        }
    }
    return {
        models, modelSource: 'local-files', modelDetails: selectable?.entries ?? [],
        effortsByModel, defaultEffortByModel, efforts: unionEfforts(effortsByModel),
        observedDefaultModel: catalog?.defaultModel ?? null,
        catalogStatus: catalog?.status ?? 'unavailable', catalogDiagnostics: catalog?.diagnostics ?? [],
    };
}

/**
 * Keep a registry entry's static default unless the live list no longer offers it,
 * in which case the first live model takes its place so the picker stays valid.
 */
function withSelectableDefault(entry: Record<string, unknown> | undefined, models: string[]): Record<string, unknown> {
    const base = entry ?? {};
    const staticDefault = base['defaultModel'];
    if (typeof staticDefault === 'string' && models.includes(staticDefault)) return base;
    return { ...base, defaultModel: models[0] };
}

/**
 * Read the installed Claude Code bundle's catalog, if one is installed.
 *
 * A missing binary, an unreadable file or an unrecognized bundle shape all answer
 * null, which leaves the static seed in `claude-models.ts` in place. Discovery
 * never empties the picker.
 */
async function resolveClaudeCatalogForRegistry(): Promise<{ models: string[]; aliases: Record<string, string> } | null> {
    const detection = detectCli('claude');
    if (!detection.available || !detection.path) return null;
    const catalog = await resolveClaudeBundleCatalog(detection.path);
    if (!catalog) return null;
    const models = claudeCatalogToChoices(catalog);
    return models.length > 0 ? { models, aliases: catalog.aliases } : null;
}
