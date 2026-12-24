import { defineLogicFunction } from 'twenty-sdk/define';

import { LOGIC_FUNCTION_IDS } from 'src/constants/universal-identifiers';
import { drainQueuedAudits, markCompaniesQueued } from 'src/jobs/audit-jobs';
import {
  type CompanyRecord,
  listRecords,
  quoteFilterValue,
  updateCompanies,
} from 'src/utils/crm-client';
import { getLighthouseConfig } from 'src/utils/lighthouse-config';

const DAY_MS = 24 * 60 * 60 * 1000;
// Only started work can be stuck: a QUEUED company may wait days behind a paced backlog.
const STUCK_AFTER_MS = DAY_MS;

const releaseStuckAudits = async (now: Date): Promise<number> => {
  const cutoff = new Date(now.getTime() - STUCK_AFTER_MS).toISOString();
  const stuck = await listRecords<CompanyRecord>('companies', {
    filter: `and(lighthouseStatus[eq]:"RUNNING",updatedAt[lt]:${quoteFilterValue(cutoff)})`,
    maxRecords: 1_000,
  });

  await updateCompanies(
    stuck.map((company) => company.id),
    {
      lighthouseStatus: 'FAILED',
      lighthouseError: 'The audit did not finish. Run it again.',
    },
  );

  return stuck.length;
};

const refreshStaleAudits = async (now: Date): Promise<number> => {
  const { refreshAfterDays, refreshesPerDay } = getLighthouseConfig();

  if (refreshAfterDays === 0) {
    return 0;
  }

  const cutoff = new Date(
    now.getTime() - refreshAfterDays * DAY_MS,
  ).toISOString();
  const stale = await listRecords<CompanyRecord>('companies', {
    filter: `and(lighthouseStatus[eq]:"COMPLETED",lighthouseAuditedAt[lt]:${quoteFilterValue(cutoff)})`,
    orderBy: 'lighthouseAuditedAt[AscNullsFirst]',
    maxRecords: refreshesPerDay,
  });

  const queued = await markCompaniesQueued(stale.map((company) => company.id));

  if (queued > 0) {
    await drainQueuedAudits().catch((error) => {
      console.error('Lighthouse: could not drain refreshed audits', error);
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
  name: 'lighthouse_daily_refresh',
  description:
    'Re-audits companies whose last Lighthouse audit is older than the refresh interval and releases stuck audits.',
  timeoutSeconds: 120,
  cronTriggerSettings: {
    pattern: '30 3 * * *',
    spreadMs: 2 * 60 * 60 * 1000,
  },
  handler,
});
