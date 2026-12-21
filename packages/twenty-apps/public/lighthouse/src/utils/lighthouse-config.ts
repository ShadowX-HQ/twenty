import { isNonEmptyString } from '@sniptt/guards';

import { LIGHTHOUSE_VARIABLE_NAMES } from 'src/constants/universal-identifiers';
import { type LighthouseConfig } from 'src/types/lighthouse.types';

export const PAGESPEED_API_URL =
  'https://www.googleapis.com/pagespeedonline/v5/runPagespeed';

export const DEFAULT_LIGHTHOUSE_CONFIG: LighthouseConfig = {
  apiUrl: PAGESPEED_API_URL,
  strategy: 'MOBILE',
  auditsPerMinute: 6,
  autoAudit: false,
  refreshAfterDays: 30,
  refreshesPerDay: 200,
  auditAttempts: 4,
};

export const LIGHTHOUSE_PACING_PRESETS = [
  {
    value: 'slow',
    label: 'Slow (2/min)',
    rate: 2,
    description: 'Safe for a single self-hosted Lighthouse runner.',
  },
  {
    value: 'balanced',
    label: 'Balanced (6/min)',
    rate: 6,
    description: 'Recommended default for steady background audits.',
  },
  {
    value: 'fast',
    label: 'Fast (15/min)',
    rate: 15,
    description: 'Higher throughput for Google PageSpeed Insights with a key.',
  },
] as const;

type Environment = Record<string, string | undefined>;

const readInteger = (
  rawValue: string | undefined,
  {
    fallback,
    min,
    max = Number.MAX_SAFE_INTEGER,
  }: { fallback: number; min: number; max?: number },
): number => {
  const parsed = Number(rawValue);

  if (!isNonEmptyString(rawValue?.trim()) || !Number.isFinite(parsed)) {
    return fallback;
  }

  return Math.min(Math.max(Math.round(parsed), min), max);
};

const readBoolean = (rawValue: string | undefined, fallback: boolean) =>
  isNonEmptyString(rawValue?.trim())
    ? ['true', '1', 'yes'].includes(rawValue.trim().toLowerCase())
    : fallback;

export const normalizeApiUrl = (rawUrl: string | undefined): string => {
  const trimmed = (rawUrl ?? '').trim().replace(/\/+$/, '');

  return isNonEmptyString(trimmed) ? trimmed : PAGESPEED_API_URL;
};

export const isPageSpeedApiUrl = (apiUrl: string): boolean => {
  try {
    return new URL(apiUrl).hostname === new URL(PAGESPEED_API_URL).hostname;
  } catch {
    return false;
  }
};

export const getLighthouseConfig = (
  environment: Environment = process.env,
): LighthouseConfig => {
  const apiKey = environment[LIGHTHOUSE_VARIABLE_NAMES.apiKey]?.trim();

  return {
    apiUrl: normalizeApiUrl(environment[LIGHTHOUSE_VARIABLE_NAMES.apiUrl]),
    apiKey: isNonEmptyString(apiKey) ? apiKey : undefined,
    strategy:
      environment[LIGHTHOUSE_VARIABLE_NAMES.strategy]?.trim().toUpperCase() ===
      'DESKTOP'
        ? 'DESKTOP'
        : 'MOBILE',
    auditsPerMinute: readInteger(
      environment[LIGHTHOUSE_VARIABLE_NAMES.auditsPerMinute],
      {
        fallback: DEFAULT_LIGHTHOUSE_CONFIG.auditsPerMinute,
        min: 0,
      },
    ),
    autoAudit: readBoolean(
      environment[LIGHTHOUSE_VARIABLE_NAMES.autoAudit],
      DEFAULT_LIGHTHOUSE_CONFIG.autoAudit,
    ),
    refreshAfterDays: readInteger(
      environment[LIGHTHOUSE_VARIABLE_NAMES.refreshAfterDays],
      {
        fallback: DEFAULT_LIGHTHOUSE_CONFIG.refreshAfterDays,
        min: 0,
      },
    ),
    refreshesPerDay: readInteger(
      environment[LIGHTHOUSE_VARIABLE_NAMES.refreshesPerDay],
      { fallback: DEFAULT_LIGHTHOUSE_CONFIG.refreshesPerDay, min: 1 },
    ),
    auditAttempts: readInteger(
      environment[LIGHTHOUSE_VARIABLE_NAMES.auditAttempts],
      { fallback: DEFAULT_LIGHTHOUSE_CONFIG.auditAttempts, min: 1 },
    ),
  };
};
