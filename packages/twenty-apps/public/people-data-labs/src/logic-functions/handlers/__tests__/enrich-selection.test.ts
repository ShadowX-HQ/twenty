import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const post = vi.fn();
const enqueueJobs = vi.fn();

vi.mock('twenty-client-sdk/rest', () => ({
  RestApiClient: class {
    post = post;
  },
}));

vi.mock('twenty-sdk/logic-function', () => ({
  enqueueJobs: (...args: unknown[]) => enqueueJobs(...args),
}));

vi.mock('src/logic-functions/handlers/enrich-people', () => ({
  enrichPeopleCore: vi.fn(async ({ input }) => ({
    success: true,
    total: input.records.length,
    matched: input.records.length,
    notFound: 0,
    skipped: 0,
    errored: 0,
    results: [],
  })),
}));

vi.mock('src/logic-functions/handlers/enrich-companies', () => ({
  enrichCompaniesCore: vi.fn(),
}));

import {
  enrichSelectionPage,
  startSelectionEnrichment,
} from 'src/logic-functions/handlers/enrich-selection';
import { enrichPeopleCore } from 'src/logic-functions/handlers/enrich-people';

const connection = (ids: string[], endCursor?: string) => ({
  data: {
    people: {
      totalCount: 250,
      edges: ids.map((id) => ({ node: { id } })),
      pageInfo: { hasNextPage: endCursor !== undefined, endCursor },
    },
  },
});

describe('startSelectionEnrichment', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('only counts when asked to', async () => {
    post.mockResolvedValueOnce(connection([]));

    await expect(
      startSelectionEnrichment({
        objectName: 'person',
        filter: { name: {} },
        countOnly: true,
      }),
    ).resolves.toEqual({ success: true, count: 250 });
    expect(enqueueJobs).not.toHaveBeenCalled();
  });

  it('queues the first page job with default pacing', async () => {
    post.mockResolvedValueOnce(connection([]));

    await expect(
      startSelectionEnrichment({
        objectName: 'person',
        filter: { name: {} },
        countOnly: false,
      }),
    ).resolves.toMatchObject({ success: true, queued: 250 });
    expect(enqueueJobs.mock.calls[0][0]).toMatchObject({
      jobs: [{ payload: { objectName: 'person', filter: { name: {} } } }],
      limiter: { max: 10, durationMs: 60_000 },
    });
  });

  it('omits the limiter when pacing is set to 0', async () => {
    vi.stubEnv('PDL_BATCHES_PER_MINUTE', '0');
    post.mockResolvedValueOnce(connection([]));

    await startSelectionEnrichment({
      objectName: 'person',
      filter: { name: {} },
      countOnly: false,
    });

    expect(enqueueJobs.mock.calls[0][0].limiter).toBeUndefined();
  });
});

describe('enrichSelectionPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('enriches the page and queues the next one with pacing', async () => {
    post.mockResolvedValueOnce(connection(['p1', 'p2'], 'cursor-1'));

    await enrichSelectionPage({ objectName: 'person', filter: {} });

    expect(vi.mocked(enrichPeopleCore).mock.calls[0][0].input.records).toEqual(
      ['p1', 'p2'],
    );
    expect(enqueueJobs.mock.calls[0][0]).toMatchObject({
      jobs: [{ payload: { objectName: 'person', filter: {}, after: 'cursor-1' } }],
      limiter: { max: 10, durationMs: 60_000 },
    });
  });

  it('stops on the last page', async () => {
    post.mockResolvedValueOnce(connection(['p3']));

    await enrichSelectionPage({
      objectName: 'person',
      filter: {},
      after: 'cursor-1',
    });

    expect(post.mock.calls[0][1].variables.after).toBe('cursor-1');
    expect(enqueueJobs).not.toHaveBeenCalled();
  });
});
