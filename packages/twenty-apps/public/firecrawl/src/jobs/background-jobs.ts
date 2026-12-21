import { enqueueJobs } from 'twenty-sdk/logic-function';

import { LOGIC_FUNCTION_IDS } from 'src/constants/universal-identifiers';
import { type CompanyOperation } from 'src/jobs/company-operations';
import { type CompanySelectionFilter } from 'src/utils/company-selection';

export type BackgroundJobPayload =
  | { action: 'enrich'; companyId: string }
  | { action: 'check-pages'; trackedPageIds: string[] }
  | { action: 'scan-news'; companyId: string }
  | { action: 'watch'; companyId: string; watch: boolean }
  | {
      action: 'company-operation-page';
      operation: CompanyOperation;
      filter: CompanySelectionFilter;
      after?: string;
    }
  | { action: 'poll'; jobId: string; attempt: number }
  | { action: 'webhook'; jobId: string; eventType?: string; token?: string };

const MAX_PAYLOADS_PER_CALL = 100;

export const enqueueBackgroundJobs = async (
  payloads: BackgroundJobPayload[],
  options: {
    delayMs?: number;
    maxPerMinute?: number;
    retryLimit?: number;
  } = {},
): Promise<number> => {
  if (payloads.length === 0) {
    return 0;
  }

  const delayMs = options.delayMs ?? 0;
  const maxPerMinute = options.maxPerMinute ?? 0;
  const retryLimit = options.retryLimit ?? 0;

  for (let index = 0; index < payloads.length; index += MAX_PAYLOADS_PER_CALL) {
    await enqueueJobs({
      logicFunctionUniversalIdentifier: LOGIC_FUNCTION_IDS.processFirecrawlJob,
      jobs: payloads
        .slice(index, index + MAX_PAYLOADS_PER_CALL)
        .map((payload) => ({ payload })),
      retryLimit,
      ...(delayMs > 0 ? { delayMs } : {}),
      ...(maxPerMinute > 0
        ? { limiter: { max: maxPerMinute, durationMs: 60_000 } }
        : {}),
    });
  }

  return payloads.length;
};
