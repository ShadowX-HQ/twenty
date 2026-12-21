import { markCompaniesQueued } from 'src/enrichment/enrich-company';
import { enqueueBackgroundJobs } from 'src/jobs/background-jobs';
import { getFirecrawlRequestsPerMinute } from 'src/utils/automation-settings';

const MAX_COMPANIES_MARKED_QUEUED = 50;

export const queueCompanyEnrichment = async (
  companyIds: string[],
  options: { isAutomatic?: boolean; delayMs?: number } = {},
): Promise<number> => {
  const uniqueCompanyIds = [...new Set(companyIds)];

  if (uniqueCompanyIds.length === 0) {
    return 0;
  }

  // Marking every row costs one request each, so large selections only show progress once each run starts.
  if (uniqueCompanyIds.length <= MAX_COMPANIES_MARKED_QUEUED) {
    await markCompaniesQueued(uniqueCompanyIds);
  }

  return enqueueBackgroundJobs(
    uniqueCompanyIds.map((companyId) => ({
      action: 'enrich' as const,
      companyId,
    })),
    {
      delayMs: options.delayMs,
      maxPerMinute: getFirecrawlRequestsPerMinute(),
    },
  );
};
