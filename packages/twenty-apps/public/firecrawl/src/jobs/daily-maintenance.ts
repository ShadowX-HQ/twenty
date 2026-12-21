import { isNonEmptyString } from '@sniptt/guards';
import { kv } from 'twenty-sdk/logic-function';

import { markCompaniesQueued } from 'src/enrichment/enrich-company';
import { enqueueBackgroundJobs } from 'src/jobs/background-jobs';
import { NEWS_SCAN_KEY_PREFIX } from 'src/monitoring/company-news';
import { startPageChecks } from 'src/monitoring/page-checks';
import {
  getAutomationSettings,
  getFirecrawlLimit,
  getFirecrawlRequestsPerMinute,
  getRefreshIntervalDays,
} from 'src/utils/automation-settings';
import {
  listActiveTrackedPages,
  listDueTrackedPages,
  listRecords,
  quoteFilterValue,
  type TwentyCompanyRecord,
  updateCompany,
} from 'src/utils/crm-client';
import { toErrorMessage } from 'src/utils/run-budget';

const DAY_MS = 24 * 60 * 60 * 1000;
const NEWS_SCAN_INTERVAL_MS = 7 * DAY_MS;
const STUCK_ENRICHMENT_MS = 2 * 60 * 60 * 1000;

const refreshStaleCompanies = async (now: Date): Promise<number> => {
  const refreshIntervalDays = getRefreshIntervalDays();

  if (refreshIntervalDays === 0) {
    return 0;
  }

  const cutoff = new Date(
    now.getTime() - refreshIntervalDays * DAY_MS,
  ).toISOString();
  const companies = await listRecords<TwentyCompanyRecord>('companies', {
    // A company that failed recently waits a full interval, so broken sites cannot take every daily slot.
    filter: `and(firecrawlLastScrapedAt[lt]:${quoteFilterValue(cutoff)},domainName.primaryLinkUrl[neq]:"",or(firecrawlEnrichmentStatus[is]:NULL,firecrawlEnrichmentStatus[neq]:"FAILED",updatedAt[lt]:${quoteFilterValue(cutoff)}))`,
    orderBy: 'firecrawlLastScrapedAt[AscNullsLast]',
    maxRecords: getFirecrawlLimit('refreshesPerDay'),
  });
  const companyIds = companies
    .filter((company) => isNonEmptyString(company.domainName?.primaryLinkUrl))
    .map((company) => company.id);

  await markCompaniesQueued(companyIds);

  return enqueueBackgroundJobs(
    companyIds.map((companyId) => ({ action: 'enrich' as const, companyId })),
    { maxPerMinute: getFirecrawlRequestsPerMinute() },
  );
};

const checkDuePages = async (now: Date, workspaceId?: string) => {
  const pages = await listDueTrackedPages(
    now,
    getFirecrawlLimit('pageChecksPerDay'),
  );

  if (pages.length === 0) {
    return { started: 0, jobIds: [] as string[], errors: [] as string[] };
  }

  return startPageChecks({ pages, workspaceId });
};

const scanNewsForWatchedCompanies = async (now: Date): Promise<number> => {
  if (!getAutomationSettings().newsMonitoring) {
    return 0;
  }

  const activePages = await listActiveTrackedPages(Number.MAX_SAFE_INTEGER);
  const companyIds = [
    ...new Set(
      activePages.map((page) => page.companyId).filter(isNonEmptyString),
    ),
  ];
  const newsScansPerDay = getFirecrawlLimit('newsScansPerDay');
  const dueCompanyIds: string[] = [];

  for (const companyId of companyIds) {
    if (dueCompanyIds.length >= newsScansPerDay) {
      break;
    }

    const lastScan = await kv
      .get<string>(`${NEWS_SCAN_KEY_PREFIX}${companyId}`)
      .catch(() => null);

    if (
      !lastScan ||
      now.getTime() - new Date(lastScan).getTime() >= NEWS_SCAN_INTERVAL_MS
    ) {
      dueCompanyIds.push(companyId);
    }
  }

  return enqueueBackgroundJobs(
    dueCompanyIds.map((companyId) => ({
      action: 'scan-news' as const,
      companyId,
    })),
    { maxPerMinute: getFirecrawlRequestsPerMinute() },
  );
};

// A run killed by a deploy or timeout would otherwise show "Running" forever.
// QUEUED is left alone: it may wait days behind a paced backlog.
const releaseStuckEnrichments = async (now: Date): Promise<number> => {
  const cutoff = new Date(now.getTime() - STUCK_ENRICHMENT_MS).toISOString();
  const stuck = await listRecords<TwentyCompanyRecord>('companies', {
    filter: `and(firecrawlEnrichmentStatus[eq]:"RUNNING",updatedAt[lt]:${quoteFilterValue(cutoff)})`,
    maxRecords: 500,
  });

  for (const company of stuck) {
    await updateCompany(company.id, {
      firecrawlEnrichmentStatus: 'FAILED',
      firecrawlEnrichmentError:
        'The enrichment run did not finish. Refresh to try again.',
    }).catch(() => undefined);
  }

  return stuck.length;
};

const runStep = async <TResult>(step: () => Promise<TResult>) => {
  try {
    return await step();
  } catch (error) {
    return { error: toErrorMessage(error) };
  }
};

export const runDailyMaintenance = async ({
  workspaceId,
}: {
  workspaceId?: string;
}) => {
  const now = new Date();

  return {
    releasedStuckEnrichments: await runStep(() => releaseStuckEnrichments(now)),
    refreshesQueued: await runStep(() => refreshStaleCompanies(now)),
    pageChecks: await runStep(() => checkDuePages(now, workspaceId)),
    newsScansQueued: await runStep(() => scanNewsForWatchedCompanies(now)),
  };
};
