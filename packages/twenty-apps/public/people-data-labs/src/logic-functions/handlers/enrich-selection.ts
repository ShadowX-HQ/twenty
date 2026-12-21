import { enqueueJobs } from 'twenty-sdk/logic-function';

import { getConfiguredBatchesPerMinute } from 'src/constants/pdl-batches-per-minute';
import { PDL_LOGIC_FUNCTION_CONSTANTS } from 'src/constants/universal-identifiers';
import { enrichCompaniesCore } from 'src/logic-functions/handlers/enrich-companies';
import { enrichPeopleCore } from 'src/logic-functions/handlers/enrich-people';
import {
  countRecordsMatching,
  type EnrichableObject,
  listRecordIdsPage,
  type SelectionFilter,
} from 'src/logic-functions/utils/selection-filter';
import { type BulkEnrichInput } from 'src/types/bulk-enrich-input';
import { type BulkEnrichResult } from 'src/types/bulk-enrich-result';

export type EnrichSelectionPagePayload = {
  objectName: EnrichableObject;
  filter: SelectionFilter;
  after?: string;
};

export type EnrichSelectionResult =
  | { success: true; count: number }
  | { success: true; queued: number; message: string };

const ENRICH_CORES: Record<
  EnrichableObject,
  (params: { input: BulkEnrichInput }) => Promise<BulkEnrichResult>
> = {
  person: enrichPeopleCore,
  company: enrichCompaniesCore,
};

const enqueueSelectionPage = (payload: EnrichSelectionPagePayload) => {
  const batchesPerMinute = getConfiguredBatchesPerMinute();

  return enqueueJobs({
    logicFunctionUniversalIdentifier:
      PDL_LOGIC_FUNCTION_CONSTANTS.enrichSelectionPage.universalIdentifier,
    jobs: [{ payload }],
    retryLimit: 2,
    ...(batchesPerMinute > 0
      ? { limiter: { max: batchesPerMinute, durationMs: 60_000 } }
      : {}),
  });
};

// Under Select all the front end sends the view's filter, which is resolved page by page in the background.
export const startSelectionEnrichment = async ({
  objectName,
  filter,
  countOnly,
}: {
  objectName: EnrichableObject;
  filter: SelectionFilter;
  countOnly: boolean;
}): Promise<EnrichSelectionResult> => {
  const count = await countRecordsMatching(objectName, filter);

  if (countOnly) {
    return { success: true, count };
  }

  if (count > 0) {
    await enqueueSelectionPage({ objectName, filter });
  }

  return {
    success: true,
    queued: count,
    message: `Enriching ${count} record${count === 1 ? '' : 's'} in the background.`,
  };
};

// One page per run, then the job queues itself for the next page, so selections of any size fit the run timeout.
export const enrichSelectionPage = async (
  payload: EnrichSelectionPagePayload,
) => {
  const { recordIds, nextCursor } = await listRecordIdsPage(
    payload.objectName,
    payload.filter,
    payload.after,
  );
  // The next page is queued before this page is enriched so a retry never bills a page twice.
  if (nextCursor !== undefined) {
    await enqueueSelectionPage({ ...payload, after: nextCursor });
  }

  try {
    const result = await ENRICH_CORES[payload.objectName]({
      input: { records: recordIds },
    });

    return { ...result, results: undefined, nextCursor };
  } catch (error) {
    console.error(
      `PDL: could not enrich a page of ${recordIds.length} ${payload.objectName} records`,
      error,
    );

    return { success: false, nextCursor };
  }
};
