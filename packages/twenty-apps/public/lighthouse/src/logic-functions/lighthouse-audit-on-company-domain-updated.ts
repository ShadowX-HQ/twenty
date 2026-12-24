import {
  type DatabaseEventBatchPayload,
  defineLogicFunction,
  type ObjectRecordUpdateEvent,
} from 'twenty-sdk/define';

import { LOGIC_FUNCTION_IDS } from 'src/constants/universal-identifiers';
import { queueCompanyAudits } from 'src/jobs/audit-jobs';
import { type CompanyRecord } from 'src/utils/crm-client';
import { getLighthouseConfig } from 'src/utils/lighthouse-config';
import { toWebsiteUrl } from 'src/utils/website-url';

type CompanyUpdatedBatchEvent = DatabaseEventBatchPayload<
  ObjectRecordUpdateEvent<CompanyRecord>
>;

const handler = async (batch: CompanyUpdatedBatchEvent) => {
  if (!getLighthouseConfig().autoAudit) {
    return { skipped: true, reason: 'Automatic audits are off.', queued: 0 };
  }

  const companyIds = [
    ...new Set(
      batch.events.flatMap((event) => {
        const previousUrl = toWebsiteUrl(
          event.properties.before?.domainName?.primaryLinkUrl,
        );
        const nextUrl = toWebsiteUrl(
          event.properties.after?.domainName?.primaryLinkUrl,
        );

        if (nextUrl === null || nextUrl === previousUrl) {
          return [];
        }

        return [event.properties.after?.id ?? event.recordId];
      }),
    ),
  ];

  if (companyIds.length === 0) {
    return { skipped: true, reason: 'No websites changed.', queued: 0 };
  }

  const queued = await queueCompanyAudits(companyIds);

  return { queued };
};

export default defineLogicFunction({
  universalIdentifier: LOGIC_FUNCTION_IDS.auditOnCompanyDomainUpdated,
  name: 'lighthouse_audit_on_company_domain_updated',
  description: 'Queues a Lighthouse audit when a company website changes.',
  timeoutSeconds: 30,
  databaseEventTriggerSettings: {
    eventName: 'company.updated',
    updatedFields: ['domainName'],
    batchMode: true,
  },
  handler,
});
