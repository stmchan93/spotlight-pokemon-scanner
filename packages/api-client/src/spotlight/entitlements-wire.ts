import type {
  ProEntitlementLimits,
  ProEntitlementSource,
  ProEntitlementUsage,
  ProEntitlements,
} from './types';

/*
  Ekalight Pro entitlements (docs/ekalight-pro-revenuecat-plan-2026-11-29.md).
  Defensive: a malformed `pro` reads as false and a malformed flag as OFF, so a
  bad payload can neither grant Pro nor switch limits on.
*/

type Raw = Record<string, unknown>;

function asRecord(value: unknown): Raw | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Raw) : null;
}

function countOrNull(value: unknown): number | null {
  if (value == null || value === '' || typeof value === 'boolean') {
    return null;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed) : null;
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/** Free tier, paywall off: what the app assumes until the server says otherwise. */
export const DEFAULT_PRO_ENTITLEMENTS: ProEntitlements = {
  pro: false,
  source: null,
  expiresAt: null,
  paywallEnabled: false,
  limits: {
    chatPerDay: null, priceAlertCards: null, gradingPlanFreeRows: null, gradingChecksPerMonth: null, photosPerDay: null,
    binderScansPerMonth: null,
  },
  usage: {
    chatToday: null, priceAlertCards: null, gradingChecksThisMonth: null, photosToday: null, binderScansThisMonth: null,
  },
};

/** null when the payload isn't an object at all. */
export function parseProEntitlementsPayload(value: unknown): ProEntitlements | null {
  const raw = asRecord(value);
  if (!raw) {
    return null;
  }
  const limitsRaw = asRecord(raw.limits) ?? {};
  const usageRaw = asRecord(raw.usage) ?? {};
  const sourceText = str(raw.source)?.toLowerCase();
  const source: ProEntitlementSource | null = sourceText === 'revenuecat' || sourceText === 'grant' ? sourceText : null;
  const limits: ProEntitlementLimits = {
    chatPerDay: countOrNull(limitsRaw.chatPerDay),
    priceAlertCards: countOrNull(limitsRaw.priceAlertCards),
    gradingPlanFreeRows: countOrNull(limitsRaw.gradingPlanFreeRows),
    gradingChecksPerMonth: countOrNull(limitsRaw.gradingChecksPerMonth),
    photosPerDay: countOrNull(limitsRaw.photosPerDay),
    binderScansPerMonth: countOrNull(limitsRaw.binderScansPerMonth),
  };
  const usage: ProEntitlementUsage = {
    chatToday: countOrNull(usageRaw.chatToday),
    priceAlertCards: countOrNull(usageRaw.priceAlertCards),
    gradingChecksThisMonth: countOrNull(usageRaw.gradingChecksThisMonth),
    photosToday: countOrNull(usageRaw.photosToday),
    binderScansThisMonth: countOrNull(usageRaw.binderScansThisMonth),
  };
  return {
    pro: raw.pro === true,
    source,
    expiresAt: str(raw.expiresAt),
    paywallEnabled: raw.paywallEnabled === true,
    limits,
    usage,
  };
}
