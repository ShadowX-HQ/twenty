import { randomUUID } from 'node:crypto';

import { enqueueJobs, kv } from 'twenty-sdk/logic-function';

import {
  failAudit,
  pollCompanyAudit,
  startCompanyAudit,
  toErrorMessage,
} from 'src/audit/audit-company';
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
import {
  createSiteOneClient,
  type SiteOneClient,
} from 'src/utils/siteone-client';
import { getSiteOneConfig } from 'src/utils/siteone-config';

export type AuditJobPayload =
  | { action: 'start'; companyId: string; attempt?: number }
  | {
      action: 'poll';
      companyId: string;
      auditId: string;
      crawlId: string;
      attempt: number;
    }
  | { action: 'audit-page'; filter: CompanySelectionFilter; after?: string };

type QueueDispatchEntry = { id: string; expiresAt: number };
type QueueDispatchLease = { entries: QueueDispatchEntry[] };
type QueueDispatchLock = { token: string; expiresAt: number };

const MAX_JOBS_PER_CALL = 200;
const MIN_BUFFERED_JOBS = 20;
const MAX_BUFFERED_JOBS = 400;
const BUFFER_MINUTES = 15;
const ID_FILTER_CHUNK_SIZE = 50;
const DISPATCH_LEASE_KEY = 'siteone:queued-dispatch-lease';
const DISPATCH_LOCK_KEY = 'siteone:queued-dispatch-lock';
const DISPATCH_LEASE_MS = 60 * 60_000;
const DISPATCH_LOCK_TTL_MS = 2 * 60_000;
const PAGE_JOB_RETRY_LIMIT = 2;
const FIRST_POLL_DELAY_MS = 30_000;
const POLL_DELAY_MS = 60_000;
// The service caps a crawl at 20 minutes, but crawls can wait in its queue first.
const BUSY_RETRY_DELAY_MS = 10 * 60_000;

const chunk = <TItem>(items: TItem[], size: number): TItem[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, index) =>
    items.slice(index * size, index * size + size),
  );

const getQueueBufferSize = (crawlsPerMinute: number): number =>
  crawlsPerMinute > 0
    ? Math.min(
        Math.max(crawlsPerMinute * BUFFER_MINUTES, MIN_BUFFERED_JOBS),
        MAX_BUFFERED_JOBS,
      )
    : MAX_BUFFERED_JOBS;

const mergeLeaseEntries = (
  entries: QueueDispatchEntry[],
  companyIds: string[],
  expiresAt: number,
  now: number,
): QueueDispatchEntry[] => {
  const byId = new Map<string, number>();

  for (const entry of entries) {
    if (entry.expiresAt > now) {
      byId.set(entry.id, entry.expiresAt);
    }
  }

  for (const id of companyIds) {
    byId.set(id, Math.max(byId.get(id) ?? 0, expiresAt));
  }

  return [...byId.entries()].map(([id, entryExpiresAt]) => ({
    id,
    expiresAt: entryExpiresAt,
  }));
};

const recordDispatchedIds = async (
  companyIds: string[],
  expiresAt: number,
  now = Date.now(),
): Promise<void> => {
  if (companyIds.length === 0) {
    return;
  }

  const lease = await kv.get<QueueDispatchLease>(DISPATCH_LEASE_KEY);
  const entries = mergeLeaseEntries(
    lease?.entries ?? [],
    companyIds,
    expiresAt,
    now,
  );

  await kv.set(DISPATCH_LEASE_KEY, { entries });
};

const removeDispatchedIds = async (companyIds: string[]): Promise<void> => {
  if (companyIds.length === 0) {
    return;
  }

  const removed = new Set(companyIds);
  const lease = await kv.get<QueueDispatchLease>(DISPATCH_LEASE_KEY);

  await kv.set(DISPATCH_LEASE_KEY, {
    entries: (lease?.entries ?? []).filter((entry) => !removed.has(entry.id)),
  });
};

// Best-effort lock because the SDK KV store has no compare-and-swap operation.
const acquireDrainLock = async (now: number): Promise<string | null> => {
  const existing = await kv.get<QueueDispatchLock>(DISPATCH_LOCK_KEY);

  if (existing && existing.expiresAt > now) {
    return null;
  }

  const token = randomUUID();

  await kv.set(DISPATCH_LOCK_KEY, {
    token,
    expiresAt: now + DISPATCH_LOCK_TTL_MS,
  });

  const confirmed = await kv.get<QueueDispatchLock>(DISPATCH_LOCK_KEY);

  return confirmed?.token === token ? token : null;
};

const releaseDrainLock = async (token: string): Promise<void> => {
  const current = await kv
    .get<QueueDispatchLock>(DISPATCH_LOCK_KEY)
    .catch(() => null);

  if (current?.token === token) {
    await kv.delete(DISPATCH_LOCK_KEY).catch(() => undefined);
  }
};

const getStillQueuedIds = async (companyIds: string[]): Promise<Set<string>> => {
  const stillQueued = new Set<string>();

  for (const idsChunk of chunk(companyIds, ID_FILTER_CHUNK_SIZE)) {
    const records = await listRecords<CompanyRecord>('companies', {
      filter: `and(siteoneStatus[eq]:"QUEUED",id[in]:[${idsChunk.map(quoteFilterValue).join(',')}])`,
      maxRecords: idsChunk.length,
    });

    for (const record of records) {
      stillQueued.add(record.id);
    }
  }

  return stillQueued;
};

const enqueueStartIds = async (
  companyIds: string[],
  crawlsPerMinute: number,
): Promise<void> => {
  await enqueueJobs({
    logicFunctionUniversalIdentifier: LOGIC_FUNCTION_IDS.processJob,
    jobs: companyIds.map((companyId) => ({
      payload: { action: 'start', companyId },
    })),
    ...(crawlsPerMinute > 0
      ? { limiter: { max: crawlsPerMinute, durationMs: 60_000 } }
      : {}),
  });
};

const enqueueOne = (payload: AuditJobPayload, delayMs?: number) =>
  enqueueJobs({
    logicFunctionUniversalIdentifier: LOGIC_FUNCTION_IDS.processJob,
    jobs: [{ payload }],
    delayMs,
  });

type PollJobPayload = Omit<
  Extract<AuditJobPayload, { action: 'poll' }>,
  'action'
>;

// A crawl nobody polls would leave the company RUNNING, so a failed hand-off cancels it instead.
const queuePollOrFail = async ({
  poll,
  delayMs,
  client,
}: {
  poll: PollJobPayload;
  delayMs: number;
  client: SiteOneClient;
}): Promise<string | null> => {
  try {
    await enqueueOne({ action: 'poll', ...poll }, delayMs);

    return null;
  } catch (error) {
    const message = `The crawl could not be tracked: ${toErrorMessage(error)}`;

    await client.deleteCrawl(poll.crawlId).catch(() => undefined);
    await failAudit({
      companyId: poll.companyId,
      auditId: poll.auditId,
      message,
    });

    return message;
  }
};

export const markCompaniesQueued = async (
  companyIds: string[],
): Promise<number> => {
  const uniqueCompanyIds = [...new Set(companyIds)];

  for (const companyIdsChunk of chunk(uniqueCompanyIds, MAX_JOBS_PER_CALL)) {
    await updateCompanies(companyIdsChunk, {
      siteoneStatus: 'QUEUED',
      siteoneError: null,
    });
  }

  return uniqueCompanyIds.length;
};

export const queueCompanyAudits = async (
  companyIds: string[],
): Promise<number> => {
  const uniqueCompanyIds = [...new Set(companyIds)];
  const { crawlsPerMinute } = getSiteOneConfig();

  for (const companyIdsChunk of chunk(uniqueCompanyIds, MAX_JOBS_PER_CALL)) {
    // Mark first: a job that starts right away must not be overwritten by QUEUED.
    await updateCompanies(companyIdsChunk, {
      siteoneStatus: 'QUEUED',
      siteoneError: null,
    });
    const now = Date.now();

    await recordDispatchedIds(
      companyIdsChunk,
      now + DISPATCH_LEASE_MS,
      now,
    ).catch((error) => {
      console.error('SiteOne: could not record dispatch lease', error);
    });

    try {
      await enqueueStartIds(companyIdsChunk, crawlsPerMinute);
    } catch (error) {
      await removeDispatchedIds(companyIdsChunk).catch(() => undefined);
      await updateCompanies(companyIdsChunk, {
        siteoneStatus: 'FAILED',
        siteoneError: `The crawl could not be queued: ${toErrorMessage(error)}`,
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
  const lockToken = await acquireDrainLock(now);

  if (!lockToken) {
    return { dispatched: 0, inFlight: 0 };
  }

  try {
    const { crawlsPerMinute } = getSiteOneConfig();
    const bufferSize = getQueueBufferSize(crawlsPerMinute);
    const lease = await kv.get<QueueDispatchLease>(DISPATCH_LEASE_KEY);
    const freshEntries = (lease?.entries ?? []).filter(
      (entry) => entry.expiresAt > now,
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
      filter: 'siteoneStatus[eq]:"QUEUED"',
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

    const expiresAt = now + DISPATCH_LEASE_MS;
    const dispatchedIds: string[] = [];

    for (const idsChunk of chunk(candidateIds, MAX_JOBS_PER_CALL)) {
      const entriesBeforeChunk = mergeLeaseEntries(
        activeEntries,
        dispatchedIds,
        expiresAt,
        now,
      );

      await kv.set(DISPATCH_LEASE_KEY, {
        entries: mergeLeaseEntries(entriesBeforeChunk, idsChunk, expiresAt, now),
      });

      try {
        await enqueueStartIds(idsChunk, crawlsPerMinute);
        dispatchedIds.push(...idsChunk);
      } catch (error) {
        await kv
          .set(DISPATCH_LEASE_KEY, { entries: entriesBeforeChunk })
          .catch(() => undefined);

        throw error;
      }
    }

    return {
      dispatched: dispatchedIds.length,
      inFlight: activeEntries.length + dispatchedIds.length,
    };
  } finally {
    await releaseDrainLock(lockToken);
  }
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

export const processStartJob = async ({
  companyId,
  attempt = 1,
}: {
  companyId: string;
  attempt?: number;
}) => {
  const config = getSiteOneConfig();
  const client = createSiteOneClient(config);
  const outcome = await startCompanyAudit({ companyId, config, client });

  switch (outcome.kind) {
    case 'started': {
      const queueError = await queuePollOrFail({
        poll: {
          companyId,
          auditId: outcome.auditId,
          crawlId: outcome.crawlId,
          attempt: 1,
        },
        delayMs: FIRST_POLL_DELAY_MS,
        client,
      });

      return queueError
        ? { outcome: 'start-failed', message: queueError }
        : { outcome: 'crawl-started', crawlId: outcome.crawlId };
    }
    case 'busy':
      if (attempt >= config.busyStartAttempts) {
        await updateCompany(companyId, {
          siteoneStatus: 'FAILED',
          siteoneError: outcome.message,
        });

        return { outcome: 'start-failed', message: outcome.message };
      }

      {
        const now = Date.now();

        await recordDispatchedIds(
          [companyId],
          now + BUSY_RETRY_DELAY_MS + 30 * 60_000,
          now,
        ).catch((error) => {
          console.error('SiteOne: could not extend busy retry lease', error);
        });
      }

      try {
        await enqueueOne(
          { action: 'start', companyId, attempt: attempt + 1 },
          BUSY_RETRY_DELAY_MS,
        );
      } catch (error) {
        await removeDispatchedIds([companyId]).catch(() => undefined);
        throw error;
      }

      return { outcome: 'service-busy', attempt };
    case 'failed':
      return { outcome: 'start-failed', message: outcome.message };
  }
};

export const processPollJob = async ({
  companyId,
  auditId,
  crawlId,
  attempt,
}: {
  companyId: string;
  auditId: string;
  crawlId: string;
  attempt: number;
}) => {
  const config = getSiteOneConfig();
  const client = createSiteOneClient(config);
  const outcome = await pollCompanyAudit({
    companyId,
    auditId,
    crawlId,
    client,
  });

  if (outcome.kind !== 'pending') {
    return {
      outcome:
        outcome.kind === 'completed' ? 'crawl-completed' : 'crawl-failed',
      ...(outcome.kind === 'failed' ? { message: outcome.message } : {}),
    };
  }

  if (attempt * POLL_DELAY_MS >= config.crawlTimeLimitMinutes * 60_000) {
    const message = 'The crawl did not finish in time. Run the audit again.';

    await client.deleteCrawl(crawlId).catch(() => undefined);
    await failAudit({ companyId, auditId, message });

    return { outcome: 'crawl-timed-out' };
  }

  const queueError = await queuePollOrFail({
    poll: { companyId, auditId, crawlId, attempt: attempt + 1 },
    delayMs: POLL_DELAY_MS,
    client,
  });

  return queueError
    ? { outcome: 'crawl-failed', message: queueError }
    : { outcome: 'crawl-pending', status: outcome.status, attempt };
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
        console.error('SiteOne: could not drain queued audits', error);
      });
    }

    return { outcome: 'audit-page-queued', queued, nextCursor };
  } catch (error) {
    console.error(
      `SiteOne: could not queue a page of ${companyIds.length} companies`,
      error,
    );

    return { outcome: 'audit-page-failed', queued: 0, nextCursor };
  }
};
