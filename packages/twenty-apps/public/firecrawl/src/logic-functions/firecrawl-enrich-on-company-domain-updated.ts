import { isNonEmptyString } from '@sniptt/guards';
import {
  type DatabaseEventPayload,
  defineLogicFunction,
  type ObjectRecordUpdateEvent,
} from 'twenty-sdk/define';

import { LOGIC_FUNCTION_IDS } from 'src/constants/universal-identifiers';
import { queueCompanyEnrichment } from 'src/jobs/queue-enrichment';
import { getAutomationSettings } from 'src/utils/automation-settings';
import { type TwentyCompanyRecord } from 'src/utils/crm-client';
import { getSiteHost } from 'src/utils/key-pages';

type CompanyUpdatedEvent = DatabaseEventPayload<
  ObjectRecordUpdateEvent<TwentyCompanyRecord>
>;

const getHost = (company: TwentyCompanyRecord | undefined): string | null => {
  const url = company?.domainName?.primaryLinkUrl?.trim();

  return isNonEmptyString(url) ? getSiteHost(url) : null;
};

const handler = async (event: CompanyUpdatedEvent) => {
  if (!getAutomationSettings().autoEnrichOnCreate) {
    return { skipped: true, reason: 'Automatic enrichment is off.' };
  }

  const previousHost = getHost(event.properties.before);
  const nextHost = getHost(event.properties.after);

  if (nextHost === null || nextHost === previousHost) {
    return { skipped: true, reason: 'The website did not change.' };
  }

  const companyId = event.properties.after?.id ?? event.recordId;

  await queueCompanyEnrichment([companyId]);

  return { queued: true, companyId };
};

export default defineLogicFunction({
  universalIdentifier: LOGIC_FUNCTION_IDS.enrichOnCompanyDomainUpdated,
  name: 'firecrawl_enrich_on_company_domain_updated',
  description: 'Queues Firecrawl enrichment when a company website changes.',
  timeoutSeconds: 30,
  databaseEventTriggerSettings: {
    eventName: 'company.updated',
    updatedFields: ['domainName'],
  },
  handler,
});
