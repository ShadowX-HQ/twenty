import { isNonEmptyString } from '@sniptt/guards';

export const PDL_BATCHES_PER_MINUTE_ENV_VAR_NAME = 'PDL_BATCHES_PER_MINUTE';

export const DEFAULT_PDL_BATCHES_PER_MINUTE = 10;

export const PDL_PACING_PRESETS = [
  {
    value: 'slow',
    label: 'Slow (3/min)',
    rate: 3,
    description: 'Up to 300 records/min. Gentle on lower-tier API limits.',
  },
  {
    value: 'balanced',
    label: 'Balanced (10/min)',
    rate: 10,
    description: 'Recommended default (up to 1,000 records/min).',
  },
  {
    value: 'fast',
    label: 'Fast (30/min)',
    rate: 30,
    description: 'Up to 3,000 records/min for high-quota plans.',
  },
] as const;

export const getConfiguredBatchesPerMinute = (): number => {
  const raw = process.env[PDL_BATCHES_PER_MINUTE_ENV_VAR_NAME]?.trim();
  const parsed = isNonEmptyString(raw) ? Number(raw) : Number.NaN;

  return Number.isFinite(parsed)
    ? Math.max(Math.round(parsed), 0)
    : DEFAULT_PDL_BATCHES_PER_MINUTE;
};
