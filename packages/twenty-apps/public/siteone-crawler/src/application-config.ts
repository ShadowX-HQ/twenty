import { defineApplication, FieldType } from 'twenty-sdk/define';

import {
  APP_DESCRIPTION,
  APP_DISPLAY_NAME,
  APPLICATION_UNIVERSAL_IDENTIFIER,
  SITEONE_VARIABLE_IDS,
  SITEONE_VARIABLE_NAMES,
} from 'src/constants/universal-identifiers';
import { DEFAULT_SITEONE_CONFIG } from 'src/utils/siteone-config';

export default defineApplication({
  universalIdentifier: APPLICATION_UNIVERSAL_IDENTIFIER,
  displayName: APP_DISPLAY_NAME,
  description: APP_DESCRIPTION,
  logo: 'public/siteone-crawler-logo.svg',
  galleryImages: ['public/gallery/siteone-crawler-cover.png'],
  author: 'ItzShadowX',
  category: 'Enrichment',
  websiteUrl: 'https://crawler.siteone.io',
  applicationVariables: {
    [SITEONE_VARIABLE_NAMES.apiUrl]: {
      universalIdentifier: SITEONE_VARIABLE_IDS.apiUrl,
      label: 'Service URL',
      description:
        'Base URL of the SiteOne crawler service, for example http://siteone-crawler:8080.',
      type: FieldType.TEXT,
      isSecret: false,
      value: DEFAULT_SITEONE_CONFIG.apiUrl,
    },
    [SITEONE_VARIABLE_NAMES.apiToken]: {
      universalIdentifier: SITEONE_VARIABLE_IDS.apiToken,
      label: 'Service token',
      description:
        'SITEONE_SERVICE_TOKEN of the crawler service. Leave empty if the service has none.',
      type: FieldType.TEXT,
      isSecret: true,
    },
    [SITEONE_VARIABLE_NAMES.maxUrls]: {
      universalIdentifier: SITEONE_VARIABLE_IDS.maxUrls,
      label: 'URLs per crawl',
      description:
        'Most URLs, including images and scripts, to visit per website. The service caps it at its MAX_URLS_LIMIT.',
      type: FieldType.NUMBER,
      isSecret: false,
      value: DEFAULT_SITEONE_CONFIG.maxUrls,
    },
    [SITEONE_VARIABLE_NAMES.crawlsPerMinute]: {
      universalIdentifier: SITEONE_VARIABLE_IDS.crawlsPerMinute,
      label: 'Crawls started per minute',
      description:
        'Queued crawls are started at this rate so the service queue does not overflow. 0 turns pacing off.',
      type: FieldType.NUMBER,
      isSecret: false,
      value: DEFAULT_SITEONE_CONFIG.crawlsPerMinute,
    },
    [SITEONE_VARIABLE_NAMES.autoAudit]: {
      universalIdentifier: SITEONE_VARIABLE_IDS.autoAudit,
      label: 'Crawl new companies',
      description:
        'Crawl a company website when the company is created or its domain changes.',
      type: FieldType.BOOLEAN,
      isSecret: false,
      value: DEFAULT_SITEONE_CONFIG.autoAudit,
    },
    [SITEONE_VARIABLE_NAMES.refreshAfterDays]: {
      universalIdentifier: SITEONE_VARIABLE_IDS.refreshAfterDays,
      label: 'Re-crawl after (days)',
      description:
        'Crawl companies again once their last crawl is this old. 0 turns refresh off.',
      type: FieldType.NUMBER,
      isSecret: false,
      value: DEFAULT_SITEONE_CONFIG.refreshAfterDays,
    },
  },
});
