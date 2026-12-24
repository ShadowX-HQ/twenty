import {
  type DatabaseEventBatchPayload,
  defineLogicFunction,
  type ObjectRecordCreateEvent,
} from 'twenty-sdk/define';

import { LOGIC_FUNCTION_IDS } from 'src/constants/universal-identifiers';
import { queueCompanyAudits } from 'src/jobs/audit-jobs';
import { type CompanyRecord } from 'src/utils/crm-client';
import { getLighthouseConfig } from 'src/utils/lighthouse-config';
import { toWebsiteUrl } from 'src/utils/website-url';

type CompanyCreatedBatchEvent = DatabaseEventBatchPayload<
  ObjectRecordCreateEvent<CompanyRecord>
>;

const handler = async (batch: CompanyCreatedBatchEvent) => {
  if (!getLighthouseConfig().autoAudit) {
    return { skipped: true, reason: 'Automatic audits are off.', queued: 0 };
  }

  const companyIds = [
    ...new Set(
      batch.events.flatMap((event) => {
        const company = event.properties.after;

        if (!toWebsiteUrl(company?.domainName?.primaryLinkUrl)) {
          return [];
        }

        return [company.id ?? event.recordId];
      }),
    ),
  ];

  if (companyIds.length === 0) {
    return { skipped: true, reason: 'No companies have a website.', queued: 0 };
  }

  const queued = await queueCompanyAudits(companyIds);

  return { queued };
};

export default defineLogicFunction({
  universalIdentifier: LOGIC_FUNCTION_IDS.auditOnCompanyCreated,
  name: 'lighthouse_audit_on_company_created',
  description:
    'Queues a Lighthouse audit when a company with a website is created.',
  timeoutSeconds: 30,
  databaseEventTriggerSettings: {
    eventName: 'company.created',
    batchMode: true,
  },
  handler,
});
