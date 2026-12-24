import { beforeEach, describe, expect, it, vi } from 'vitest';

const query = vi.fn();
const enqueueJobs = vi.fn();

vi.mock('twenty-client-sdk/core', () => ({
  CoreApiClient: class {
    query = query;
  },
}));

vi.mock('twenty-sdk/logic-function', () => ({
  enqueueJobs: (...args: unknown[]) => enqueueJobs(...args),
  kv: { get: vi.fn(), set: vi.fn() },
}));

vi.mock('src/enrichment/enrich-company', () => ({
  markCompaniesQueued: vi.fn(),
}));

import { queueCompanyOperationPage } from 'src/jobs/company-operations';
import enrichOnCompanyCreated from 'src/logic-functions/firecrawl-enrich-on-company-created';
import enrichOnCompanyDomainUpdated from 'src/logic-functions/firecrawl-enrich-on-company-domain-updated';
import { readCompanySelection } from 'src/utils/company-selection';

const page = (ids: string[], endCursor?: string) => ({
  companies: {
    edges: ids.map((id) => ({ node: { id } })),
    pageInfo: { hasNextPage: endCursor !== undefined, endCursor },
  },
});

const enqueuedPayloads = () =>
  enqueueJobs.mock.calls.flatMap(([call]) =>
    ((call as { jobs: { payload: unknown }[] }).jobs ?? []).map(
      (job) => job.payload,
    ),
  );

describe('readCompanySelection', () => {
  it('prefers selected ids over the filter', () => {
    expect(
      readCompanySelection({
        companyIds: ['a', 'b', 'a'],
        selectionFilter: { id: { eq: 'x' } },
      }),
    ).toEqual({ companyIds: ['a', 'b'] });
  });

  it('falls back to the select all filter', () => {
    expect(
      readCompanySelection({ companyIds: [], selectionFilter: { name: {} } }),
    ).toEqual({ filter: { name: {} } });
  });

  it('returns null without ids or filter', () => {
    expect(readCompanySelection({})).toBeNull();
  });
});

describe('queueCompanyOperationPage', () => {
  beforeEach(() => {
    query.mockReset();
    enqueueJobs.mockReset();
  });

  it('queues the next page before the current one and paces watch jobs', async () => {
    query.mockResolvedValueOnce(page(['a', 'b'], 'cursor-1'));

    await queueCompanyOperationPage({
      operation: 'watch',
      filter: { name: {} },
    });

    expect(enqueuedPayloads()).toEqual([
      {
        action: 'company-operation-page',
        operation: 'watch',
        filter: { name: {} },
        after: 'cursor-1',
      },
      { action: 'watch', companyId: 'a', watch: true },
      { action: 'watch', companyId: 'b', watch: true },
    ]);
    expect(enqueueJobs.mock.calls[0][0].limiter).toBeUndefined();
    expect(enqueueJobs.mock.calls[1][0].limiter).toEqual({
      max: 6,
      durationMs: 60_000,
    });
  });

  it('leaves unwatch jobs unpaced', async () => {
    query.mockResolvedValueOnce(page(['a']));

    await queueCompanyOperationPage({
      operation: 'unwatch',
      filter: {},
    });

    expect(enqueueJobs.mock.calls[0][0].limiter).toBeUndefined();
  });

  it('stops on the last page', async () => {
    query.mockResolvedValueOnce(page(['a']));

    await queueCompanyOperationPage({
      operation: 'enrich',
      filter: {},
      after: 'cursor-9',
    });

    expect(query.mock.calls[0][0].companies.__args.after).toBe('cursor-9');
    expect(enqueuedPayloads()).toEqual([{ action: 'enrich', companyId: 'a' }]);
    expect(enqueueJobs.mock.calls[0][0].limiter).toEqual({
      max: 6,
      durationMs: 60_000,
    });
  });
});

describe('batch company enrichment triggers', () => {
  beforeEach(() => {
    query.mockReset();
    enqueueJobs.mockReset();
    process.env.FIRECRAWL_AUTO_ENRICH_ON_CREATE = 'true';
  });

  it('deduplicates created companies with domains', async () => {
    expect(enrichOnCompanyCreated.config.databaseEventTriggerSettings?.batchMode).toBe(
      true,
    );

    const result = await enrichOnCompanyCreated.config.handler({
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
    expect(enqueuedPayloads()).toEqual([{ action: 'enrich', companyId: 'c1' }]);
  });

  it('queues only companies whose host changed', async () => {
    expect(
      enrichOnCompanyDomainUpdated.config.databaseEventTriggerSettings?.batchMode,
    ).toBe(true);

    const result = await enrichOnCompanyDomainUpdated.config.handler({
      events: [
        {
          recordId: 'c1',
          properties: {
            before: { id: 'c1', domainName: { primaryLinkUrl: 'https://acme.com/a' } },
            after: { id: 'c1', domainName: { primaryLinkUrl: 'https://acme.com/b' } },
          },
        },
        {
          recordId: 'c2',
          properties: {
            before: { id: 'c2', domainName: { primaryLinkUrl: 'https://old.com' } },
            after: { id: 'c2', domainName: { primaryLinkUrl: 'https://new.com' } },
          },
        },
      ],
    } as never, {} as never);

    expect(result).toEqual({ queued: 1 });
    expect(enqueuedPayloads()).toEqual([{ action: 'enrich', companyId: 'c2' }]);
  });
});
