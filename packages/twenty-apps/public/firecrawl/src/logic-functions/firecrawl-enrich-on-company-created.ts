import { isNonEmptyString } from '@sniptt/guards';
import {
  type DatabaseEventBatchPayload,
  defineLogicFunction,
  type ObjectRecordCreateEvent,
} from 'twenty-sdk/define';

import { LOGIC_FUNCTION_IDS } from 'src/constants/universal-identifiers';
import { queueCompanyEnrichment } from 'src/jobs/queue-enrichment';
import { getAutomationSettings } from 'src/utils/automation-settings';
import { type TwentyCompanyRecord } from 'src/utils/crm-client';

type CompanyCreatedBatchEvent = DatabaseEventBatchPayload<
  ObjectRecordCreateEvent<TwentyCompanyRecord>
>;

const handler = async (batch: CompanyCreatedBatchEvent) => {
  if (!getAutomationSettings().autoEnrichOnCreate) {
    return { skipped: true, reason: 'Automatic enrichment is off.', queued: 0 };
  }

  const companyIds = [
    ...new Set(
      batch.events.flatMap((event) => {
        const company = event.properties.after;

        if (!isNonEmptyString(company?.domainName?.primaryLinkUrl?.trim())) {
          return [];
        }

        return [company.id ?? event.recordId];
      }),
    ),
  ];

  if (companyIds.length === 0) {
    return { skipped: true, reason: 'No companies have a domain.', queued: 0 };
  }

  const queued = await queueCompanyEnrichment(companyIds);

  return { queued };
};

export default defineLogicFunction({
  universalIdentifier: LOGIC_FUNCTION_IDS.enrichOnCompanyCreated,
  name: 'firecrawl_enrich_on_company_created',
  description:
    'Queues Firecrawl enrichment when a company with a domain is created.',
  timeoutSeconds: 30,
  databaseEventTriggerSettings: {
    eventName: 'company.created',
    batchMode: true,
  },
  handler,
});
