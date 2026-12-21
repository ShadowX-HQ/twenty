import { defineApplication, FieldType } from 'twenty-sdk/define';

import {
  APP_DESCRIPTION,
  APP_DISPLAY_NAME,
  APPLICATION_UNIVERSAL_IDENTIFIER,
  FIRECRAWL_VARIABLE_IDS,
  FIRECRAWL_VARIABLE_NAMES,
} from 'src/constants/universal-identifiers';

export default defineApplication({
  universalIdentifier: APPLICATION_UNIVERSAL_IDENTIFIER,
  displayName: APP_DISPLAY_NAME,
  description: APP_DESCRIPTION,
  logo: 'public/firecrawl-logo.svg',
  author: 'ItzShadowX',
  category: 'Enrichment',
  websiteUrl: 'https://docs.firecrawl.dev',
  applicationVariables: {
    [FIRECRAWL_VARIABLE_NAMES.baseUrl]: {
      universalIdentifier: FIRECRAWL_VARIABLE_IDS.baseUrl,
      label: 'Firecrawl API URL',
      description:
        'https://api.firecrawl.dev for Firecrawl Cloud, or the URL of your self-hosted instance.',
      type: FieldType.TEXT,
      isSecret: false,
      value: 'https://api.firecrawl.dev',
    },
    [FIRECRAWL_VARIABLE_NAMES.apiKey]: {
      universalIdentifier: FIRECRAWL_VARIABLE_IDS.apiKey,
      label: 'Firecrawl API key',
      description:
        'Required for Firecrawl Cloud. Optional for self-hosted instances without authentication.',
      type: FieldType.TEXT,
      isSecret: true,
    },
    [FIRECRAWL_VARIABLE_NAMES.autoEnrichOnCreate]: {
      universalIdentifier: FIRECRAWL_VARIABLE_IDS.autoEnrichOnCreate,
      label: 'Enrich new companies automatically',
      description:
        'Enrich a company as soon as it is created or its domain changes.',
      type: FieldType.BOOLEAN,
      isSecret: false,
      value: true,
    },
    [FIRECRAWL_VARIABLE_NAMES.autoTrackPages]: {
      universalIdentifier: FIRECRAWL_VARIABLE_IDS.autoTrackPages,
      label: 'Watch key pages after enrichment',
      description:
        'Track the pricing, careers and news pages found during enrichment and check them weekly. Each check uses one Firecrawl credit per page.',
      type: FieldType.BOOLEAN,
      isSecret: false,
      value: false,
    },
    [FIRECRAWL_VARIABLE_NAMES.newsMonitoring]: {
      universalIdentifier: FIRECRAWL_VARIABLE_IDS.newsMonitoring,
      label: 'Scan news for watched companies',
      description:
        'Search the web weekly for news about companies that have tracked pages.',
      type: FieldType.BOOLEAN,
      isSecret: false,
      value: true,
    },
    [FIRECRAWL_VARIABLE_NAMES.signalTasks]: {
      universalIdentifier: FIRECRAWL_VARIABLE_IDS.signalTasks,
      label: 'Create tasks for important signals',
      description:
        'Create a task, assigned to the account owner, when a high-importance web signal is detected.',
      type: FieldType.BOOLEAN,
      isSecret: false,
      value: false,
    },
    [FIRECRAWL_VARIABLE_NAMES.discoverPeople]: {
      universalIdentifier: FIRECRAWL_VARIABLE_IDS.discoverPeople,
      label: 'Find people during enrichment',
      description:
        'Read team and leadership pages during enrichment and add the people found to the company.',
      type: FieldType.BOOLEAN,
      isSecret: false,
      value: false,
    },
    [FIRECRAWL_VARIABLE_NAMES.refreshIntervalDays]: {
      universalIdentifier: FIRECRAWL_VARIABLE_IDS.refreshIntervalDays,
      label: 'Refresh enrichment after (days)',
      description:
        'Re-enrich companies whose last enrichment is older than this. 0 turns scheduled refresh off.',
      type: FieldType.NUMBER,
      isSecret: false,
      value: 90,
    },
    [FIRECRAWL_VARIABLE_NAMES.enrichmentsPerMinute]: {
      universalIdentifier: FIRECRAWL_VARIABLE_IDS.enrichmentsPerMinute,
      label: 'Pacing (jobs per minute)',
      description:
        'Queued enrichments, watch setups and news scans are spaced evenly to stay under this rate. 0 turns pacing off.',
      type: FieldType.NUMBER,
      isSecret: false,
      value: 6,
    },
  },
});
