import { Injectable, Logger } from '@nestjs/common';

import { isNonEmptyString } from '@sniptt/guards';
import { isDefined, isValidUuid } from 'twenty-shared/utils';
import { In } from 'typeorm';

import { CAMPAIGN_DELIVERY_STATE } from 'src/engine/core-modules/emailing-domain/constants/campaign-delivery-state.constant';
import { CAMPAIGN_PROVIDER_OUTCOME } from 'src/engine/core-modules/emailing-domain/constants/campaign-provider-outcome.constant';
import { MessageSuppressionReason } from 'src/engine/core-modules/emailing-domain/types/message-suppression-reason.type';
import { MessageSuppressionSource } from 'src/engine/core-modules/emailing-domain/types/message-suppression-source.type';
import {
  formatDeliveryStatusReportReason,
  resolveDeliveryStatusReportOutcome,
} from 'src/engine/core-modules/emailing-domain/utils/resolve-delivery-status-report-outcome.util';
import { WorkspaceOrmManager } from 'src/engine/twenty-orm/workspace-orm.manager';
import { buildSystemAuthContext } from 'src/engine/twenty-orm/utils/build-system-auth-context.util';
import { MessageCampaignDeliveryFeedbackService } from 'src/modules/emailing/services/message-campaign-delivery-feedback.service';
import { MessageSuppressionService } from 'src/modules/emailing/services/message-suppression.service';
import { CampaignDeliveryWorkspaceEntity } from 'src/modules/emailing/standard-objects/campaign-delivery.workspace-entity';
import { type ProcessCampaignDeliveryStatusReportsJobData } from 'src/modules/emailing/types/process-campaign-delivery-status-reports-job-data.type';

type CampaignDeliveryStatusReport =
  ProcessCampaignDeliveryStatusReportsJobData['reports'][number];

type MatchedDelivery = Pick<
  CampaignDeliveryWorkspaceEntity,
  'id' | 'recipientEmail' | 'senderKey'
>;

@Injectable()
export class CampaignDeliveryStatusReportService {
  private readonly logger = new Logger(
    CampaignDeliveryStatusReportService.name,
  );

  constructor(
    private readonly workspaceOrmManager: WorkspaceOrmManager,
    private readonly messageCampaignDeliveryFeedbackService: MessageCampaignDeliveryFeedbackService,
    private readonly messageSuppressionService: MessageSuppressionService,
  ) {}

  async processReports({
    workspaceId,
    mailboxHandle,
    connectedAccountId,
    reports,
  }: ProcessCampaignDeliveryStatusReportsJobData): Promise<void> {
    for (const report of reports) {
      await this.processReport({
        workspaceId,
        mailboxHandle,
        connectedAccountId,
        report,
      });
    }
  }

  private async processReport({
    workspaceId,
    mailboxHandle,
    connectedAccountId,
    report,
  }: {
    workspaceId: string;
    mailboxHandle: string;
    connectedAccountId: string;
    report: CampaignDeliveryStatusReport;
  }): Promise<void> {
    const delivery = await this.findReportedDelivery({ workspaceId, report });

    if (
      !isDefined(delivery) ||
      (delivery.senderKey !==
        'email_group:' + mailboxHandle.trim().toLowerCase() &&
        delivery.senderKey !== 'connected_account:' + connectedAccountId)
    ) {
      return;
    }

    const recipientEmail = delivery.recipientEmail.trim().toLowerCase();
    const reportedRecipient = report.recipients.find(
      (recipient) => recipient.finalRecipient === recipientEmail,
    );

    if (!isDefined(reportedRecipient)) {
      return;
    }

    const resolved = resolveDeliveryStatusReportOutcome(reportedRecipient);

    if (!isDefined(resolved)) {
      return;
    }

    const outcomeReason =
      resolved.outcome === CAMPAIGN_PROVIDER_OUTCOME.BOUNCED
        ? formatDeliveryStatusReportReason(reportedRecipient)
        : null;

    const isRecorded =
      await this.messageCampaignDeliveryFeedbackService.recordProviderOutcome({
        workspaceId,
        deliveryId: delivery.id,
        outcome: resolved.outcome,
        occurredAt: isNonEmptyString(report.reportedAt)
          ? new Date(report.reportedAt)
          : new Date(),
        ...(isNonEmptyString(outcomeReason) ? { outcomeReason } : {}),
      });

    // A previous attempt may have persisted the bounce before suppression failed.
    if (resolved.shouldSuppressRecipient) {
      await this.messageSuppressionService.suppress({
        workspaceId,
        emailAddress: recipientEmail,
        reason: MessageSuppressionReason.BOUNCE,
        source: MessageSuppressionSource.SYSTEM,
      });
    }

    if (isRecorded) {
      const reasonSuffix = isNonEmptyString(outcomeReason)
        ? `: ${outcomeReason}`
        : '';

      this.logger.log(
        `Recorded ${resolved.outcome} (${reportedRecipient.action} ${reportedRecipient.status}${reasonSuffix}) for campaign delivery ${delivery.id} in workspace ${workspaceId}`,
      );
    }
  }

  private async findReportedDelivery({
    workspaceId,
    report,
  }: {
    workspaceId: string;
    report: CampaignDeliveryStatusReport;
  }): Promise<MatchedDelivery | null> {
    const { originalEnvelopeId, originalMessageId } = report;

    const where =
      isNonEmptyString(originalEnvelopeId) && isValidUuid(originalEnvelopeId)
        ? { id: originalEnvelopeId }
        : isNonEmptyString(originalMessageId)
          ? {
              headerMessageId: In([
                originalMessageId,
                originalMessageId.replace(/^<|>$/g, ''),
              ]),
            }
          : null;

    if (!isDefined(where)) {
      return null;
    }

    return this.workspaceOrmManager.executeInWorkspaceContext(
      async () =>
        this.workspaceOrmManager
          .getRepositoryWithoutPermissionChecks(
            CampaignDeliveryWorkspaceEntity,
            { shouldSkipEventEmission: true },
          )
          .findOne({
            where: {
              ...where,
              state: In([
                CAMPAIGN_DELIVERY_STATE.SENDING,
                CAMPAIGN_DELIVERY_STATE.SENT,
              ]),
            },
            select: { id: true, recipientEmail: true, senderKey: true },
          }),
      buildSystemAuthContext(workspaceId),
    );
  }
}
