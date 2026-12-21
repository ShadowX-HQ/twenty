import { defineLogicFunction, type RoutePayload } from 'twenty-sdk/define';
import { Response } from 'twenty-sdk/logic-function';

import { LOGIC_FUNCTION_IDS } from 'src/constants/universal-identifiers';
import {
  createProspects,
  handleFindCompanies,
  type CompanyCandidate,
} from 'src/enrichment/find-companies';
import { handleFindPeople } from 'src/enrichment/find-people';
import {
  type CompanyOperation,
  enqueueCompanyOperationPage,
  queueCompanyOperation,
} from 'src/jobs/company-operations';
import {
  handleCrawlStatus,
  handleEnrichCompany,
  handleHealthCheck,
} from 'src/logic-functions/handlers/firecrawl-handlers';
import { handleScanCompanyNews } from 'src/monitoring/company-news';
import {
  handleWatchCompany,
  requestCompanyPageChecks,
  setTrackedPageActive,
  trackPage,
} from 'src/monitoring/watch-company';
import {
  type CrawlStatusInput,
  type EnrichCompanyInput,
  type FindCompaniesInput,
  type FindPeopleInput,
  type ScanCompanyNewsInput,
  type TrackPageInput,
  type WatchCompanyInput,
} from 'src/types/firecrawl.types';
import {
  countCompanies,
  readCompanySelection,
} from 'src/utils/company-selection';

const MAX_COMPANIES_QUEUED_DIRECTLY = 100;

type FirecrawlExecuteRequest = {
  action?: string;
  params?: Record<string, unknown>;
};

type ActionResult = {
  success: boolean;
  status?: number;
  [key: string]: unknown;
};

const jsonResponse = (payload: unknown, status = 200): Response =>
  new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const resultResponse = (result: ActionResult): Response =>
  jsonResponse(result, result.success ? 200 : (result.status ?? 400));

const badRequest = (error: string): Response =>
  jsonResponse({ success: false, status: 400, message: error, error }, 400);

const COMPANY_OPERATION_MESSAGES: Record<
  CompanyOperation,
  (companies: string) => string
> = {
  enrich: (companies) => `Queued ${companies} for enrichment.`,
  watch: (companies) =>
    `Setting up page tracking for ${companies} in the background.`,
  unwatch: (companies) =>
    `Stopping page tracking for ${companies} in the background.`,
};

const runCompanyOperation = async (
  operation: CompanyOperation,
  params: Record<string, unknown>,
) => {
  const selection = readCompanySelection(params);
  let queued = 0;

  if (
    selection &&
    'companyIds' in selection &&
    selection.companyIds.length <= MAX_COMPANIES_QUEUED_DIRECTLY
  ) {
    queued = await queueCompanyOperation(operation, selection.companyIds);
  } else if (selection && 'companyIds' in selection) {
    // Large hand-picked selections go through the paged path so the request stays within the route timeout.
    queued = selection.companyIds.length;
    await enqueueCompanyOperationPage({
      operation,
      filter: { id: { in: selection.companyIds } },
    });
  } else if (selection) {
    queued = await countCompanies(selection.filter);

    if (queued > 0) {
      await enqueueCompanyOperationPage({
        operation,
        filter: selection.filter,
      });
    }
  }

  if (queued === 0) {
    return badRequest('Select at least one company.');
  }

  return resultResponse({
    success: true,
    status: 200,
    message: COMPANY_OPERATION_MESSAGES[operation](
      `${queued} compan${queued === 1 ? 'y' : 'ies'}`,
    ),
    queued,
  });
};

const handler = async (event: RoutePayload): Promise<Response> => {
  const body = (event.body ?? {}) as FirecrawlExecuteRequest;
  const action = body.action;
  const params = body.params ?? {};

  switch (action) {
    case 'health': {
      const result = await handleHealthCheck();

      return jsonResponse(result, result.success ? 200 : 503);
    }
    case 'crawl-status':
      return resultResponse(
        await handleCrawlStatus(params as unknown as CrawlStatusInput),
      );
    case 'enrich-company':
      return resultResponse(
        await handleEnrichCompany(params as unknown as EnrichCompanyInput),
      );
    case 'count-companies': {
      const selection = readCompanySelection(params);
      const count = !selection
        ? 0
        : 'companyIds' in selection
          ? selection.companyIds.length
          : await countCompanies(selection.filter);

      return resultResponse({ success: true, status: 200, count });
    }
    case 'enqueue-enrich':
      return runCompanyOperation('enrich', params);
    case 'watch':
      return resultResponse(
        await handleWatchCompany(params as unknown as WatchCompanyInput),
      );
    case 'watch-many':
      return runCompanyOperation(
        params.watch === false ? 'unwatch' : 'watch',
        params,
      );
    case 'track-page':
      return resultResponse(
        await trackPage(params as unknown as TrackPageInput),
      );
    case 'set-page-active': {
      if (typeof params.trackedPageId !== 'string') {
        return badRequest('trackedPageId is required.');
      }

      return resultResponse(
        await setTrackedPageActive(
          params.trackedPageId,
          params.isActive !== false,
        ),
      );
    }
    case 'check-pages': {
      if (typeof params.companyId !== 'string') {
        return badRequest('companyId is required.');
      }

      return resultResponse(await requestCompanyPageChecks(params.companyId));
    }
    case 'scan-news':
      return resultResponse(
        await handleScanCompanyNews(params as unknown as ScanCompanyNewsInput),
      );
    case 'find-people':
      return resultResponse(
        await handleFindPeople(params as unknown as FindPeopleInput),
      );
    case 'find-companies':
      return resultResponse(
        await handleFindCompanies({
          ...(params as unknown as FindCompaniesInput),
          createRecords: false,
        }),
      );
    case 'create-prospects': {
      const candidates = Array.isArray(params.candidates)
        ? (params.candidates as CompanyCandidate[]).filter(
            (candidate) =>
              typeof candidate?.domain === 'string' &&
              typeof candidate?.name === 'string',
          )
        : [];

      if (candidates.length === 0) {
        return badRequest('candidates is required.');
      }

      return resultResponse(
        await createProspects({
          query: typeof params.query === 'string' ? params.query : '',
          candidates: candidates.slice(0, 50),
        }),
      );
    }
    default:
      return badRequest(
        `Unsupported Firecrawl action: "${String(action ?? '')}"`,
      );
  }
};

export default defineLogicFunction({
  universalIdentifier: LOGIC_FUNCTION_IDS.apiRoute,
  name: 'firecrawl_api_route',
  description:
    'Authenticated HTTP endpoint bridging Twenty front components to the Firecrawl app.',
  timeoutSeconds: 300,
  handler,
  httpRouteTriggerSettings: {
    path: '/firecrawl/execute',
    httpMethod: 'POST',
    isAuthRequired: true,
  },
});
