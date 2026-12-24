import { beforeEach, describe, expect, it, vi } from 'vitest';

const enqueueJobs = vi.fn();
const kvStore = new Map<string, unknown>();
const kvGet = vi.fn(async (key: string) => kvStore.get(key) ?? null);
const kvSet = vi.fn(async (key: string, value: unknown) => {
  kvStore.set(key, value);
});
const kvDelete = vi.fn(async (key: string) => kvStore.delete(key));
const listRecords = vi.fn();
const updateCompanies = vi.fn();
const listCompanyIdsPage = vi.fn();

vi.mock('twenty-sdk/logic-function', () => ({
  enqueueJobs: (...args: unknown[]) => enqueueJobs(...args),
  kv: {
    get: (key: string) => kvGet(key),
    set: (key: string, value: unknown) => kvSet(key, value),
    delete: (key: string) => kvDelete(key),
  },
}));

vi.mock('src/utils/crm-client', () => ({
  listRecords: (...args: unknown[]) => listRecords(...args),
  updateCompanies: (...args: unknown[]) => updateCompanies(...args),
  updateCompany: vi.fn(),
  quoteFilterValue: (value: string) => `"${value}"`,
}));

vi.mock('src/utils/company-selection', () => ({
  listCompanyIdsPage: (...args: unknown[]) => listCompanyIdsPage(...args),
}));

import {
  drainQueuedAudits,
  processAuditPage,
  queueCompanyAudits,
} from 'src/jobs/audit-jobs';
import companyCreatedFunction from 'src/logic-functions/lighthouse-audit-on-company-created';
import companyDomainUpdatedFunction from 'src/logic-functions/lighthouse-audit-on-company-domain-updated';

const LEASE_KEY = 'lighthouse:queued-dispatch-lease';
const LOCK_KEY = 'lighthouse:queued-dispatch-lock';

describe('drainQueuedAudits', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    kvStore.clear();
    process.env.LIGHTHOUSE_AUDITS_PER_MINUTE = '2';
    enqueueJobs.mockResolvedValue(undefined);
  });

  it('prunes completed or expired leases and dispatches only open slots', async () => {
    const now = Date.parse('2026-12-25T00:00:00.000Z');

    kvStore.set(LEASE_KEY, {
      entries: [
        { id: 'still-queued', expiresAt: now + 30 * 60_000 },
        { id: 'finished', expiresAt: now + 30 * 60_000 },
        { id: 'expired', expiresAt: now - 1_000 },
      ],
    });
    listRecords
      .mockResolvedValueOnce([{ id: 'still-queued' }])
      .mockResolvedValueOnce([
        { id: 'still-queued' },
        { id: 'new-1' },
        { id: 'new-2' },
      ]);

    const result = await drainQueuedAudits({ now });

    expect(result).toEqual({ dispatched: 2, inFlight: 3 });
    expect(enqueueJobs).toHaveBeenCalledTimes(1);
    expect(enqueueJobs.mock.calls[0][0].jobs).toEqual([
      { payload: { action: 'audit', companyId: 'new-1' } },
      { payload: { action: 'audit', companyId: 'new-2' } },
    ]);
    expect(kvStore.get(LEASE_KEY)).toEqual({
      entries: [
        { id: 'still-queued', expiresAt: now + 30 * 60_000 },
        { id: 'new-1', expiresAt: now + 60 * 60_000 },
        { id: 'new-2', expiresAt: now + 60 * 60_000 },
      ],
    });
    expect(kvStore.has(LOCK_KEY)).toBe(false);
  });

  it('throws instead of dispatching when kv.get fails on the lease', async () => {
    const now = Date.parse('2026-12-25T00:00:00.000Z');

    kvGet.mockImplementation(async (key: string) => {
      if (key === LEASE_KEY) {
        throw new Error('kv unavailable');
      }

      return kvStore.get(key) ?? null;
    });

    await expect(drainQueuedAudits({ now })).rejects.toThrow('kv unavailable');
    expect(enqueueJobs).not.toHaveBeenCalled();
    expect(kvStore.has(LOCK_KEY)).toBe(false);
  });

  it('skips dispatch when another drain holds an active lock', async () => {
    const now = Date.parse('2026-12-25T00:00:00.000Z');

    kvGet.mockImplementation(async (key: string) => kvStore.get(key) ?? null);
    kvStore.set(LOCK_KEY, { token: 'other', expiresAt: now + 60_000 });

    const result = await drainQueuedAudits({ now });

    expect(result).toEqual({ dispatched: 0, inFlight: 0 });
    expect(listRecords).not.toHaveBeenCalled();
    expect(enqueueJobs).not.toHaveBeenCalled();
  });

  it('rolls back the lease and releases lock when enqueueJobs fails', async () => {
    const now = Date.parse('2026-12-25T00:00:00.000Z');

    kvGet.mockImplementation(async (key: string) => kvStore.get(key) ?? null);
    listRecords.mockResolvedValueOnce([{ id: 'c1' }]);
    enqueueJobs.mockRejectedValueOnce(new Error('redis down'));

    await expect(drainQueuedAudits({ now })).rejects.toThrow('redis down');
    expect(kvStore.get(LEASE_KEY)).toEqual({ entries: [] });
    expect(kvStore.has(LOCK_KEY)).toBe(false);
  });

  it('chunks large buffers above 200 jobs per enqueue call', async () => {
    const now = Date.parse('2026-12-25T00:00:00.000Z');

    process.env.LIGHTHOUSE_AUDITS_PER_MINUTE = '30';
    kvGet.mockImplementation(async (key: string) => kvStore.get(key) ?? null);
    listRecords.mockResolvedValueOnce(
      Array.from({ length: 250 }, (_, index) => ({ id: `c-${index}` })),
    );

    const result = await drainQueuedAudits({ now });

    expect(result).toEqual({ dispatched: 250, inFlight: 250 });
    expect(enqueueJobs).toHaveBeenCalledTimes(2);
    expect(enqueueJobs.mock.calls[0][0].jobs).toHaveLength(200);
    expect(enqueueJobs.mock.calls[1][0].jobs).toHaveLength(50);
  });
});

describe('queueCompanyAudits', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    kvStore.clear();
    kvGet.mockImplementation(async (key: string) => kvStore.get(key) ?? null);
    process.env.LIGHTHOUSE_AUDITS_PER_MINUTE = '2';
    updateCompanies.mockResolvedValue(undefined);
    enqueueJobs.mockResolvedValue(undefined);
  });

  it('records direct-queued IDs in the dispatch lease and removes them on failure', async () => {
    await queueCompanyAudits(['direct-1']);
    expect(
      ((kvStore.get(LEASE_KEY) as { entries: { id: string }[] })?.entries ?? []).map(
        (entry) => entry.id,
      ),
    ).toEqual(['direct-1']);

    enqueueJobs.mockRejectedValueOnce(new Error('boom'));
    await expect(queueCompanyAudits(['direct-2'])).rejects.toThrow('boom');
    expect(
      ((kvStore.get(LEASE_KEY) as { entries: { id: string }[] })?.entries ?? []).map(
        (entry) => entry.id,
      ),
    ).toEqual(['direct-1']);
  });
});

describe('processAuditPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    kvStore.clear();
    kvGet.mockImplementation(async (key: string) => kvStore.get(key) ?? null);
    process.env.LIGHTHOUSE_AUDITS_PER_MINUTE = '2';
    updateCompanies.mockResolvedValue(undefined);
    enqueueJobs.mockResolvedValue(undefined);
  });

  it('marks the first page QUEUED and triggers one bounded drain', async () => {
    listCompanyIdsPage.mockResolvedValueOnce({
      companyIds: ['c1', 'c2'],
      nextCursor: 'cursor-2',
    });
    listRecords.mockResolvedValueOnce([{ id: 'c1' }, { id: 'c2' }]);

    const result = await processAuditPage({ filter: {} });

    expect(result).toEqual({
      outcome: 'audit-page-queued',
      queued: 2,
      nextCursor: 'cursor-2',
    });
    expect(updateCompanies).toHaveBeenCalledWith(['c1', 'c2'], {
      lighthouseStatus: 'QUEUED',
      lighthouseError: null,
    });
    expect(enqueueJobs).toHaveBeenCalledTimes(2);
    expect(enqueueJobs.mock.calls[0][0].jobs[0].payload.action).toBe(
      'audit-page',
    );
    expect(enqueueJobs.mock.calls[1][0].jobs).toHaveLength(2);
  });

  it('marks subsequent pages QUEUED without draining Redis again', async () => {
    listCompanyIdsPage.mockResolvedValueOnce({
      companyIds: ['c3'],
      nextCursor: undefined,
    });

    const result = await processAuditPage({ filter: {}, after: 'cursor-2' });

    expect(result).toEqual({
      outcome: 'audit-page-queued',
      queued: 1,
      nextCursor: undefined,
    });
    expect(updateCompanies).toHaveBeenCalledTimes(1);
    expect(enqueueJobs).not.toHaveBeenCalled();
  });
});

describe('batch company triggers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    kvStore.clear();
    kvGet.mockImplementation(async (key: string) => kvStore.get(key) ?? null);
    process.env.LIGHTHOUSE_AUTO_AUDIT = 'true';
    updateCompanies.mockResolvedValue(undefined);
    enqueueJobs.mockResolvedValue(undefined);
  });

  it('deduplicates created companies with valid domains', async () => {
    expect(
      companyCreatedFunction.config.databaseEventTriggerSettings?.batchMode,
    ).toBe(true);

    const result = await companyCreatedFunction.config.handler(
      {
        events: [
          {
            recordId: 'c1',
            properties: {
              after: { id: 'c1', domainName: { primaryLinkUrl: 'acme.com' } },
            },
          },
          {
            recordId: 'c1',
            properties: {
              after: { id: 'c1', domainName: { primaryLinkUrl: 'acme.com' } },
            },
          },
          {
            recordId: 'c2',
            properties: {
              after: { id: 'c2', domainName: { primaryLinkUrl: '' } },
            },
          },
        ],
      } as never,
      {} as never,
    );

    expect(result).toEqual({ queued: 1 });
    expect(enqueueJobs).toHaveBeenCalledTimes(1);
  });

  it('queues only companies whose website changed', async () => {
    expect(
      companyDomainUpdatedFunction.config.databaseEventTriggerSettings
        ?.batchMode,
    ).toBe(true);

    const result = await companyDomainUpdatedFunction.config.handler(
      {
        events: [
          {
            recordId: 'c1',
            properties: {
              before: {
                id: 'c1',
                domainName: { primaryLinkUrl: 'https://acme.com/' },
              },
              after: { id: 'c1', domainName: { primaryLinkUrl: 'acme.com' } },
            },
          },
          {
            recordId: 'c2',
            properties: {
              before: { id: 'c2', domainName: { primaryLinkUrl: 'old.com' } },
              after: { id: 'c2', domainName: { primaryLinkUrl: 'new.com' } },
            },
          },
        ],
      } as never,
      {} as never,
    );

    expect(result).toEqual({ queued: 1 });
    expect(enqueueJobs.mock.calls[0][0].jobs).toEqual([
      { payload: { action: 'audit', companyId: 'c2' } },
    ]);
  });
});
