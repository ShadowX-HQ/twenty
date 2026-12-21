import {
  type BackgroundJobPayload,
  enqueueBackgroundJobs,
} from 'src/jobs/background-jobs';
import { queueCompanyEnrichment } from 'src/jobs/queue-enrichment';
import { getFirecrawlRequestsPerMinute } from 'src/utils/automation-settings';
import {
  type CompanySelectionFilter,
  listCompanyIdsPage,
} from 'src/utils/company-selection';

export type CompanyOperation = 'enrich' | 'watch' | 'unwatch';

const PAGE_JOB_RETRY_LIMIT = 2;

export const enqueueCompanyOperationPage = (
  payload: Omit<
    Extract<BackgroundJobPayload, { action: 'company-operation-page' }>,
    'action'
  >,
) =>
  enqueueBackgroundJobs([{ action: 'company-operation-page', ...payload }], {
    retryLimit: PAGE_JOB_RETRY_LIMIT,
  });

export const queueCompanyOperation = async (
  operation: CompanyOperation,
  companyIds: string[],
): Promise<number> => {
  if (operation === 'enrich') {
    return queueCompanyEnrichment(companyIds);
  }

  return enqueueBackgroundJobs(
    companyIds.map((companyId) => ({
      action: 'watch' as const,
      companyId,
      watch: operation === 'watch',
    })),
    {
      maxPerMinute:
        operation === 'watch' ? getFirecrawlRequestsPerMinute() : 0,
    },
  );
};

// One page per run, then the job queues itself for the next page, so selections of any size fit the run timeout.
export const queueCompanyOperationPage = async ({
  operation,
  filter,
  after,
}: {
  operation: CompanyOperation;
  filter: CompanySelectionFilter;
  after?: string;
}) => {
  const { companyIds, nextCursor } = await listCompanyIdsPage(filter, after);

  // The next page is queued before this page's work so a retry never runs a page's work twice.
  if (nextCursor) {
    await enqueueCompanyOperationPage({
      operation,
      filter,
      after: nextCursor,
    });
  }

  try {
    const queued = await queueCompanyOperation(operation, companyIds);

    return { outcome: 'company-operation-page-queued', queued, nextCursor };
  } catch (error) {
    console.error(
      `Firecrawl ${operation}: could not queue a page of ${companyIds.length} companies`,
      error,
    );

    return { outcome: 'company-operation-page-failed', queued: 0, nextCursor };
  }
};
