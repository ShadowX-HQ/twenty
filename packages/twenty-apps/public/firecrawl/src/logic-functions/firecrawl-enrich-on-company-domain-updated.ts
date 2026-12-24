import { isNonEmptyString } from '@sniptt/guards';
import {
  type DatabaseEventBatchPayload,
  defineLogicFunction,
  type ObjectRecordUpdateEvent,
} from 'twenty-sdk/define';

import { LOGIC_FUNCTION_IDS } from 'src/constants/universal-identifiers';
import { queueCompanyEnrichment } from 'src/jobs/queue-enrichment';
import { getAutomationSettings } from 'src/utils/automation-settings';
import { type TwentyCompanyRecord } from 'src/utils/crm-client';
import { getSiteHost } from 'src/utils/key-pages';

type CompanyUpdatedBatchEvent = DatabaseEventBatchPayload<
  ObjectRecordUpdateEvent<TwentyCompanyRecord>
>;

const getHost = (company: TwentyCompanyRecord | undefined): string | null => {
  const url = company?.domainName?.primaryLinkUrl?.trim();

  return isNonEmptyString(url) ? getSiteHost(url) : null;
};

const handler = async (batch: CompanyUpdatedBatchEvent) => {
  if (!getAutomationSettings().autoEnrichOnCreate) {
    return { skipped: true, reason: 'Automatic enrichment is off.', queued: 0 };
  }

  const companyIds = [
    ...new Set(
      batch.events.flatMap((event) => {
        const previousHost = getHost(event.properties.before);
        const nextHost = getHost(event.properties.after);

        if (nextHost === null || nextHost === previousHost) {
          return [];
        }

        return [event.properties.after?.id ?? event.recordId];
      }),
    ),
  ];

  if (companyIds.length === 0) {
    return { skipped: true, reason: 'No websites changed.', queued: 0 };
  }

  const queued = await queueCompanyEnrichment(companyIds);

  return { queued };
};

export default defineLogicFunction({
  universalIdentifier: LOGIC_FUNCTION_IDS.enrichOnCompanyDomainUpdated,
  name: 'firecrawl_enrich_on_company_domain_updated',
  description: 'Queues Firecrawl enrichment when a company website changes.',
  timeoutSeconds: 30,
  databaseEventTriggerSettings: {
    eventName: 'company.updated',
    updatedFields: ['domainName'],
    batchMode: true,
  },
  handler,
});
