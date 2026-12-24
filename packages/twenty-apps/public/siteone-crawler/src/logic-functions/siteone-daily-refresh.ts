import { defineLogicFunction } from 'twenty-sdk/define';

import { LOGIC_FUNCTION_IDS } from 'src/constants/universal-identifiers';
import { drainQueuedAudits, markCompaniesQueued } from 'src/jobs/audit-jobs';
import {
  type CompanyRecord,
  listRecords,
  quoteFilterValue,
  updateAuditRecord,
  updateCompanies,
} from 'src/utils/crm-client';
import { getSiteOneConfig } from 'src/utils/siteone-config';

const DAY_MS = 24 * 60 * 60 * 1000;
// Only started work can be stuck: a QUEUED company may wait days behind a paced backlog.
const STUCK_AFTER_MS = DAY_MS;
const STUCK_MESSAGE = 'The crawl did not finish. Run it again.';

const releaseStuckAudits = async (now: Date): Promise<number> => {
  const cutoff = new Date(now.getTime() - STUCK_AFTER_MS).toISOString();
  const stuck = await listRecords<CompanyRecord>('companies', {
    filter: `and(siteoneStatus[eq]:"RUNNING",updatedAt[lt]:${quoteFilterValue(cutoff)})`,
    maxRecords: 1_000,
  });

  await updateCompanies(
    stuck.map((company) => company.id),
    {
      siteoneStatus: 'FAILED',
      siteoneError: STUCK_MESSAGE,
    },
  );

  const stuckAudits = await listRecords<{ id: string }>('siteoneAudits', {
    filter: `and(status[eq]:"RUNNING",startedAt[lt]:${quoteFilterValue(cutoff)})`,
    maxRecords: 1_000,
  });

  for (const audit of stuckAudits) {
    await updateAuditRecord(audit.id, {
      status: 'FAILED',
      errorMessage: STUCK_MESSAGE,
      completedAt: now.toISOString(),
    });
  }

  return stuck.length;
};

const refreshStaleAudits = async (now: Date): Promise<number> => {
  const { refreshAfterDays, refreshesPerDay } = getSiteOneConfig();

  if (refreshAfterDays === 0) {
    return 0;
  }

  const cutoff = new Date(
    now.getTime() - refreshAfterDays * DAY_MS,
  ).toISOString();
  const stale = await listRecords<CompanyRecord>('companies', {
    filter: `and(siteoneStatus[eq]:"COMPLETED",siteoneCrawledAt[lt]:${quoteFilterValue(cutoff)})`,
    orderBy: 'siteoneCrawledAt[AscNullsFirst]',
    maxRecords: refreshesPerDay,
  });

  const queued = await markCompaniesQueued(stale.map((company) => company.id));

  if (queued > 0) {
    await drainQueuedAudits().catch((error) => {
      console.error('SiteOne: could not drain refreshed audits', error);
    });
  }

  return queued;
};

const handler = async () => {
  const now = new Date();
  const released = await releaseStuckAudits(now);
  const refreshed = await refreshStaleAudits(now);

  return { released, refreshed };
};

export default defineLogicFunction({
  universalIdentifier: LOGIC_FUNCTION_IDS.dailyRefresh,
  name: 'siteone_daily_refresh',
  description:
    'Re-audits companies whose last SiteOne crawl is older than the refresh interval and releases stuck audits.',
  timeoutSeconds: 120,
  cronTriggerSettings: {
    pattern: '0 2 * * *',
    spreadMs: 2 * 60 * 60 * 1000,
  },
  handler,
});
