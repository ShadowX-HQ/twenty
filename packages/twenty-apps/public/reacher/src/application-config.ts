import { defineApplication, FieldType } from 'twenty-sdk/define';

import {
  APP_DESCRIPTION,
  APP_DISPLAY_NAME,
  APPLICATION_UNIVERSAL_IDENTIFIER,
  REACHER_VARIABLE_IDS,
  REACHER_VARIABLE_NAMES,
} from 'src/constants/universal-identifiers';
import { DEFAULT_REACHER_CONFIG } from 'src/utils/get-reacher-config';

export default defineApplication({
  universalIdentifier: APPLICATION_UNIVERSAL_IDENTIFIER,
  displayName: APP_DISPLAY_NAME,
  description: APP_DESCRIPTION,
  logo: 'public/reacher.svg',
  author: 'ItzShadowX',
  category: 'Data',
  websiteUrl: 'https://reacher.email',
  applicationVariables: {
    [REACHER_VARIABLE_NAMES.apiUrl]: {
      universalIdentifier: REACHER_VARIABLE_IDS.apiUrl,
      label: 'Reacher API URL',
      description:
        'URL of your self-hosted Reacher backend, for example http://reacher:8080. Use https://api.reacher.email for the hosted service.',
      type: FieldType.TEXT,
      isSecret: false,
      value: DEFAULT_REACHER_CONFIG.apiUrl,
    },
    [REACHER_VARIABLE_NAMES.apiToken]: {
      universalIdentifier: REACHER_VARIABLE_IDS.apiToken,
      label: 'Reacher secret',
      description:
        'The RCH__HEADER_SECRET of your self-hosted Reacher, or your hosted API token. Leave empty when your instance has no secret.',
      type: FieldType.TEXT,
      isSecret: true,
    },
    [REACHER_VARIABLE_NAMES.requestsPerMinute]: {
      universalIdentifier: REACHER_VARIABLE_IDS.requestsPerMinute,
      label: 'Pacing (verifications per minute)',
      description:
        'Queued verifications are spaced evenly to stay under this rate. Match it to the throttle of your Reacher instance. 0 turns pacing off.',
      type: FieldType.NUMBER,
      isSecret: false,
      value: DEFAULT_REACHER_CONFIG.requestsPerMinute,
    },
    [REACHER_VARIABLE_NAMES.verifyOnCreate]: {
      universalIdentifier: REACHER_VARIABLE_IDS.verifyOnCreate,
      label: 'Verify new records',
      description:
        'Verify the email of new People, and of new records on enabled custom objects.',
      type: FieldType.BOOLEAN,
      isSecret: false,
      value: DEFAULT_REACHER_CONFIG.verifyOnCreate,
    },
    [REACHER_VARIABLE_NAMES.verifyOnEmailChange]: {
      universalIdentifier: REACHER_VARIABLE_IDS.verifyOnEmailChange,
      label: 'Verify changed emails',
      description: 'Verify an email again when it changes on a record.',
      type: FieldType.BOOLEAN,
      isSecret: false,
      value: DEFAULT_REACHER_CONFIG.verifyOnEmailChange,
    },
    [REACHER_VARIABLE_NAMES.backfillEnabled]: {
      universalIdentifier: REACHER_VARIABLE_IDS.backfillEnabled,
      label: 'Verify existing records',
      description:
        'Gradually verify records that were never checked.',
      type: FieldType.BOOLEAN,
      isSecret: false,
      value: DEFAULT_REACHER_CONFIG.backfillEnabled,
    },
    [REACHER_VARIABLE_NAMES.reverifyAfterDays]: {
      universalIdentifier: REACHER_VARIABLE_IDS.reverifyAfterDays,
      label: 'Re-verify after (days)',
      description:
        'Verify emails again once their last check is this old. 0 turns re-verification off.',
      type: FieldType.NUMBER,
      isSecret: false,
      value: DEFAULT_REACHER_CONFIG.reverifyAfterDays,
    },
  },
});
