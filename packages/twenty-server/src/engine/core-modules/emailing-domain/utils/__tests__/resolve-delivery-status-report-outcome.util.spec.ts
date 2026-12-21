import { CAMPAIGN_PROVIDER_OUTCOME } from 'src/engine/core-modules/emailing-domain/constants/campaign-provider-outcome.constant';
import {
  formatDeliveryStatusReportReason,
  resolveDeliveryStatusReportOutcome,
} from 'src/engine/core-modules/emailing-domain/utils/resolve-delivery-status-report-outcome.util';

describe('resolveDeliveryStatusReportOutcome', () => {
  it('counts a confirmed delivery', () => {
    expect(
      resolveDeliveryStatusReportOutcome({
        action: 'delivered',
        status: '2.0.0',
      }),
    ).toEqual({
      outcome: CAMPAIGN_PROVIDER_OUTCOME.DELIVERED,
      shouldSuppressRecipient: false,
    });
  });

  it('treats a delay as a soft bounce', () => {
    expect(
      resolveDeliveryStatusReportOutcome({
        action: 'delayed',
        status: '4.4.1',
      }),
    ).toEqual({
      outcome: CAMPAIGN_PROVIDER_OUTCOME.SOFT_BOUNCED,
      shouldSuppressRecipient: false,
    });
  });

  it.each(['5.1.1', '5.1.10', '5.2.1'])(
    'suppresses the recipient when %s says the address is bad',
    (status) => {
      expect(
        resolveDeliveryStatusReportOutcome({ action: 'failed', status }),
      ).toEqual({
        outcome: CAMPAIGN_PROVIDER_OUTCOME.BOUNCED,
        shouldSuppressRecipient: true,
      });
    },
  );

  it.each(['5.7.1', '5.1.7', '5.1.8', '5.2.2', '5.4.7', '4.4.7'])(
    'counts a %s failure as bounced without suppressing the recipient',
    (status) => {
      expect(
        resolveDeliveryStatusReportOutcome({ action: 'failed', status }),
      ).toEqual({
        outcome: CAMPAIGN_PROVIDER_OUTCOME.BOUNCED,
        shouldSuppressRecipient: false,
      });
    },
  );

  it.each([
    ['relayed', '2.0.0'],
    ['expanded', '2.0.0'],
    ['delivered', '5.1.1'],
    ['failed', '2.0.0'],
    ['failed', '5.1.bad'],
  ])('ignores inconclusive or malformed %s %s reports', (action, status) => {
    expect(resolveDeliveryStatusReportOutcome({ action, status })).toBeNull();
  });

  it('ignores unknown actions', () => {
    expect(
      resolveDeliveryStatusReportOutcome({ action: 'opened', status: '2.0.0' }),
    ).toBeNull();
  });
});

describe('formatDeliveryStatusReportReason', () => {
  it('uses the diagnostic text when it already includes the status code', () => {
    expect(
      formatDeliveryStatusReportReason({
        status: '5.7.1',
        diagnosticCode: '550 5.7.1  blocked using\nSpamhaus',
      }),
    ).toBe('550 5.7.1 blocked using Spamhaus');
  });

  it('prepends the status code when diagnostic text omits it', () => {
    expect(
      formatDeliveryStatusReportReason({
        status: '5.5.0',
        diagnosticCode: 'Mailbox unavailable',
      }),
    ).toBe('5.5.0 Mailbox unavailable');
  });

  it('falls back to the SMTP status code when no diagnostic text is present', () => {
    expect(
      formatDeliveryStatusReportReason({
        status: '5.5.0',
        diagnosticCode: null,
      }),
    ).toBe('SMTP 5.5.0');
  });

  it('caps long diagnostic text at 500 characters', () => {
    expect(
      formatDeliveryStatusReportReason({
        status: '5.0.0',
        diagnosticCode: 'x'.repeat(600),
      }),
    ).toHaveLength(500);
  });
});
