import { enqueueJobs, kv } from 'twenty-sdk/logic-function';

import { auditCompany, toErrorMessage } from 'src/audit/audit-company';
import { LOGIC_FUNCTION_IDS } from 'src/constants/universal-identifiers';
import {
  type CompanySelectionFilter,
  listCompanyIdsPage,
} from 'src/utils/company-selection';
import {
  type CompanyRecord,
  listRecords,
  quoteFilterValue,
  updateCompanies,
  updateCompany,
} from 'src/utils/crm-client';
import { getLighthouseConfig } from 'src/utils/lighthouse-config';

export type AuditJobPayload =
  | { action: 'audit'; companyId: string; attempt?: number }
  | { action: 'audit-page'; filter: CompanySelectionFilter; after?: string };

type QueueDispatchEntry = { id: string; dispatchedAt: number };
type QueueDispatchLease = { entries: QueueDispatchEntry[] };

const MAX_JOBS_PER_CALL = 200;
const MIN_BUFFERED_JOBS = 20;
const BUFFER_MINUTES = 15;
const ID_FILTER_CHUNK_SIZE = 50;
const DISPATCH_LEASE_KEY = 'lighthouse:queued-dispatch-lease';
const DISPATCH_LEASE_MS = 60 * 60_000;
const PAGE_JOB_RETRY_LIMIT = 2;
const RETRY_DELAY_MS = 5 * 60_000;

const chunk = <TItem>(items: TItem[], size: number): TItem[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, index) =>
    items.slice(index * size, index * size + size),
  );

const getQueueBufferSize = (auditsPerMinute: number): number =>
  auditsPerMinute > 0
    ? Math.min(
        Math.max(auditsPerMinute * BUFFER_MINUTES, MIN_BUFFERED_JOBS),
        MAX_JOBS_PER_CALL,
      )
    : MAX_JOBS_PER_CALL;

const getStillQueuedIds = async (companyIds: string[]): Promise<Set<string>> => {
  const stillQueued = new Set<string>();

  for (const idsChunk of chunk(companyIds, ID_FILTER_CHUNK_SIZE)) {
    const records = await listRecords<CompanyRecord>('companies', {
      filter: `and(lighthouseStatus[eq]:"QUEUED",id[in]:[${idsChunk.map(quoteFilterValue).join(',')}])`,
      maxRecords: idsChunk.length,
    });

    for (const record of records) {
      stillQueued.add(record.id);
    }
  }

  return stillQueued;
};

const enqueueAuditIds = async (
  companyIds: string[],
  auditsPerMinute: number,
): Promise<void> => {
  await enqueueJobs({
    logicFunctionUniversalIdentifier: LOGIC_FUNCTION_IDS.processJob,
    jobs: companyIds.map((companyId) => ({
      payload: { action: 'audit', companyId },
    })),
    ...(auditsPerMinute > 0
      ? { limiter: { max: auditsPerMinute, durationMs: 60_000 } }
      : {}),
  });
};

export const markCompaniesQueued = async (
  companyIds: string[],
): Promise<number> => {
  const uniqueCompanyIds = [...new Set(companyIds)];

  for (const companyIdsChunk of chunk(uniqueCompanyIds, MAX_JOBS_PER_CALL)) {
    await updateCompanies(companyIdsChunk, {
      lighthouseStatus: 'QUEUED',
      lighthouseError: null,
    });
  }

  return uniqueCompanyIds.length;
};

export const queueCompanyAudits = async (
  companyIds: string[],
): Promise<number> => {
  const uniqueCompanyIds = [...new Set(companyIds)];
  const { auditsPerMinute } = getLighthouseConfig();

  for (const companyIdsChunk of chunk(uniqueCompanyIds, MAX_JOBS_PER_CALL)) {
    // Mark first: a job that starts right away must not be overwritten by QUEUED.
    await updateCompanies(companyIdsChunk, {
      lighthouseStatus: 'QUEUED',
      lighthouseError: null,
    });

    try {
      await enqueueAuditIds(companyIdsChunk, auditsPerMinute);
    } catch (error) {
      await updateCompanies(companyIdsChunk, {
        lighthouseStatus: 'FAILED',
        lighthouseError: `The audit could not be queued: ${toErrorMessage(error)}`,
      }).catch(() => undefined);

      throw error;
    }
  }

  return uniqueCompanyIds.length;
};

// Keeps only a bounded window of QUEUED companies in Redis so large backfills live in Postgres.
export const drainQueuedAudits = async ({
  now = Date.now(),
}: {
  now?: number;
} = {}): Promise<{ dispatched: number; inFlight: number }> => {
  const { auditsPerMinute } = getLighthouseConfig();
  const bufferSize = getQueueBufferSize(auditsPerMinute);
  const lease = await kv
    .get<QueueDispatchLease>(DISPATCH_LEASE_KEY)
    .catch(() => null);
  const freshEntries = (lease?.entries ?? []).filter(
    (entry) => now - entry.dispatchedAt < DISPATCH_LEASE_MS,
  );
  const stillQueued =
    freshEntries.length > 0
      ? await getStillQueuedIds(freshEntries.map((entry) => entry.id))
      : new Set<string>();
  const activeEntries = freshEntries.filter((entry) =>
    stillQueued.has(entry.id),
  );
  const activeIds = new Set(activeEntries.map((entry) => entry.id));
  const openSlots = bufferSize - activeEntries.length;

  if (openSlots <= 0) {
    await kv.set(DISPATCH_LEASE_KEY, { entries: activeEntries });

    return { dispatched: 0, inFlight: activeEntries.length };
  }

  const queued = await listRecords<CompanyRecord>('companies', {
    filter: 'lighthouseStatus[eq]:"QUEUED"',
    orderBy: 'updatedAt[AscNullsFirst]',
    maxRecords: openSlots + activeEntries.length,
  });
  const candidateIds = queued
    .map((company) => company.id)
    .filter((id) => !activeIds.has(id))
    .slice(0, openSlots);

  if (candidateIds.length === 0) {
    await kv.set(DISPATCH_LEASE_KEY, { entries: activeEntries });

    return { dispatched: 0, inFlight: activeEntries.length };
  }

  const nextEntries: QueueDispatchEntry[] = [
    ...activeEntries,
    ...candidateIds.map((id) => ({ id, dispatchedAt: now })),
  ];

  // Record lease before enqueueing so overlapping drain runs do not double-dispatch.
  await kv.set(DISPATCH_LEASE_KEY, { entries: nextEntries });

  try {
    await enqueueAuditIds(candidateIds, auditsPerMinute);
  } catch (error) {
    await kv
      .set(DISPATCH_LEASE_KEY, { entries: activeEntries })
      .catch(() => undefined);

    throw error;
  }

  return { dispatched: candidateIds.length, inFlight: nextEntries.length };
};

export const queueAuditPage = async (
  filter: CompanySelectionFilter,
  after?: string,
): Promise<void> => {
  await enqueueJobs({
    logicFunctionUniversalIdentifier: LOGIC_FUNCTION_IDS.processJob,
    jobs: [{ payload: { action: 'audit-page', filter, after } }],
    retryLimit: PAGE_JOB_RETRY_LIMIT,
  });
};

export const processAuditJob = async ({
  companyId,
  attempt = 1,
}: {
  companyId: string;
  attempt?: number;
}) => {
  const result = await auditCompany({
    companyId,
    canRetry: attempt < getLighthouseConfig().auditAttempts,
  });

  if (result.success) {
    return { outcome: 'audited', message: result.message };
  }

  if (!result.willRetry) {
    return { outcome: 'audit-failed', message: result.message };
  }

  try {
    await enqueueJobs({
      logicFunctionUniversalIdentifier: LOGIC_FUNCTION_IDS.processJob,
      jobs: [{ payload: { action: 'audit', companyId, attempt: attempt + 1 } }],
      delayMs: RETRY_DELAY_MS * attempt,
    });

    return { outcome: 'audit-retry-queued', message: result.message, attempt };
  } catch (error) {
    const message = `${result.message} The retry could not be queued: ${toErrorMessage(error)}`;

    await updateCompany(companyId, {
      lighthouseStatus: 'FAILED',
      lighthouseError: message,
    }).catch(() => undefined);

    return { outcome: 'audit-failed', message };
  }
};

// One page per run. Only listing and queueing the next page may throw, so a retry never queues the next page twice.
export const processAuditPage = async ({
  filter,
  after,
}: {
  filter: CompanySelectionFilter;
  after?: string;
}) => {
  const { companyIds, nextCursor } = await listCompanyIdsPage(filter, after);

  if (nextCursor) {
    await queueAuditPage(filter, nextCursor);
  }

  try {
    const queued = await markCompaniesQueued(companyIds);

    if (!after) {
      await drainQueuedAudits().catch((error) => {
        console.error('Lighthouse: could not drain queued audits', error);
      });
    }

    return { outcome: 'audit-page-queued', queued, nextCursor };
  } catch (error) {
    console.error(
      `Lighthouse: could not queue a page of ${companyIds.length} companies`,
      error,
    );

    return { outcome: 'audit-page-failed', queued: 0, nextCursor };
  }
};
