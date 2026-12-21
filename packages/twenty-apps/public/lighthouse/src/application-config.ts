import { defineApplication, FieldType } from 'twenty-sdk/define';

import {
  APP_DESCRIPTION,
  APP_DISPLAY_NAME,
  APPLICATION_UNIVERSAL_IDENTIFIER,
  LIGHTHOUSE_VARIABLE_IDS,
  LIGHTHOUSE_VARIABLE_NAMES,
} from 'src/constants/universal-identifiers';
import { DEFAULT_LIGHTHOUSE_CONFIG } from 'src/utils/lighthouse-config';

export default defineApplication({
  universalIdentifier: APPLICATION_UNIVERSAL_IDENTIFIER,
  displayName: APP_DISPLAY_NAME,
  description: APP_DESCRIPTION,
  logo: 'public/lighthouse-logo.svg',
  galleryImages: ['public/gallery/lighthouse-cover.png'],
  author: 'ItzShadowX',
  category: 'Enrichment',
  websiteUrl: 'https://developer.chrome.com/docs/lighthouse',
  applicationVariables: {
    [LIGHTHOUSE_VARIABLE_NAMES.apiUrl]: {
      universalIdentifier: LIGHTHOUSE_VARIABLE_IDS.apiUrl,
      label: 'Lighthouse API URL',
      description:
        'Google PageSpeed Insights (default), or the /runPagespeed endpoint of a self-hosted Lighthouse runner, for example http://lighthouse-runner:8080/runPagespeed.',
      type: FieldType.TEXT,
      isSecret: false,
      value: DEFAULT_LIGHTHOUSE_CONFIG.apiUrl,
    },
    [LIGHTHOUSE_VARIABLE_NAMES.apiKey]: {
      universalIdentifier: LIGHTHOUSE_VARIABLE_IDS.apiKey,
      label: 'API key',
      description:
        'Google API key with the PageSpeed Insights API enabled, or the token of your self-hosted runner.',
      type: FieldType.TEXT,
      isSecret: true,
    },
    [LIGHTHOUSE_VARIABLE_NAMES.strategy]: {
      universalIdentifier: LIGHTHOUSE_VARIABLE_IDS.strategy,
      label: 'Device',
      description:
        'Device Lighthouse emulates. Mobile matches how Google ranks pages.',
      type: FieldType.SELECT,
      options: [
        { label: 'Mobile', value: 'MOBILE' },
        { label: 'Desktop', value: 'DESKTOP' },
      ],
      isSecret: false,
      value: DEFAULT_LIGHTHOUSE_CONFIG.strategy,
    },
    [LIGHTHOUSE_VARIABLE_NAMES.auditsPerMinute]: {
      universalIdentifier: LIGHTHOUSE_VARIABLE_IDS.auditsPerMinute,
      label: 'Audits per minute',
      description:
        'Queued audits are spaced to stay under this rate. A self-hosted runner audits one page at a time, so keep it low. 0 turns pacing off.',
      type: FieldType.NUMBER,
      isSecret: false,
      value: DEFAULT_LIGHTHOUSE_CONFIG.auditsPerMinute,
    },
    [LIGHTHOUSE_VARIABLE_NAMES.autoAudit]: {
      universalIdentifier: LIGHTHOUSE_VARIABLE_IDS.autoAudit,
      label: 'Audit new companies',
      description: 'Audit a company when it is created or its domain changes.',
      type: FieldType.BOOLEAN,
      isSecret: false,
      value: DEFAULT_LIGHTHOUSE_CONFIG.autoAudit,
    },
    [LIGHTHOUSE_VARIABLE_NAMES.refreshAfterDays]: {
      universalIdentifier: LIGHTHOUSE_VARIABLE_IDS.refreshAfterDays,
      label: 'Re-audit after (days)',
      description:
        'Audit companies again once their last audit is this old. 0 turns refresh off.',
      type: FieldType.NUMBER,
      isSecret: false,
      value: DEFAULT_LIGHTHOUSE_CONFIG.refreshAfterDays,
    },
  },
});
