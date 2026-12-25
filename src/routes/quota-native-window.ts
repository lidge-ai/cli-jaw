/** Native quota parsers adapted from OpenCodex src/codex/quota.ts and
 * src/providers/quota.ts at b94051fe91e745806102988f6dff2fec8de078ef.
 * MIT; see LICENSE. Native DTO labels and credential ownership remain cli-jaw specific.
 */
import { asQuotaRecord as record, quotaNumber, quotaPercent as percent, quotaResetIso } from './quota-wire.js';

type RecordValue = Record<string, unknown>;
export interface NativeQuotaWindow {
    label: string;
    percent: number;
    resetsAt: string | null;
}
export interface NativeCodexCredits {
    hasCredits: boolean;
    unlimited: boolean;
    balance?: string;
}
export interface NativeUsageWindows {
    windows: NativeQuotaWindow[];
    resetCredits?: number;
    nextExpiresAt?: string;
    nextCreditId?: string;
    ordinaryUsageAllowed?: boolean;
    credits?: NativeCodexCredits;
}

function codexReset(value: unknown): string | null {
    const seconds = quotaNumber(value);
    if (seconds === undefined || seconds <= 0) return null;
    const date = new Date(seconds * 1000);
    return Number.isFinite(date.getTime()) ? quotaResetIso(date.toISOString()) : null;
}
function codexResetOrIso(value: unknown): string | null {
    const fromSeconds = codexReset(value);
    if (fromSeconds) return fromSeconds;
    if (typeof value === 'string' && value.trim() && !/^[+-]?\d+(\.\d+)?$/.test(value.trim())) {
        return quotaResetIso(value);
    }
    return null;
}
function duration(window: RecordValue | null): number | undefined {
    const seconds = window?.['limit_window_seconds'];
    return typeof seconds === 'number' && Number.isFinite(seconds) ? seconds : undefined;
}
function short(window: RecordValue | null): boolean {
    const seconds = duration(window);
    return seconds !== undefined && seconds > 0 && seconds < 86400;
}
function monthly(window: RecordValue | null): boolean {
    const seconds = duration(window);
    return seconds !== undefined && seconds >= 2419200;
}
function shortLabel(seconds: number): string {
    if (seconds % 3600 === 0) return `${seconds / 3600}-hour`;
    if (seconds % 60 === 0) return `${seconds / 60}-minute`;
    return `${seconds}-second`;
}
function appendCodex(out: NativeQuotaWindow[], label: string, window: RecordValue | null): void {
    const usage = percent(window?.['used_percent']);
    if (usage !== undefined) out.push({ label, percent: usage, resetsAt: codexReset(window?.['reset_at']) });
}
function appendCodexIndividualLimit(out: NativeQuotaWindow[], rawLimitObj: unknown): void {
    const ind = record(rawLimitObj);
    if (!ind) return;
    const limitVal = ind['limit'];
    if (limitVal !== undefined && limitVal !== null) {
        if (typeof limitVal === 'string' && limitVal.trim().toLowerCase() === 'unlimited') return;
        const finiteLimit = quotaNumber(limitVal);
        if (finiteLimit === undefined || finiteLimit <= 0) return;
    }
    let usage = percent(ind['used_percent'] ?? ind['usedPercent']);
    if (usage === undefined) {
        const remaining = quotaNumber(ind['remaining_percent'] ?? ind['remainingPercent']);
        if (remaining !== undefined) usage = percent(100 - remaining);
    }
    if (usage === undefined) return;
    const resetsAt = codexResetOrIso(ind['reset_at'] ?? ind['resets_at'] ?? ind['resetsAt']);
    out.push({ label: 'Monthly credit limit', percent: usage, resetsAt });
}
function extractCodexCredits(body: RecordValue, rate: RecordValue | null): NativeCodexCredits | undefined {
    const raw = record(rate?.['credits'] ?? body['credits']);
    if (!raw) return undefined;
    const hasCreditsRaw = raw['has_credits'] ?? raw['hasCredits'];
    const unlimitedRaw = raw['unlimited'];
    if (typeof hasCreditsRaw !== 'boolean' || typeof unlimitedRaw !== 'boolean') return undefined;
    const reachedRaw = rate?.['rate_limit_reached_type'] ?? rate?.['rateLimitReachedType']
        ?? body['rate_limit_reached_type'] ?? body['rateLimitReachedType'];
    const reached = typeof reachedRaw === 'string' ? reachedRaw.trim() : '';
    const depleted = reached === 'workspace_owner_credits_depleted'
        || reached === 'workspace_member_credits_depleted';
    const spendControlReached = (rate?.['spend_control_reached'] ?? rate?.['spendControlReached']
        ?? body['spend_control_reached'] ?? body['spendControlReached']) === true;
    const spendLimit = spendControlReached
        || reached === 'workspace_owner_usage_limit_reached'
        || reached === 'workspace_member_usage_limit_reached';
    let balance: string | undefined;
    if (typeof raw['balance'] === 'string') {
        const trimmed = raw['balance'].trim();
        if (trimmed && trimmed.length <= 64) balance = trimmed;
    } else if (typeof raw['balance'] === 'number' && Number.isFinite(raw['balance'])) {
        balance = String(raw['balance']);
    }
    return {
        hasCredits: hasCreditsRaw && !depleted && !spendLimit,
        unlimited: unlimitedRaw,
        ...(balance !== undefined ? { balance } : {}),
    };
}
function extractNextResetCredit(resetObj: RecordValue | null): { nextExpiresAt?: string; nextCreditId?: string } {
    const list = Array.isArray(resetObj?.['credits']) ? resetObj['credits'] : [];
    let best: { id?: string; expiresSec: number; expiresIso?: string } | null = null;
    for (const entry of list) {
        const item = record(entry);
        if (!item) continue;
        const status = typeof item['status'] === 'string' ? item['status'].trim().toLowerCase() : undefined;
        if (status !== undefined && status !== '' && status !== 'available') continue;
        const id = typeof item['id'] === 'string' && item['id'].trim() ? item['id'].trim() : undefined;
        const rawExp = item['expires_at'] ?? item['expiresAt'];
        const expNum = quotaNumber(rawExp);
        const expiresIso = codexResetOrIso(rawExp);
        const expiresSec = expNum !== undefined && expNum > 0
            ? expNum
            : expiresIso
                ? Math.floor(Date.parse(expiresIso) / 1000)
                : Number.MAX_SAFE_INTEGER;
        if (!id && !expiresIso) continue;
        if (!best || expiresSec < best.expiresSec) {
            best = { ...(id ? { id } : {}), expiresSec, ...(expiresIso ? { expiresIso } : {}) };
        }
    }
    if (!best) return {};
    return {
        ...(best.expiresIso ? { nextExpiresAt: best.expiresIso } : {}),
        ...(best.id ? { nextCreditId: best.id } : {}),
    };
}

export function parseCodexUsageWindows(payload: unknown): NativeUsageWindows | null {
    const body = record(payload);
    if (!body) return null;
    const rate = record(body['rate_limit']);
    const primary = record(rate?.['primary_window']);
    const secondary = record(rate?.['secondary_window']);
    const tertiary = record(rate?.['tertiary_window']);
    const primaryUsage = percent(primary?.['used_percent']);
    const primaryShort = short(primary);
    const primaryMonthly = monthly(primary);
    const plan = typeof body['plan_type'] === 'string' ? body['plan_type'].trim().toLowerCase() : '';
    const monthlyOnly = plan === 'go' || plan === 'free';
    const windows: NativeQuotaWindow[] = [];
    if (primaryShort) appendCodex(windows, shortLabel(duration(primary)!), primary);
    const weekly = primaryMonthly || primaryShort || primaryUsage === undefined ? secondary : primary;
    const month = primaryMonthly && primaryUsage !== undefined ? primary : tertiary;
    if (!monthlyOnly) appendCodex(windows, '7-day', weekly);
    appendCodex(windows, '30-day', month);
    appendCodexIndividualLimit(
        windows,
        rate?.['individual_limit'] ?? rate?.['individualLimit'] ?? body['individual_limit'] ?? body['individualLimit'],
    );
    const additional = Array.isArray(body['additional_rate_limits']) ? body['additional_rate_limits'] : [];
    const spark = additional.map(record).find(entry => {
        const name = String(entry?.['limit_name'] ?? '').toLowerCase();
        const feature = String(entry?.['metered_feature'] ?? '').toLowerCase();
        return feature === 'codex_bengalfox' || name.includes('gpt-5.3-codex-spark');
    });
    const sparkRate = record(spark?.['rate_limit']);
    const sparkWeekly = [record(sparkRate?.['primary_window']), record(sparkRate?.['secondary_window'])]
        .find(window => window !== null && percent(window['used_percent']) !== undefined
            && !short(window) && !monthly(window)
            && (window['limit_window_seconds'] === undefined
                || (typeof window['limit_window_seconds'] === 'number'
                    && Number.isFinite(window['limit_window_seconds'])
                    && window['limit_window_seconds'] >= 86400)));
    appendCodex(windows, 'GPT-5.3-Codex-Spark Weekly', sparkWeekly ?? null);
    const resetObj = record(body['rate_limit_reset_credits'] ?? body['rateLimitResetCredits']);
    const creditsCount = resetObj?.['available_count'] ?? resetObj?.['availableCount'];
    const resetCredits = typeof creditsCount === 'number' && Number.isFinite(creditsCount) && creditsCount >= 0
        ? creditsCount : undefined;
    const nextReset = extractNextResetCredit(resetObj);
    const rawOrdinary = body['ordinary_usage_allowed'] ?? body['ordinaryUsageAllowed'];
    const ordinaryUsageAllowed = typeof rawOrdinary === 'boolean' ? rawOrdinary : undefined;
    const credits = extractCodexCredits(body, rate);
    if (
        !windows.length
        && resetCredits === undefined
        && credits === undefined
        && ordinaryUsageAllowed === undefined
    ) return null;
    return {
        windows,
        ...(resetCredits !== undefined ? { resetCredits } : {}),
        ...(nextReset.nextExpiresAt !== undefined ? { nextExpiresAt: nextReset.nextExpiresAt } : {}),
        ...(nextReset.nextCreditId !== undefined ? { nextCreditId: nextReset.nextCreditId } : {}),
        ...(ordinaryUsageAllowed !== undefined ? { ordinaryUsageAllowed } : {}),
        ...(credits !== undefined ? { credits } : {}),
    };
}

function modelLabel(name: string): string {
    const lower = name.toLowerCase();
    return lower.includes('fable') ? 'Fable' : lower.includes('opus') ? 'Opus'
        : lower.includes('sonnet') ? 'Sonnet' : name;
}
function readSpendMoney(value: unknown): { amountMinor: number; currency: string; exponent: number } | null {
    const obj = record(value);
    if (!obj) return null;
    const amountMinor = quotaNumber(obj['amount_minor']);
    const currency = typeof obj['currency'] === 'string' ? obj['currency'].trim() : '';
    const exponent = quotaNumber(obj['exponent']);
    if (
        amountMinor === undefined || amountMinor < 0 || !Number.isInteger(amountMinor)
        || !currency
        || exponent === undefined || exponent < 0 || !Number.isInteger(exponent)
    ) return null;
    return { amountMinor, currency, exponent };
}
function percentFromAmounts(used: number | undefined, limit: number | undefined): number | undefined {
    if (used === undefined || limit === undefined || used < 0 || limit <= 0) return undefined;
    return percent((used / limit) * 100);
}
function readClaudeSpendPercent(source: RecordValue): number | undefined {
    const spend = record(source['spend']);
    if (spend && spend['enabled'] === true) {
        const used = readSpendMoney(spend['used']);
        const limit = readSpendMoney(spend['limit']);
        if (used && limit && used.currency === limit.currency && used.exponent === limit.exponent) {
            const computed = percentFromAmounts(used.amountMinor, limit.amountMinor);
            if (computed !== undefined) return computed;
        }
    }
    const extra = record(source['extra_usage']);
    if (extra && extra['is_enabled'] === true) {
        const fromAmounts = percentFromAmounts(
            quotaNumber(extra['used_credits']),
            quotaNumber(extra['monthly_limit']),
        );
        if (fromAmounts !== undefined) return fromAmounts;
        const rawUtil = quotaNumber(extra['utilization']);
        if (rawUtil !== undefined && rawUtil >= 0) return percent(rawUtil);
    }
    return undefined;
}
export function parseClaudeUsageWindows(payload: unknown): NativeUsageWindows | null {
    const body = record(payload);
    if (!body) return null;
    if (body['rate_limits_available'] === false) return null;
    const source = record(body['rate_limits']) ?? body;
    const windows: NativeQuotaWindow[] = [];
    const knownModels = new Set<string>();
    for (const [key, label, model] of [
        ['five_hour', '5-hour', ''], ['seven_day', '7-day', ''],
        ['seven_day_sonnet', '7-day Sonnet', 'Sonnet'],
        ['seven_day_opus', '7-day Opus', 'Opus'],
        ['seven_day_fable', '7-day Fable', 'Fable'],
    ] as const) {
        const bucket = record(source[key]);
        const usage = percent(bucket?.['utilization']);
        if (usage === undefined) continue;
        windows.push({ label, percent: usage, resetsAt: quotaResetIso(bucket?.['resets_at']) });
        if (model) knownModels.add(model.toLowerCase());
    }
    const limits = Array.isArray(source['limits']) ? source['limits'] : [];
    for (const value of limits) {
        const limit = record(value);
        if (String(limit?.['kind'] ?? '').trim().toLowerCase() !== 'weekly_scoped') continue;
        const model = record(record(limit?.['scope'])?.['model']);
        const rawLabel = String(model?.['display_name'] ?? '').trim();
        const usage = percent(limit?.['percent']);
        if (!rawLabel || usage === undefined) continue;
        const label = modelLabel(rawLabel);
        if (knownModels.has(label.toLowerCase())) continue;
        knownModels.add(label.toLowerCase());
        windows.push({ label: `7-day ${label}`, percent: usage, resetsAt: quotaResetIso(limit?.['resets_at']) });
    }
    const modelScoped = Array.isArray(source['model_scoped']) ? source['model_scoped'] : [];
    for (const value of modelScoped) {
        const entry = record(value);
        const rawLabel = String(entry?.['display_name'] ?? '').trim();
        const usage = percent(entry?.['utilization'] ?? entry?.['percent']);
        if (!rawLabel || usage === undefined) continue;
        const label = modelLabel(rawLabel);
        if (knownModels.has(label.toLowerCase())) continue;
        knownModels.add(label.toLowerCase());
        windows.push({ label: `7-day ${label}`, percent: usage, resetsAt: quotaResetIso(entry?.['resets_at']) });
    }
    const spendPercent = readClaudeSpendPercent(source);
    if (spendPercent !== undefined) {
        const spendResetsAt = quotaResetIso(
            record(source['spend'])?.['resets_at'] ?? record(source['extra_usage'])?.['resets_at'],
        );
        windows.push({ label: 'Monthly spend', percent: spendPercent, resetsAt: spendResetsAt });
    }
    return windows.length ? { windows } : null;
}
