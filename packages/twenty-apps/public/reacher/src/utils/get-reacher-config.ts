import { isNonEmptyString } from '@sniptt/guards';

import { REACHER_VARIABLE_NAMES } from 'src/constants/universal-identifiers';
import { type ReacherConfig } from 'src/types/verification.types';

export const DEFAULT_REACHER_CONFIG: ReacherConfig = {
  apiUrl: 'http://reacher:8080',
  apiVersion: 'v1',
  requestTimeoutMs: 60_000,
  requestsPerMinute: 30,
  dailyLimit: 0,
  verifyOnCreate: false,
  verifyOnEmailChange: false,
  backfillEnabled: false,
  reverifyAfterDays: 90,
  freshnessDays: 30,
  recordsPerSweep: 2_000,
};

export const REACHER_PACING_PRESETS = [
  {
    value: 'slow',
    label: 'Slow (15/min)',
    rate: 15,
    description: 'Conservative SMTP pace (1 every 4 seconds).',
  },
  {
    value: 'balanced',
    label: 'Balanced (30/min)',
    rate: 30,
    description: 'Recommended default (1 every 2 seconds).',
  },
  {
    value: 'fast',
    label: 'Fast (60/min)',
    rate: 60,
    description: 'Higher throughput (1 per second) for dedicated instances.',
  },
] as const;

export const MIN_REQUEST_TIMEOUT_MS = 5_000;
// The worker times out at 90 s and still needs room to read and write the record.
export const MAX_REQUEST_TIMEOUT_MS = 80_000;

type Environment = Record<string, string | undefined>;

const readNumber = ({
  rawValue,
  fallback,
  min,
  max = Number.MAX_SAFE_INTEGER,
}: {
  rawValue: string | undefined;
  fallback: number;
  min: number;
  max?: number;
}): number => {
  const parsed = Number(rawValue);

  if (!isNonEmptyString(rawValue?.trim()) || !Number.isFinite(parsed)) {
    return fallback;
  }

  return Math.min(Math.max(Math.round(parsed), min), max);
};

const readBoolean = (rawValue: string | undefined, fallback: boolean) =>
  isNonEmptyString(rawValue) ? rawValue.trim() === 'true' : fallback;

export const normalizeApiUrl = (rawUrl: string | undefined): string => {
  const trimmed = (rawUrl ?? '').trim().replace(/\/+$/, '');

  return isNonEmptyString(trimmed) ? trimmed : DEFAULT_REACHER_CONFIG.apiUrl;
};

export const getReacherConfig = (
  environment: Environment = process.env,
): ReacherConfig => {
  const apiToken = environment[REACHER_VARIABLE_NAMES.apiToken]?.trim();

  return {
    apiUrl: normalizeApiUrl(environment[REACHER_VARIABLE_NAMES.apiUrl]),
    apiToken: isNonEmptyString(apiToken) ? apiToken : undefined,
    apiVersion:
      environment[REACHER_VARIABLE_NAMES.apiVersion]?.trim() === 'v0'
        ? 'v0'
        : 'v1',
    requestTimeoutMs: readNumber({
      rawValue: environment[REACHER_VARIABLE_NAMES.requestTimeoutMs],
      fallback: DEFAULT_REACHER_CONFIG.requestTimeoutMs,
      min: MIN_REQUEST_TIMEOUT_MS,
      max: MAX_REQUEST_TIMEOUT_MS,
    }),
    requestsPerMinute: readNumber({
      rawValue: environment[REACHER_VARIABLE_NAMES.requestsPerMinute],
      fallback: DEFAULT_REACHER_CONFIG.requestsPerMinute,
      min: 0,
    }),
    dailyLimit: readNumber({
      rawValue: environment[REACHER_VARIABLE_NAMES.dailyLimit],
      fallback: DEFAULT_REACHER_CONFIG.dailyLimit,
      min: 0,
    }),
    verifyOnCreate: readBoolean(
      environment[REACHER_VARIABLE_NAMES.verifyOnCreate],
      DEFAULT_REACHER_CONFIG.verifyOnCreate,
    ),
    verifyOnEmailChange: readBoolean(
      environment[REACHER_VARIABLE_NAMES.verifyOnEmailChange],
      DEFAULT_REACHER_CONFIG.verifyOnEmailChange,
    ),
    backfillEnabled: readBoolean(
      environment[REACHER_VARIABLE_NAMES.backfillEnabled],
      DEFAULT_REACHER_CONFIG.backfillEnabled,
    ),
    reverifyAfterDays: readNumber({
      rawValue: environment[REACHER_VARIABLE_NAMES.reverifyAfterDays],
      fallback: DEFAULT_REACHER_CONFIG.reverifyAfterDays,
      min: 0,
    }),
    freshnessDays: readNumber({
      rawValue: environment[REACHER_VARIABLE_NAMES.freshnessDays],
      fallback: DEFAULT_REACHER_CONFIG.freshnessDays,
      min: 0,
    }),
    recordsPerSweep: readNumber({
      rawValue: environment[REACHER_VARIABLE_NAMES.recordsPerSweep],
      fallback: DEFAULT_REACHER_CONFIG.recordsPerSweep,
      min: 1,
    }),
  };
};
