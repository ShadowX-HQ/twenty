import { beforeEach, describe, expect, it, vi } from 'vitest';

const enqueueJobs = vi.fn();
const kvGet = vi.fn();
const kvSet = vi.fn();
const listRecords = vi.fn();
const updateCompanies = vi.fn();
const listCompanyIdsPage = vi.fn();

vi.mock('twenty-sdk/logic-function', () => ({
  enqueueJobs: (...args: unknown[]) => enqueueJobs(...args),
  kv: {
    get: (...args: unknown[]) => kvGet(...args),
    set: (...args: unknown[]) => kvSet(...args),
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

import { drainQueuedAudits, processAuditPage } from 'src/jobs/audit-jobs';
import companyCreatedFunction from 'src/logic-functions/lighthouse-audit-on-company-created';
import companyDomainUpdatedFunction from 'src/logic-functions/lighthouse-audit-on-company-domain-updated';

describe('drainQueuedAudits', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.LIGHTHOUSE_AUDITS_PER_MINUTE = '2';
    kvSet.mockResolvedValue(undefined);
    enqueueJobs.mockResolvedValue(undefined);
  });

  it('prunes completed or expired leases and dispatches only open slots', async () => {
    const now = Date.parse('2026-12-25T00:00:00.000Z');

    kvGet.mockResolvedValueOnce({
      entries: [
        { id: 'still-queued', dispatchedAt: now - 5 * 60_000 },
        { id: 'finished', dispatchedAt: now - 5 * 60_000 },
        { id: 'expired', dispatchedAt: now - 61 * 60_000 },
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
    expect(kvSet).toHaveBeenCalledWith('lighthouse:queued-dispatch-lease', {
      entries: [
        { id: 'still-queued', dispatchedAt: now - 5 * 60_000 },
        { id: 'new-1', dispatchedAt: now },
        { id: 'new-2', dispatchedAt: now },
      ],
    });
  });

  it('rolls back the lease when enqueueJobs fails', async () => {
    const now = Date.parse('2026-12-25T00:00:00.000Z');

    kvGet.mockResolvedValueOnce({ entries: [] });
    listRecords.mockResolvedValueOnce([{ id: 'c1' }]);
    enqueueJobs.mockRejectedValueOnce(new Error('redis down'));

    await expect(drainQueuedAudits({ now })).rejects.toThrow('redis down');
    expect(kvSet).toHaveBeenLastCalledWith('lighthouse:queued-dispatch-lease', {
      entries: [],
    });
  });
});

describe('processAuditPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.LIGHTHOUSE_AUDITS_PER_MINUTE = '2';
    kvGet.mockResolvedValue({ entries: [] });
    kvSet.mockResolvedValue(undefined);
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
    process.env.LIGHTHOUSE_AUTO_AUDIT = 'true';
    updateCompanies.mockResolvedValue(undefined);
    enqueueJobs.mockResolvedValue(undefined);
  });

  it('deduplicates created companies with valid domains', async () => {
    expect(companyCreatedFunction.config.databaseEventTriggerSettings?.batchMode).toBe(
      true,
    );

    const result = await companyCreatedFunction.config.handler({
      events: [
        {
          recordId: 'c1',
          properties: { after: { id: 'c1', domainName: { primaryLinkUrl: 'acme.com' } } },
        },
        {
          recordId: 'c1',
          properties: { after: { id: 'c1', domainName: { primaryLinkUrl: 'acme.com' } } },
        },
        {
          recordId: 'c2',
          properties: { after: { id: 'c2', domainName: { primaryLinkUrl: '' } } },
        },
      ],
    } as never, {} as never);

    expect(result).toEqual({ queued: 1 });
    expect(enqueueJobs).toHaveBeenCalledTimes(1);
  });

  it('queues only companies whose website changed', async () => {
    expect(
      companyDomainUpdatedFunction.config.databaseEventTriggerSettings?.batchMode,
    ).toBe(true);

    const result = await companyDomainUpdatedFunction.config.handler({
      events: [
        {
          recordId: 'c1',
          properties: {
            before: { id: 'c1', domainName: { primaryLinkUrl: 'https://acme.com/' } },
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
    } as never, {} as never);

    expect(result).toEqual({ queued: 1 });
    expect(enqueueJobs.mock.calls[0][0].jobs).toEqual([
      { payload: { action: 'audit', companyId: 'c2' } },
    ]);
  });
});
