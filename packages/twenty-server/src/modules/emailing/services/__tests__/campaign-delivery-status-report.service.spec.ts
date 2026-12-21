import { CAMPAIGN_PROVIDER_OUTCOME } from 'src/engine/core-modules/emailing-domain/constants/campaign-provider-outcome.constant';
import { MessageSuppressionReason } from 'src/engine/core-modules/emailing-domain/types/message-suppression-reason.type';
import { type WorkspaceOrmManager } from 'src/engine/twenty-orm/workspace-orm.manager';
import { CampaignDeliveryStatusReportService } from 'src/modules/emailing/services/campaign-delivery-status-report.service';
import { type MessageCampaignDeliveryFeedbackService } from 'src/modules/emailing/services/message-campaign-delivery-feedback.service';
import { type MessageSuppressionService } from 'src/modules/emailing/services/message-suppression.service';
import { type ProcessCampaignDeliveryStatusReportsJobData } from 'src/modules/emailing/types/process-campaign-delivery-status-reports-job-data.type';

const DELIVERY_ID = '4f1c2b9e-7a3d-4c55-9a51-0d6c1e2f3a4b';

type Report = ProcessCampaignDeliveryStatusReportsJobData['reports'][number];

const buildReport = (overrides: Partial<Report> = {}): Report => ({
  originalEnvelopeId: DELIVERY_ID,
  originalMessageId: '<original-1@example.com>',
  reportedAt: '2026-12-16T10:00:00.000Z',
  recipients: [
    {
      finalRecipient: 'alice@customer.com',
      action: 'delivered',
      status: '2.0.0',
      diagnosticCode: null,
    },
  ],
  ...overrides,
});

describe('CampaignDeliveryStatusReportService', () => {
  const findOne = jest.fn();
  const recordProviderOutcome = jest.fn();
  const suppress = jest.fn();

  const service = new CampaignDeliveryStatusReportService(
    {
      executeInWorkspaceContext: (callback: () => unknown) => callback(),
      getRepositoryWithoutPermissionChecks: () => ({ findOne }),
    } as unknown as WorkspaceOrmManager,
    {
      recordProviderOutcome,
    } as unknown as MessageCampaignDeliveryFeedbackService,
    { suppress } as unknown as MessageSuppressionService,
  );

  const processReport = (
    report: Report,
    mailboxHandle = 'Sender@Example.com',
  ) =>
    service.processReports({
      workspaceId: 'workspace-1',
      mailboxHandle,
      connectedAccountId: 'account-1',
      reports: [report],
    });

  beforeEach(() => {
    jest.clearAllMocks();
    findOne.mockResolvedValue({
      id: DELIVERY_ID,
      recipientEmail: 'Alice@Customer.com',
      senderKey: 'email_group:sender@example.com',
    });
    recordProviderOutcome.mockResolvedValue(true);
  });

  it('records a delivered report against the delivery named by its envelope id', async () => {
    await processReport(buildReport());

    expect(findOne).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: DELIVERY_ID }),
      }),
    );
    expect(recordProviderOutcome).toHaveBeenCalledWith({
      workspaceId: 'workspace-1',
      deliveryId: DELIVERY_ID,
      outcome: CAMPAIGN_PROVIDER_OUTCOME.DELIVERED,
      occurredAt: new Date('2026-12-16T10:00:00.000Z'),
    });
    expect(suppress).not.toHaveBeenCalled();
  });

  it('falls back to the original Message-ID when the report has no usable envelope id', async () => {
    await processReport(buildReport({ originalEnvelopeId: null }));

    expect(findOne).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          headerMessageId: expect.objectContaining({
            value: ['<original-1@example.com>', 'original-1@example.com'],
          }),
        }),
      }),
    );
    expect(recordProviderOutcome).toHaveBeenCalled();
  });

  it('suppresses the recipient of a bad-address bounce', async () => {
    await processReport(
      buildReport({
        recipients: [
          {
            finalRecipient: 'alice@customer.com',
            action: 'failed',
            status: '5.1.1',
            diagnosticCode: '550 5.1.1 no such user',
          },
        ],
      }),
    );

    expect(recordProviderOutcome).toHaveBeenCalledWith(
      expect.objectContaining({
        outcome: CAMPAIGN_PROVIDER_OUTCOME.BOUNCED,
        outcomeReason: '550 5.1.1 no such user',
      }),
    );
    expect(suppress).toHaveBeenCalledWith(
      expect.objectContaining({
        emailAddress: 'alice@customer.com',
        reason: MessageSuppressionReason.BOUNCE,
      }),
    );
  });

  it('retries idempotent suppression after the bounce was already recorded', async () => {
    recordProviderOutcome.mockResolvedValue(false);

    await processReport(
      buildReport({
        recipients: [
          {
            finalRecipient: 'alice@customer.com',
            action: 'failed',
            status: '5.1.1',
            diagnosticCode: null,
          },
        ],
      }),
    );

    expect(suppress).toHaveBeenCalledTimes(1);
  });

  it('matches connected SMTP senders only by the synced account', async () => {
    findOne.mockResolvedValue({
      id: DELIVERY_ID,
      recipientEmail: 'alice@customer.com',
      senderKey: 'connected_account:account-1',
    });
    await processReport(buildReport());
    findOne.mockResolvedValue({
      id: DELIVERY_ID,
      recipientEmail: 'alice@customer.com',
      senderKey: 'connected_account:account-2',
    });
    await processReport(buildReport());
    expect(recordProviderOutcome).toHaveBeenCalledTimes(1);
  });

  it('ignores a report that reached a different mailbox than the sender', async () => {
    await processReport(buildReport(), 'someone-else@example.com');

    expect(recordProviderOutcome).not.toHaveBeenCalled();
  });

  it('ignores a report that does not name the delivery recipient', async () => {
    await processReport(
      buildReport({
        recipients: [
          {
            finalRecipient: 'mallory@elsewhere.com',
            action: 'failed',
            status: '5.1.1',
            diagnosticCode: null,
          },
        ],
      }),
    );

    expect(recordProviderOutcome).not.toHaveBeenCalled();
    expect(suppress).not.toHaveBeenCalled();
  });

  it('ignores a report that matches no delivery', async () => {
    findOne.mockResolvedValue(null);

    await processReport(buildReport());

    expect(recordProviderOutcome).not.toHaveBeenCalled();
  });
});
