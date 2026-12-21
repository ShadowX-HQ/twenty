import { isNonEmptyString } from '@sniptt/guards';

import { enqueueBackgroundJobs } from 'src/jobs/background-jobs';
import { markCompaniesQueued } from 'src/enrichment/enrich-company';
import {
  type FindCompaniesInput,
  type FirecrawlSearchItem,
} from 'src/types/firecrawl.types';
import {
  getAutomationSettings,
  getFirecrawlRequestsPerMinute,
} from 'src/utils/automation-settings';
import {
  createCompany,
  createWebScrapeRecord,
  findCompaniesByHosts,
  getCompanyById,
} from 'src/utils/crm-client';
import { firecrawlSearch } from 'src/utils/firecrawl-client';
import { normalizeSearchResults, truncateText } from 'src/utils/format-helpers';
import { getSiteHost } from 'src/utils/key-pages';
import { toErrorMessage } from 'src/utils/run-budget';

const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 20;

// Directories, social networks, media and marketplaces describe companies; they are not prospects.
const NON_COMPANY_HOSTS =
  /(^|\.)(linkedin\.com|crunchbase\.com|wikipedia\.org|wikidata\.org|g2\.com|capterra\.com|getapp\.com|softwareadvice\.com|trustradius\.com|trustpilot\.com|producthunt\.com|youtube\.com|youtu\.be|medium\.com|substack\.com|reddit\.com|quora\.com|twitter\.com|x\.com|facebook\.com|instagram\.com|tiktok\.com|pinterest\.com|github\.com|gitlab\.com|glassdoor\.[a-z.]+|indeed\.[a-z.]+|bloomberg\.com|forbes\.com|techcrunch\.com|businessinsider\.com|reuters\.com|nytimes\.com|wsj\.com|cnbc\.com|yahoo\.com|google\.com|apple\.com|amazon\.[a-z.]+|zoominfo\.com|apollo\.io|owler\.com|pitchbook\.com|cbinsights\.com|dnb\.com|yelp\.com|tracxn\.com|similarweb\.com|stackshare\.io|alternativeto\.net|saasworthy\.com|clutch\.co|goodfirms\.co|sortlist\.com|upwork\.com|fiverr\.com|ycombinator\.com|angel\.co|wellfound\.com|builtin\.com|f6s\.com)$/i;

export type CompanyCandidate = {
  name: string;
  domain: string;
  url: string;
  description?: string;
  existingCompanyId?: string;
};

export type FindCompaniesResult = {
  success: boolean;
  status: number;
  message: string;
  error?: string;
  query?: string;
  candidates?: CompanyCandidate[];
  created?: { companyId: string; name: string; domain: string }[];
  webScrapeId?: string;
};

const NAME_SEPARATORS = /\s*[|–—:·•]\s+|\s+-\s+/;

export const deriveCompanyName = (
  title: string | undefined,
  host: string,
): string => {
  const hostLabel = host.split('.')[0] ?? host;
  const fallback = hostLabel.charAt(0).toUpperCase() + hostLabel.slice(1);

  if (!isNonEmptyString(title)) {
    return fallback;
  }

  const segments = title
    .split(NAME_SEPARATORS)
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0 && segment.length <= 60);
  const compactHost = hostLabel.toLowerCase().replace(/[^a-z0-9]/g, '');
  const matching = segments.find((segment) => {
    const compactSegment = segment.toLowerCase().replace(/[^a-z0-9]/g, '');

    return (
      compactSegment.includes(compactHost) ||
      compactHost.includes(compactSegment)
    );
  });

  return truncateText(
    matching ??
      (segments.length > 1 ? segments[segments.length - 1] : fallback),
    80,
  );
};

export const toCompanyCandidates = (
  results: FirecrawlSearchItem[],
  excludedHosts: string[] = [],
): CompanyCandidate[] => {
  const byHost = new Map<string, CompanyCandidate>();

  for (const result of results) {
    const host = getSiteHost(result.url);

    if (
      !host ||
      NON_COMPANY_HOSTS.test(host) ||
      excludedHosts.includes(host) ||
      byHost.has(host)
    ) {
      continue;
    }

    byHost.set(host, {
      name: deriveCompanyName(
        (result.metadata?.ogSiteName as string | undefined) ??
          result.title ??
          result.metadata?.title,
        host,
      ),
      domain: host,
      url: `https://${host}`,
      description:
        truncateText(
          (
            result.description ||
            result.snippet ||
            result.metadata?.description ||
            ''
          ).trim(),
          400,
        ) || undefined,
    });
  }

  return [...byHost.values()];
};

const buildSimilarQuery = async (companyId: string) => {
  const company = await getCompanyById(companyId);

  if (!company) {
    throw new Error('Company not found.');
  }

  const parts = [`alternatives to ${company.name ?? ''}`.trim()];

  if (isNonEmptyString(company.firecrawlIndustry)) {
    parts.push(company.firecrawlIndustry);
  }

  if (isNonEmptyString(company.firecrawlTargetCustomers)) {
    parts.push(`for ${company.firecrawlTargetCustomers}`);
  }

  const ownHost = company.domainName?.primaryLinkUrl
    ? getSiteHost(company.domainName.primaryLinkUrl)
    : null;

  return { query: parts.join(' '), excludedHosts: ownHost ? [ownHost] : [] };
};

export const findCompanies = async (
  input: FindCompaniesInput,
): Promise<FindCompaniesResult> => {
  let query = input.query?.trim() ?? '';
  let excludedHosts: string[] = [];

  if (!query && isNonEmptyString(input.similarToCompanyId)) {
    ({ query, excludedHosts } = await buildSimilarQuery(
      input.similarToCompanyId,
    ));
  }

  if (!query) {
    return {
      success: false,
      status: 400,
      message:
        'Describe the companies to find, or pick a company to find similar ones.',
      error: 'query or similarToCompanyId is required.',
    };
  }

  const limit = Math.min(Math.max(input.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);
  const response = await firecrawlSearch({
    query,
    limit: Math.min(limit * 2, MAX_LIMIT),
    sources: ['web'],
  });

  if (!response.success) {
    return {
      success: false,
      status: 502,
      message: response.error ?? `Search failed for "${query}".`,
      error: response.error ?? 'Firecrawl search failed.',
    };
  }

  const candidates = toCompanyCandidates(
    normalizeSearchResults(response),
    excludedHosts,
  ).slice(0, limit);
  const existing = await findCompaniesByHosts(
    candidates.map((candidate) => candidate.domain),
  ).catch(() => new Map());

  for (const candidate of candidates) {
    candidate.existingCompanyId = existing.get(candidate.domain)?.id;
  }

  if (!input.createRecords) {
    return {
      success: true,
      status: 200,
      message: `Found ${candidates.length} companies for "${query}" (${candidates.filter((candidate) => candidate.existingCompanyId).length} already in the CRM).`,
      query,
      candidates,
    };
  }

  const selectedDomains = input.domains
    ?.map((domain) => getSiteHost(domain))
    .filter(isNonEmptyString);
  const toCreate = candidates.filter(
    (candidate) =>
      !candidate.existingCompanyId &&
      (!selectedDomains || selectedDomains.includes(candidate.domain)),
  );

  return createProspects({
    query,
    candidates: toCreate,
    allCandidates: candidates,
  });
};

export const createProspects = async ({
  query,
  candidates,
  allCandidates = candidates,
}: {
  query: string;
  candidates: CompanyCandidate[];
  allCandidates?: CompanyCandidate[];
}): Promise<FindCompaniesResult> => {
  const existing = await findCompaniesByHosts(
    candidates.map((candidate) => candidate.domain),
  ).catch(() => new Map());
  const created: { companyId: string; name: string; domain: string }[] = [];

  for (const candidate of candidates) {
    if (existing.has(candidate.domain)) {
      continue;
    }

    try {
      const companyId = await createCompany({
        name: candidate.name,
        domainName: {
          primaryLinkUrl: `https://${candidate.domain}`,
          primaryLinkLabel: '',
        },
        firecrawlProspectQuery: truncateText(query, 300),
        ...(candidate.description
          ? { firecrawlSummary: candidate.description }
          : {}),
      });

      if (companyId) {
        created.push({
          companyId,
          name: candidate.name,
          domain: candidate.domain,
        });
      }
    } catch {
      // A duplicate domain created meanwhile is rejected by the unique index; skip it.
    }
  }

  // With auto-enrichment on, the company-created trigger already queues each new company.
  if (!getAutomationSettings().autoEnrichOnCreate && created.length > 0) {
    await markCompaniesQueued(created.map((company) => company.companyId));
    await enqueueBackgroundJobs(
      created.map((company) => ({
        action: 'enrich' as const,
        companyId: company.companyId,
      })),
      { maxPerMinute: getFirecrawlRequestsPerMinute() },
    ).catch(() => undefined);
  }

  const webScrapeId = await createWebScrapeRecord({
    name: truncateText(`Prospecting: ${query}`, 200),
    url: query,
    operation: 'PROSPECT',
    status: 'COMPLETED',
    summary: `Found ${allCandidates.length} companies, added ${created.length}.`,
    markdown: allCandidates
      .map(
        (candidate) =>
          `- [${candidate.name}](${candidate.url})${candidate.description ? `: ${candidate.description}` : ''}`,
      )
      .join('\n'),
    discoveredLinks: allCandidates.map((candidate) => candidate.url).join('\n'),
    pageCount: allCandidates.length,
    scrapedAt: new Date().toISOString(),
  }).catch(() => undefined);

  return {
    success: true,
    status: 200,
    message: `Added ${created.length} new compan${created.length === 1 ? 'y' : 'ies'} for "${query}".`,
    query,
    candidates: allCandidates,
    created,
    webScrapeId,
  };
};

export const handleFindCompanies = async (
  input: FindCompaniesInput,
): Promise<FindCompaniesResult> => {
  try {
    return await findCompanies(input);
  } catch (error) {
    const message = toErrorMessage(error);

    return {
      success: false,
      status: 500,
      message: `Prospecting failed: ${message}`,
      error: message,
    };
  }
};
