import { isNonEmptyString } from '@sniptt/guards';

import { SITEONE_VARIABLE_NAMES } from 'src/constants/universal-identifiers';
import { type SiteOneConfig } from 'src/types/siteone.types';

export const DEFAULT_SITEONE_API_URL = 'http://siteone-crawler:8080';

export const DEFAULT_SITEONE_CONFIG: SiteOneConfig = {
  apiUrl: DEFAULT_SITEONE_API_URL,
  maxUrls: 300,
  crawlsPerMinute: 2,
  autoAudit: false,
  refreshAfterDays: 30,
  refreshesPerDay: 100,
  busyStartAttempts: 12,
  crawlTimeLimitMinutes: 180,
};

export const SITEONE_PACING_PRESETS = [
  {
    value: 'slow',
    label: 'Slow (1/min)',
    rate: 1,
    description: 'Conservative pace for a single crawler instance.',
  },
  {
    value: 'balanced',
    label: 'Balanced (2/min)',
    rate: 2,
    description: 'Recommended default to keep the crawler queue healthy.',
  },
  {
    value: 'fast',
    label: 'Fast (6/min)',
    rate: 6,
    description: 'Higher throughput for scaled crawler deployments.',
  },
] as const;

export const MIN_MAX_URLS = 10;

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

  return isNonEmptyString(trimmed) ? trimmed : DEFAULT_SITEONE_API_URL;
};

export const getSiteOneConfig = (
  environment: Environment = process.env,
): SiteOneConfig => {
  const apiToken = environment[SITEONE_VARIABLE_NAMES.apiToken]?.trim();

  return {
    apiUrl: normalizeApiUrl(environment[SITEONE_VARIABLE_NAMES.apiUrl]),
    apiToken: isNonEmptyString(apiToken) ? apiToken : undefined,
    maxUrls: readInteger(environment[SITEONE_VARIABLE_NAMES.maxUrls], {
      fallback: DEFAULT_SITEONE_CONFIG.maxUrls,
      min: MIN_MAX_URLS,
    }),
    crawlsPerMinute: readInteger(
      environment[SITEONE_VARIABLE_NAMES.crawlsPerMinute],
      {
        fallback: DEFAULT_SITEONE_CONFIG.crawlsPerMinute,
        min: 0,
      },
    ),
    autoAudit: readBoolean(
      environment[SITEONE_VARIABLE_NAMES.autoAudit],
      DEFAULT_SITEONE_CONFIG.autoAudit,
    ),
    refreshAfterDays: readInteger(
      environment[SITEONE_VARIABLE_NAMES.refreshAfterDays],
      {
        fallback: DEFAULT_SITEONE_CONFIG.refreshAfterDays,
        min: 0,
      },
    ),
    refreshesPerDay: readInteger(
      environment[SITEONE_VARIABLE_NAMES.refreshesPerDay],
      { fallback: DEFAULT_SITEONE_CONFIG.refreshesPerDay, min: 1 },
    ),
    busyStartAttempts: readInteger(
      environment[SITEONE_VARIABLE_NAMES.busyStartAttempts],
      { fallback: DEFAULT_SITEONE_CONFIG.busyStartAttempts, min: 1 },
    ),
    crawlTimeLimitMinutes: readInteger(
      environment[SITEONE_VARIABLE_NAMES.crawlTimeLimitMinutes],
      { fallback: DEFAULT_SITEONE_CONFIG.crawlTimeLimitMinutes, min: 1 },
    ),
  };
};
