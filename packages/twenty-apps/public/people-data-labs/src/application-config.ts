import { defineApplication, FieldType } from 'twenty-sdk/define';

import { DEFAULT_MIN_LIKELIHOOD } from 'src/constants/default-min-likelihood';
import {
  DEFAULT_PDL_BATCHES_PER_MINUTE,
  PDL_BATCHES_PER_MINUTE_ENV_VAR_NAME,
} from 'src/constants/pdl-batches-per-minute';
import { PDL_COMPANY_MIN_LIKELIHOOD_ENV_VAR_NAME } from 'src/constants/pdl-company-min-likelihood-env-var-name';
import { PDL_COMPANY_REQUIRED_FIELD_OPTIONS } from 'src/constants/pdl-company-required-field-options';
import { PDL_COMPANY_REQUIRED_FIELDS_ENV_VAR_NAME } from 'src/constants/pdl-company-required-fields-env-var-name';
import { PDL_PERSON_MIN_LIKELIHOOD_ENV_VAR_NAME } from 'src/constants/pdl-person-min-likelihood-env-var-name';
import { PDL_PERSON_REQUIRED_FIELD_OPTIONS } from 'src/constants/pdl-person-required-field-options';
import { PDL_PERSON_REQUIRED_FIELDS_ENV_VAR_NAME } from 'src/constants/pdl-person-required-fields-env-var-name';
import {
  PDL_API_KEY_ORDER_VARIABLE_NAME,
  PDL_API_KEY_SLOT_VARIABLE_NAMES,
} from 'src/constants/pdl-api-key-variable-names';
import {
  APPLICATION_UNIVERSAL_IDENTIFIER,
  PDL_APPLICATION_VARIABLE_UNIVERSAL_IDENTIFIERS,
} from 'src/constants/universal-identifiers';

export default defineApplication({
  universalIdentifier: APPLICATION_UNIVERSAL_IDENTIFIER,
  displayName: 'People Data Labs',
  description:
    'Enrich People and Companies with People Data Labs data, and identify the company behind an IP address.',
  logo: 'public/people-data-labs-icon.png',
  category: 'Enrichment',
  author: 'ItzShadowX',
  galleryImages: ['public/gallery/cover.png'],
  billing: {
    description:
      '$0.15 per person match, $0.075 per company match and $0.075 per IP match. Not found and skipped records are free. Billed to your Twenty credits.',
  },
  applicationVariables: {
    [PDL_API_KEY_ORDER_VARIABLE_NAME]: {
      universalIdentifier:
        PDL_APPLICATION_VARIABLE_UNIVERSAL_IDENTIFIERS.apiKeyOrder,
      label: 'API key order',
      description:
        'Failover order of the People Data Labs API keys. Managed from the app Settings tab.',
      type: FieldType.TEXT,
      isSecret: false,
      value: '[]',
    },
    ...Object.fromEntries(
      PDL_API_KEY_SLOT_VARIABLE_NAMES.map((variableName, index) => [
        variableName,
        {
          universalIdentifier:
            PDL_APPLICATION_VARIABLE_UNIVERSAL_IDENTIFIERS.apiKeySlots[index],
          label: `API key ${index + 1}`,
          description:
            'People Data Labs API key. Managed from the app Settings tab.',
          type: FieldType.TEXT,
          isSecret: true,
        },
      ]),
    ),
    [PDL_COMPANY_REQUIRED_FIELDS_ENV_VAR_NAME]: {
      universalIdentifier:
        PDL_APPLICATION_VARIABLE_UNIVERSAL_IDENTIFIERS.companyRequiredFields,
      label: 'Required fields for company matches',
      description:
        'All selected output fields must be present for a match. Defaults to no required fields. Workflow selections take precedence.',
      type: FieldType.MULTI_SELECT,
      options: PDL_COMPANY_REQUIRED_FIELD_OPTIONS,
      isSecret: false,
      value: [],
    },
    [PDL_PERSON_REQUIRED_FIELDS_ENV_VAR_NAME]: {
      universalIdentifier:
        PDL_APPLICATION_VARIABLE_UNIVERSAL_IDENTIFIERS.personRequiredFields,
      label: 'Required fields for people matches',
      description:
        'All selected output fields must be present for a match. Defaults to no required fields. Workflow selections take precedence.',
      type: FieldType.MULTI_SELECT,
      options: PDL_PERSON_REQUIRED_FIELD_OPTIONS,
      isSecret: false,
      value: [],
    },
    [PDL_PERSON_MIN_LIKELIHOOD_ENV_VAR_NAME]: {
      universalIdentifier:
        PDL_APPLICATION_VARIABLE_UNIVERSAL_IDENTIFIERS.personMinLikelihood,
      label: 'Minimum likelihood for people',
      description:
        'Minimum match likelihood (1-10) for people enrichment. An explicit workflow minimum likelihood takes precedence.',
      type: FieldType.NUMBER,
      isSecret: false,
      value: DEFAULT_MIN_LIKELIHOOD,
    },
    [PDL_COMPANY_MIN_LIKELIHOOD_ENV_VAR_NAME]: {
      universalIdentifier:
        PDL_APPLICATION_VARIABLE_UNIVERSAL_IDENTIFIERS.companyMinLikelihood,
      label: 'Minimum likelihood for companies',
      description:
        'Minimum match likelihood (1-10) for company enrichment. An explicit workflow minimum likelihood takes precedence.',
      type: FieldType.NUMBER,
      isSecret: false,
      value: DEFAULT_MIN_LIKELIHOOD,
    },
    [PDL_BATCHES_PER_MINUTE_ENV_VAR_NAME]: {
      universalIdentifier:
        PDL_APPLICATION_VARIABLE_UNIVERSAL_IDENTIFIERS.batchesPerMinute,
      label: 'Pacing (batches per minute)',
      description:
        'Queued bulk enrichment batches (up to 100 records each) are spaced evenly to stay under this rate. 0 turns pacing off.',
      type: FieldType.NUMBER,
      isSecret: false,
      value: DEFAULT_PDL_BATCHES_PER_MINUTE,
    },
  },
  serverVariables: {
    PDL_API_KEY: {
      description:
        'Fallback People Data Labs API keys, separated by commas or new lines. Used only when a workspace has not added its own keys in Settings.',
      isSecret: true,
      isRequired: false,
    },
  },
});
