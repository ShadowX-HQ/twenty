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
