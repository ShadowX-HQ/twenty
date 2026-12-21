import { isNonEmptyString } from '@sniptt/guards';

import { CAMPAIGN_PROVIDER_OUTCOME } from 'src/engine/core-modules/emailing-domain/constants/campaign-provider-outcome.constant';
import { type CampaignProviderOutcome } from 'src/engine/core-modules/emailing-domain/types/campaign-provider-outcome.type';

const MAX_OUTCOME_REASON_LENGTH = 500;

export type DeliveryStatusReportOutcome = {
  outcome: CampaignProviderOutcome;
  shouldSuppressRecipient: boolean;
};

// Some 5.1.x codes concern the sender, so only suppress explicit destination failures.
const RECIPIENT_ADDRESS_FAILURES = new Set([
  '5.1.1',
  '5.1.2',
  '5.1.3',
  '5.1.6',
  '5.1.10',
  '5.2.1',
]);

export const formatDeliveryStatusReportReason = ({
  status,
  diagnosticCode,
}: {
  status: string;
  diagnosticCode?: string | null;
}): string => {
  const normalizedDiagnostic = diagnosticCode?.replace(/\s+/g, ' ').trim();

  if (!isNonEmptyString(normalizedDiagnostic)) {
    return `SMTP ${status}`;
  }

  const combined = normalizedDiagnostic.includes(status)
    ? normalizedDiagnostic
    : `${status} ${normalizedDiagnostic}`;

  return combined.slice(0, MAX_OUTCOME_REASON_LENGTH);
};

export const resolveDeliveryStatusReportOutcome = ({
  action,
  status,
}: {
  action: string;
  status: string;
}): DeliveryStatusReportOutcome | null => {
  if (!/^[245]\.\d{1,3}\.\d{1,3}$/.test(status)) {
    return null;
  }

  switch (action.toLowerCase()) {
    case 'delivered':
      if (!status.startsWith('2.')) {
        return null;
      }

      return {
        outcome: CAMPAIGN_PROVIDER_OUTCOME.DELIVERED,
        shouldSuppressRecipient: false,
      };
    case 'delayed':
      return {
        outcome: CAMPAIGN_PROVIDER_OUTCOME.SOFT_BOUNCED,
        shouldSuppressRecipient: false,
      };
    case 'failed':
      if (status.startsWith('2.')) {
        return null;
      }

      return {
        outcome: CAMPAIGN_PROVIDER_OUTCOME.BOUNCED,
        shouldSuppressRecipient: RECIPIENT_ADDRESS_FAILURES.has(status),
      };
    default:
      return null;
  }
};
