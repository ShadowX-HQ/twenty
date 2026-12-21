import { isNonEmptyString } from '@sniptt/guards';
import {
  type DatabaseEventPayload,
  defineLogicFunction,
  type ObjectRecordCreateEvent,
} from 'twenty-sdk/define';

import { LOGIC_FUNCTION_IDS } from 'src/constants/universal-identifiers';
import { queueCompanyEnrichment } from 'src/jobs/queue-enrichment';
import { getAutomationSettings } from 'src/utils/automation-settings';
import { type TwentyCompanyRecord } from 'src/utils/crm-client';

type CompanyCreatedEvent = DatabaseEventPayload<
  ObjectRecordCreateEvent<TwentyCompanyRecord>
>;

const handler = async (event: CompanyCreatedEvent) => {
  if (!getAutomationSettings().autoEnrichOnCreate) {
    return { skipped: true, reason: 'Automatic enrichment is off.' };
  }

  const company = event.properties.after;

  if (!isNonEmptyString(company?.domainName?.primaryLinkUrl?.trim())) {
    return { skipped: true, reason: 'The company has no domain.' };
  }

  const companyId = company.id ?? event.recordId;

  await queueCompanyEnrichment([companyId]);

  return { queued: true, companyId };
};

export default defineLogicFunction({
  universalIdentifier: LOGIC_FUNCTION_IDS.enrichOnCompanyCreated,
  name: 'firecrawl_enrich_on_company_created',
  description:
    'Queues Firecrawl enrichment when a company with a domain is created.',
  timeoutSeconds: 30,
  databaseEventTriggerSettings: {
    eventName: 'company.created',
  },
  handler,
});
