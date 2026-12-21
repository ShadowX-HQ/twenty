import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';

import { isNonEmptyString } from '@sniptt/guards';
import {
  type CampaignDeliveryChannel,
  type CampaignStep,
  type CampaignSendEmailStep,
  type CampaignSendLinkedInConnectionStep,
  type CampaignSendLinkedInDmStep,
  type CampaignSendingSchedule,
  type CampaignSequenceDefinition,
  EmailOperation,
  FieldActorSource,
  MessageChannelType,
  MessageParticipantRole,
} from 'twenty-shared/types';
import {
  convertEmailBodyInputToEmailDocument,
  getDomainFromEmail,
  isDefined,
} from 'twenty-shared/utils';
import { Repository } from 'typeorm';
import { v4, v5 as uuidv5 } from 'uuid';

import { CAMPAIGN_DELIVERY_CLAIM_TTL_MS } from 'src/engine/core-modules/emailing-domain/constants/campaign-delivery-claim-ttl-ms.constant';
import { CAMPAIGN_DELIVERY_STATE } from 'src/engine/core-modules/emailing-domain/constants/campaign-delivery-state.constant';
import { CAMPAIGN_FAILURE_REASON } from 'src/engine/core-modules/emailing-domain/constants/campaign-failure-reason.constant';
import { CAMPAIGN_SKIP_REASON } from 'src/engine/core-modules/emailing-domain/constants/campaign-skip-reason.constant';
import { EmailComposerService } from 'src/engine/core-modules/tool/tools/email-tool/email-composer.service';
import { EmailingDomainDriver } from 'src/engine/core-modules/emailing-domain/drivers/types/emailing-domain-driver.type';
import { type CampaignFailureReason } from 'src/engine/core-modules/emailing-domain/types/campaign-failure-reason.type';
import { type CampaignSkipReason } from 'src/engine/core-modules/emailing-domain/types/campaign-skip-reason.type';
import { TwentyConfigService } from 'src/engine/core-modules/twenty-config/twenty-config.service';
import { CommunicationRotationService } from 'src/engine/metadata-modules/communication-rotation-group/services/communication-rotation.service';
import { MessageChannelEntity } from 'src/engine/metadata-modules/message-channel/entities/message-channel.entity';
import { WorkspaceOrmManager } from 'src/engine/twenty-orm/workspace-orm.manager';
import { CAMPAIGN_STEP_DELIVERY_ID_NAMESPACE } from 'src/modules/emailing/sequence/constants/campaign-sequence.constants';
import { CampaignScheduleWindowService } from 'src/modules/emailing/sequence/services/campaign-schedule-window.service';
import { type CampaignStepDispatchResult } from 'src/modules/emailing/sequence/types/campaign-step-dispatch-result.type';
import { buildRecordedDeliveryResult } from 'src/modules/emailing/sequence/utils/build-recorded-delivery-result.util';
import { CampaignSendSlotService } from 'src/modules/emailing/services/campaign-send-slot.service';
import { CampaignTrackingContentService } from 'src/modules/emailing/services/campaign-tracking-content.service';
import { CampaignVariableService } from 'src/modules/emailing/services/campaign-variable.service';
import { EmailBillingService } from 'src/modules/emailing/services/email-billing.service';
import { EmailingDomainSenderService } from 'src/modules/emailing/services/emailing-domain-sender.service';
import { MessageSuppressionService } from 'src/modules/emailing/services/message-suppression.service';
import { CampaignDeliveryWorkspaceEntity } from 'src/modules/emailing/standard-objects/campaign-delivery.workspace-entity';
import { type CampaignEnrollmentWorkspaceEntity } from 'src/modules/emailing/standard-objects/campaign-enrollment.workspace-entity';
import { type MessageCampaignWorkspaceEntity } from 'src/modules/emailing/standard-objects/message-campaign.workspace-entity';
import { buildCampaignThreadExternalId } from 'src/modules/emailing/utils/build-campaign-thread-external-id.util';
import { normalizeCampaignRecipientEmailAddress } from 'src/modules/emailing/utils/normalize-campaign-recipient-email-address.util';
import { renderCampaignEmail } from 'src/modules/emailing/utils/render-campaign-email.util';
import { renderCampaignTemplate } from 'src/modules/emailing/utils/render-campaign-template.util';
import { MessageDirection } from 'src/modules/messaging/common/enums/message-direction.enum';
import { MessageChannelMessageAssociationWorkspaceEntity } from 'src/modules/messaging/common/standard-objects/message-channel-message-association.workspace-entity';
import { MessageParticipantWorkspaceEntity } from 'src/modules/messaging/common/standard-objects/message-participant.workspace-entity';
import { MessageThreadWorkspaceEntity } from 'src/modules/messaging/common/standard-objects/message-thread.workspace-entity';
import { MessageWorkspaceEntity } from 'src/modules/messaging/common/standard-objects/message.workspace-entity';
import {
  LinkedInChannelException,
  LinkedInChannelExceptionCode,
} from 'src/modules/messaging/linkedin/linkedin.exception';
import { LinkedInConnectionService } from 'src/modules/messaging/linkedin/services/linkedin-connection.service';
import { LinkedInMessageSendService } from 'src/modules/messaging/linkedin/services/linkedin-message-send.service';
import {
  extractLinkedInVanitySlug,
  normalizeLinkedInProfileUrl,
} from 'src/modules/messaging/linkedin/utils/linkedin-voyager.utils';
import { SendEmailService } from 'src/modules/messaging/message-outbound-manager/services/send-email.service';
import { buildOutboundThreadingHeaders } from 'src/modules/messaging/message-outbound-manager/utils/build-outbound-threading-headers.util';
import { type PersonWorkspaceEntity } from 'src/modules/person/standard-objects/person.workspace-entity';

const OUT_OF_CREDITS_RETRY_DELAY_MS = 60 * 60_000;

type CampaignDeliveryDraft = {
  deliveryId: string;
  campaignId: string;
  personId: string;
  enrollmentId: string;
  stepId: string;
  channel: CampaignDeliveryChannel;
  senderKey: string;
  recipientEmail: string;
};

@Injectable()
export class CampaignStepDispatchService {
  private readonly logger = new Logger(CampaignStepDispatchService.name);

  constructor(
    private readonly workspaceOrmManager: WorkspaceOrmManager,
    private readonly twentyConfigService: TwentyConfigService,
    @InjectRepository(MessageChannelEntity)
    private readonly messageChannelRepository: Repository<MessageChannelEntity>,
    private readonly campaignVariableService: CampaignVariableService,
    private readonly emailingDomainSenderService: EmailingDomainSenderService,
    private readonly emailBillingService: EmailBillingService,
    private readonly campaignSendSlotService: CampaignSendSlotService,
    private readonly campaignTrackingContentService: CampaignTrackingContentService,
    private readonly messageSuppressionService: MessageSuppressionService,
    private readonly emailComposerService: EmailComposerService,
    private readonly sendEmailService: SendEmailService,
    private readonly linkedInConnectionService: LinkedInConnectionService,
    private readonly linkedInMessageSendService: LinkedInMessageSendService,
    private readonly scheduleWindowService: CampaignScheduleWindowService,
    @Optional()
    private readonly communicationRotationService?: CommunicationRotationService,
  ) {}

  resolveSenderKey(
    step:
      | CampaignSendEmailStep
      | CampaignSendLinkedInConnectionStep
      | CampaignSendLinkedInDmStep,
  ): string {
    if (step.type === 'SEND_EMAIL') {
      if (step.settings.senderType === 'CONNECTED_ACCOUNT') {
        return `connected_account:${step.settings.connectedAccountId ?? 'unknown'}`;
      }

      return `email_group:${(step.settings.fromAddress ?? 'unknown').toLowerCase()}`;
    }

    return `linkedin_channel:${step.settings.messageChannelId ?? 'unknown'}`;
  }

  buildStepDeliveryId({
    campaignId,
    personId,
    stepId,
  }: {
    campaignId: string;
    personId: string;
    stepId: string;
  }): string {
    return uuidv5(
      `${campaignId}:${personId}:${stepId}`,
      CAMPAIGN_STEP_DELIVERY_ID_NAMESPACE,
    );
  }

  async findSendDeferral({
    workspaceId,
    step,
    schedule,
    resolvedSenderType,
  }: {
    workspaceId: string;
    step: CampaignStep;
    schedule: CampaignSendingSchedule;
    resolvedSenderType?:
      | 'EMAIL_GROUP'
      | 'CONNECTED_ACCOUNT'
      | 'LINKEDIN_CHANNEL';
  }): Promise<{ retryAt: Date } | null> {
    if (
      step.type !== 'SEND_EMAIL' ||
      step.settings.senderType === 'CONNECTED_ACCOUNT' ||
      resolvedSenderType === 'CONNECTED_ACCOUNT'
    ) {
      return null;
    }

    const sendRefusal = await this.emailBillingService.findEmailSendRefusal({
      workspaceId,
      spenders: {},
    });

    if (!isDefined(sendRefusal)) {
      return null;
    }

    return {
      retryAt: this.scheduleWindowService.computeNextEligibleSendTime({
        now: new Date(Date.now() + OUT_OF_CREDITS_RETRY_DELAY_MS),
        schedule,
      }),
    };
  }

  async dispatchSendEmailStep({
    workspaceId,
    campaign,
    enrollment,
    step,
    person,
    schedule,
  }: {
    workspaceId: string;
    campaign: MessageCampaignWorkspaceEntity;
    enrollment: CampaignEnrollmentWorkspaceEntity;
    step: CampaignSendEmailStep;
    person: PersonWorkspaceEntity;
    schedule: CampaignSendingSchedule;
  }): Promise<CampaignStepDispatchResult> {
    const rawEmail = person.emails?.primaryEmail ?? '';
    const recipientEmail = normalizeCampaignRecipientEmailAddress(rawEmail);
    const deliveryId = this.buildStepDeliveryId({
      campaignId: campaign.id,
      personId: person.id,
      stepId: step.id,
    });
    const resolvedSender =
      step.settings.senderType === 'ROTATION_GROUP' ||
      isNonEmptyString(step.settings.rotationGroupId)
        ? enrollment.context?.stepSenders?.[step.id]
        : undefined;

    if (
      (step.settings.senderType === 'ROTATION_GROUP' ||
        isNonEmptyString(step.settings.rotationGroupId)) &&
      !isDefined(resolvedSender)
    ) {
      return {
        outcome: 'FAILED',
        deliveryId,
        error:
          'Rotation group sender could not be resolved for this email step',
      };
    }

    const effectiveStep: CampaignSendEmailStep = isDefined(resolvedSender)
      ? {
          ...step,
          settings: {
            ...step.settings,
            senderType:
              resolvedSender.senderType === 'CONNECTED_ACCOUNT'
                ? 'CONNECTED_ACCOUNT'
                : 'EMAIL_GROUP',
            connectedAccountId: resolvedSender.connectedAccountId,
            fromAddress:
              resolvedSender.fromAddress ?? step.settings.fromAddress,
          },
        }
      : step;
    const senderKey =
      resolvedSender?.senderKey ?? this.resolveSenderKey(effectiveStep);
    const recordedResult = await this.findRecordedResult(deliveryId);

    if (isDefined(recordedResult)) {
      return recordedResult;
    }

    if (!isNonEmptyString(recipientEmail)) {
      await this.upsertTerminalDelivery({
        deliveryId,
        campaignId: campaign.id,
        personId: person.id,
        enrollmentId: enrollment.id,
        stepId: step.id,
        channel: 'EMAIL',
        senderKey,
        recipientEmail: '',
        state: CAMPAIGN_DELIVERY_STATE.SKIPPED,
        skipReason: CAMPAIGN_SKIP_REASON.MISSING_EMAIL_ADDRESS,
      });

      return {
        outcome: 'SKIPPED',
        deliveryId,
        reason: CAMPAIGN_SKIP_REASON.MISSING_EMAIL_ADDRESS,
        continueSequence: true,
      };
    }

    const blockedAddresses =
      await this.emailingDomainSenderService.findBlockedRecipientAddresses({
        workspaceId,
        sendKind: 'MARKETING',
        emailAddresses: [recipientEmail],
        unsubscribeTopicId: step.settings.unsubscribeTopicId ?? undefined,
      });

    if (blockedAddresses.has(recipientEmail)) {
      await this.upsertTerminalDelivery({
        deliveryId,
        campaignId: campaign.id,
        personId: person.id,
        enrollmentId: enrollment.id,
        stepId: step.id,
        channel: 'EMAIL',
        senderKey,
        recipientEmail,
        state: CAMPAIGN_DELIVERY_STATE.SKIPPED,
        skipReason: CAMPAIGN_SKIP_REASON.SUPPRESSED,
      });

      return {
        outcome: 'SKIPPED',
        deliveryId,
        reason: CAMPAIGN_SKIP_REASON.SUPPRESSED,
        continueSequence: false,
      };
    }

    const [personVariables, senderVariables] = await Promise.all([
      this.campaignVariableService.buildVariablesForPerson(workspaceId, person),
      this.campaignVariableService.buildSenderVariables({
        workspaceId,
        messageChannelId: resolvedSender?.messageChannelId,
        connectedAccountId: effectiveStep.settings.connectedAccountId,
      }),
    ]);
    const variables = { ...personVariables, ...senderVariables };
    const parentThreadRef = step.settings.replyToPreviousStepId
      ? enrollment.context?.stepThreads?.[step.settings.replyToPreviousStepId]
      : undefined;
    const delivery: CampaignDeliveryDraft = {
      deliveryId,
      campaignId: campaign.id,
      personId: person.id,
      enrollmentId: enrollment.id,
      stepId: step.id,
      channel: 'EMAIL',
      senderKey,
      recipientEmail,
    };

    const dispatchResult =
      effectiveStep.settings.senderType === 'CONNECTED_ACCOUNT'
        ? await this.sendViaConnectedAccount({
            workspaceId,
            campaign,
            step: effectiveStep,
            person,
            delivery,
            variables,
            inReplyTo: parentThreadRef?.headerMessageId ?? undefined,
          })
        : await this.sendViaEmailGroup({
            workspaceId,
            campaign,
            step: effectiveStep,
            person,
            delivery,
            variables,
            schedule,
            inReplyTo: parentThreadRef?.headerMessageId ?? undefined,
            parentMessageThreadId:
              parentThreadRef?.messageThreadId ?? undefined,
          });

    if (
      dispatchResult.outcome === 'SENT' &&
      isDefined(resolvedSender?.messageChannelId)
    ) {
      await this.communicationRotationService?.recordSend({
        workspaceId,
        messageChannelId: resolvedSender.messageChannelId,
      });
    }

    return dispatchResult;
  }

  async dispatchLinkedInConnectionStep({
    workspaceId,
    campaign,
    enrollment,
    step,
    person,
    schedule,
  }: {
    workspaceId: string;
    campaign: MessageCampaignWorkspaceEntity;
    enrollment: CampaignEnrollmentWorkspaceEntity;
    step: CampaignSendLinkedInConnectionStep;
    person: PersonWorkspaceEntity;
    schedule: CampaignSendingSchedule;
  }): Promise<CampaignStepDispatchResult> {
    const deliveryId = this.buildStepDeliveryId({
      campaignId: campaign.id,
      personId: person.id,
      stepId: step.id,
    });
    const resolvedSender = isNonEmptyString(step.settings.rotationGroupId)
      ? enrollment.context?.stepSenders?.[step.id]
      : undefined;
    const senderKey = resolvedSender?.senderKey ?? this.resolveSenderKey(step);
    const rawUrl = person.linkedinLink?.primaryLinkUrl ?? '';
    const vanitySlug = extractLinkedInVanitySlug(rawUrl);
    const recordedResult = await this.findRecordedResult(deliveryId);

    if (isDefined(recordedResult)) {
      return recordedResult;
    }

    if (!isDefined(vanitySlug)) {
      await this.upsertTerminalDelivery({
        deliveryId,
        campaignId: campaign.id,
        personId: person.id,
        enrollmentId: enrollment.id,
        stepId: step.id,
        channel: 'LINKEDIN_CONNECTION',
        senderKey,
        recipientEmail: '',
        state: CAMPAIGN_DELIVERY_STATE.SKIPPED,
        skipReason: CAMPAIGN_SKIP_REASON.MISSING_LINKEDIN_URL,
      });

      return {
        outcome: 'SKIPPED',
        deliveryId,
        reason: CAMPAIGN_SKIP_REASON.MISSING_LINKEDIN_URL,
        continueSequence: true,
      };
    }

    const normalizedUrl = normalizeLinkedInProfileUrl(rawUrl) ?? rawUrl;
    const messageChannelId =
      resolvedSender?.messageChannelId ?? step.settings.messageChannelId ?? '';

    if (!isNonEmptyString(messageChannelId)) {
      return {
        outcome: 'FAILED',
        deliveryId,
        error: 'LinkedIn message channel is not configured on this step',
      };
    }

    const [personVariables, senderVariables] = await Promise.all([
      this.campaignVariableService.buildVariablesForPerson(workspaceId, person),
      this.campaignVariableService.buildSenderVariables({
        workspaceId,
        messageChannelId,
      }),
    ]);
    const variables = { ...personVariables, ...senderVariables };
    const renderedNote = isNonEmptyString(step.settings.noteTemplate)
      ? renderCampaignTemplate(step.settings.noteTemplate, variables, {
          escapeValues: false,
        }).slice(0, 300)
      : undefined;
    const claimToken = await this.claimDelivery({
      deliveryId,
      campaignId: campaign.id,
      personId: person.id,
      enrollmentId: enrollment.id,
      stepId: step.id,
      channel: 'LINKEDIN_CONNECTION',
      senderKey,
      recipientEmail: normalizedUrl,
    });

    if (!isDefined(claimToken)) {
      return this.buildContestedClaimResult(deliveryId);
    }

    try {
      const result = await this.linkedInConnectionService.sendConnectionRequest(
        {
          workspaceId,
          messageChannelId,
          personId: person.id,
          linkedInUrl: normalizedUrl,
          note: renderedNote,
        },
      );

      await this.settleDelivery({
        deliveryId,
        claimToken,
        update: {
          state: CAMPAIGN_DELIVERY_STATE.SENT,
          sentAt: new Date(),
          providerMessageId: `linkedin-conn:${deliveryId}`,
          claimToken: null,
          claimExpiresAt: null,
        },
      });

      return {
        outcome: 'SENT',
        deliveryId,
        messageId: result.status,
      };
    } catch (error) {
      if (error instanceof LinkedInChannelException) {
        if (error.code === LinkedInChannelExceptionCode.RATE_LIMITED) {
          await this.releaseClaimBackToQueued({ deliveryId, claimToken });

          const retryAt = this.computeLinkedInDeferralTime(schedule);

          return {
            outcome: 'DEFER',
            retryAt,
            reason: error.message,
          };
        }

        const lowerMessage = error.message.toLowerCase();

        if (
          error.code === LinkedInChannelExceptionCode.INVALID_INPUT &&
          (lowerMessage.includes('already connected') ||
            lowerMessage.includes('already exists') ||
            lowerMessage.includes('pending'))
        ) {
          const isAlreadyConnected = lowerMessage.includes('already connected');

          await this.settleDelivery({
            deliveryId,
            claimToken,
            update: {
              state: CAMPAIGN_DELIVERY_STATE.SKIPPED,
              skipReason: CAMPAIGN_SKIP_REASON.ALREADY_CONNECTED,
              ...(isAlreadyConnected ? { acceptedAt: new Date() } : {}),
              claimToken: null,
              claimExpiresAt: null,
            },
          });

          return {
            outcome: 'SKIPPED',
            deliveryId,
            reason: CAMPAIGN_SKIP_REASON.ALREADY_CONNECTED,
            continueSequence: true,
          };
        }
      }

      const errorMessage =
        error instanceof Error ? error.message : String(error);

      await this.settleDelivery({
        deliveryId,
        claimToken,
        update: {
          state: CAMPAIGN_DELIVERY_STATE.FAILED,
          failureReason: CAMPAIGN_FAILURE_REASON.UNKNOWN,
          claimToken: null,
          claimExpiresAt: null,
        },
      });

      return {
        outcome: 'FAILED',
        deliveryId,
        error: errorMessage,
      };
    }
  }

  async dispatchLinkedInDmStep({
    workspaceId,
    campaign,
    enrollment,
    step,
    person,
    schedule,
  }: {
    workspaceId: string;
    campaign: MessageCampaignWorkspaceEntity;
    enrollment: CampaignEnrollmentWorkspaceEntity;
    step: CampaignSendLinkedInDmStep;
    person: PersonWorkspaceEntity;
    schedule: CampaignSendingSchedule;
  }): Promise<CampaignStepDispatchResult> {
    const deliveryId = this.buildStepDeliveryId({
      campaignId: campaign.id,
      personId: person.id,
      stepId: step.id,
    });
    const resolvedSender = isNonEmptyString(step.settings.rotationGroupId)
      ? enrollment.context?.stepSenders?.[step.id]
      : undefined;
    const senderKey = resolvedSender?.senderKey ?? this.resolveSenderKey(step);
    const rawUrl = person.linkedinLink?.primaryLinkUrl ?? '';
    const vanitySlug = extractLinkedInVanitySlug(rawUrl);
    const recordedResult = await this.findRecordedResult(deliveryId);

    if (isDefined(recordedResult)) {
      return recordedResult;
    }

    if (!isDefined(vanitySlug)) {
      await this.upsertTerminalDelivery({
        deliveryId,
        campaignId: campaign.id,
        personId: person.id,
        enrollmentId: enrollment.id,
        stepId: step.id,
        channel: 'LINKEDIN_DM',
        senderKey,
        recipientEmail: '',
        state: CAMPAIGN_DELIVERY_STATE.SKIPPED,
        skipReason: CAMPAIGN_SKIP_REASON.MISSING_LINKEDIN_URL,
      });

      return {
        outcome: 'SKIPPED',
        deliveryId,
        reason: CAMPAIGN_SKIP_REASON.MISSING_LINKEDIN_URL,
        continueSequence: true,
      };
    }

    const normalizedUrl = normalizeLinkedInProfileUrl(rawUrl) ?? rawUrl;
    const messageChannelId =
      resolvedSender?.messageChannelId ?? step.settings.messageChannelId ?? '';

    if (!isNonEmptyString(messageChannelId)) {
      return {
        outcome: 'FAILED',
        deliveryId,
        error: 'LinkedIn message channel is not configured on this step',
      };
    }

    const [personVariables, senderVariables] = await Promise.all([
      this.campaignVariableService.buildVariablesForPerson(workspaceId, person),
      this.campaignVariableService.buildSenderVariables({
        workspaceId,
        messageChannelId,
      }),
    ]);
    const variables = { ...personVariables, ...senderVariables };
    const renderedBody = renderCampaignTemplate(
      step.settings.bodyTemplate,
      variables,
      { escapeValues: false },
    );
    const claimToken = await this.claimDelivery({
      deliveryId,
      campaignId: campaign.id,
      personId: person.id,
      enrollmentId: enrollment.id,
      stepId: step.id,
      channel: 'LINKEDIN_DM',
      senderKey,
      recipientEmail: normalizedUrl,
    });

    if (!isDefined(claimToken)) {
      return this.buildContestedClaimResult(deliveryId);
    }

    try {
      const sent = await this.linkedInMessageSendService.startConversation({
        workspaceId,
        messageChannelId,
        personId: person.id,
        text: renderedBody,
        idempotencyKey: deliveryId,
        fallbackLinkedInUrl: normalizedUrl,
        allowQueueing: false,
      });

      const sentMessageId = sent.messageId;

      if (isDefined(sentMessageId)) {
        await this.recordAfterSend(deliveryId, () =>
          this.workspaceOrmManager
            .getRepositoryWithoutPermissionChecks(MessageWorkspaceEntity, {
              shouldSkipEventEmission: true,
            })
            .update(sentMessageId, { messageCampaignId: campaign.id }),
        );
      }

      await this.settleDelivery({
        deliveryId,
        claimToken,
        update: {
          state: CAMPAIGN_DELIVERY_STATE.SENT,
          sentAt: new Date(),
          providerMessageId: sent.messageId ?? `linkedin-dm:${deliveryId}`,
          messageId: sent.messageId ?? null,
          messageThreadId: sent.messageThreadId ?? null,
          claimToken: null,
          claimExpiresAt: null,
        },
      });

      return {
        outcome: 'SENT',
        deliveryId,
        messageId: sent.messageId ?? null,
        messageThreadId: sent.messageThreadId ?? null,
      };
    } catch (error) {
      if (error instanceof LinkedInChannelException) {
        if (error.code === LinkedInChannelExceptionCode.RATE_LIMITED) {
          await this.releaseClaimBackToQueued({ deliveryId, claimToken });

          const retryAt = this.computeLinkedInDeferralTime(schedule);

          return {
            outcome: 'DEFER',
            retryAt,
            reason: error.message,
          };
        }

        const lowerMessage = error.message.toLowerCase();

        if (
          step.settings.ifNotConnected === 'SKIP_STEP' &&
          (lowerMessage.includes('not connected') ||
            lowerMessage.includes('recipient'))
        ) {
          await this.settleDelivery({
            deliveryId,
            claimToken,
            update: {
              state: CAMPAIGN_DELIVERY_STATE.SKIPPED,
              skipReason: CAMPAIGN_SKIP_REASON.NOT_CONNECTED,
              claimToken: null,
              claimExpiresAt: null,
            },
          });

          return {
            outcome: 'SKIPPED',
            deliveryId,
            reason: CAMPAIGN_SKIP_REASON.NOT_CONNECTED,
            continueSequence: true,
          };
        }
      }

      const errorMessage =
        error instanceof Error ? error.message : String(error);

      await this.settleDelivery({
        deliveryId,
        claimToken,
        update: {
          state: CAMPAIGN_DELIVERY_STATE.FAILED,
          failureReason: CAMPAIGN_FAILURE_REASON.UNKNOWN,
          claimToken: null,
          claimExpiresAt: null,
        },
      });

      return {
        outcome: 'FAILED',
        deliveryId,
        error: errorMessage,
      };
    }
  }

  private async sendViaConnectedAccount({
    workspaceId,
    campaign,
    step,
    person,
    delivery,
    variables,
    inReplyTo,
  }: {
    workspaceId: string;
    campaign: MessageCampaignWorkspaceEntity;
    step: CampaignSendEmailStep;
    person: PersonWorkspaceEntity;
    delivery: CampaignDeliveryDraft;
    variables: Record<string, string>;
    inReplyTo?: string;
  }): Promise<CampaignStepDispatchResult> {
    const { deliveryId, recipientEmail } = delivery;
    const connectedAccountId = step.settings.connectedAccountId ?? '';

    if (!isNonEmptyString(connectedAccountId)) {
      return this.failDelivery({
        delivery,
        failureReason: CAMPAIGN_FAILURE_REASON.CONFIGURATION_ERROR,
        error: 'Connected email account is not configured on this step',
      });
    }

    const actorMetadata = {
      source: FieldActorSource.WORKFLOW,
      name: campaign.name || 'Campaign',
      workspaceMemberId: null,
      context: {},
    };
    let composedData;

    try {
      const rendered = await renderCampaignEmail({
        subjectTemplate: step.settings.subject,
        bodyTemplate: step.settings.bodyTemplate,
        variables,
      });
      const composed = await this.emailComposerService.composeEmail({
        parameters: {
          connectedAccountId,
          recipients: { to: recipientEmail },
          subject: rendered.subject,
          body: convertEmailBodyInputToEmailDocument({
            type: 'doc',
            content: [
              {
                type: 'paragraph',
                content: rendered.plainText
                  ? [{ type: 'text', text: rendered.plainText }]
                  : [],
              },
            ],
          }),
          inReplyTo,
        },
        context: {
          workspaceId,
          actorMetadata,
        },
        operation: EmailOperation.SEND,
      });

      if (!composed.success) {
        return this.failDelivery({
          delivery,
          failureReason: CAMPAIGN_FAILURE_REASON.CONFIGURATION_ERROR,
          error: 'Failed to compose email from connected account',
        });
      }

      const plainTextBody = rendered.plainText || composed.data.plainTextBody;
      const { html } = await this.applyTracking({
        workspaceId,
        senderEmail: composed.data.fromHandle,
        deliveryId,
        recipientEmail,
        step,
        subject: composed.data.sanitizedSubject,
        html: rendered.html || composed.data.sanitizedHtmlBody,
        text: plainTextBody,
      });

      composedData = {
        ...composed.data,
        sanitizedHtmlBody: html,
        plainTextBody,
      };
    } catch (error) {
      return this.failDelivery({
        delivery,
        failureReason: CAMPAIGN_FAILURE_REASON.TEMPORARY_ERROR,
        error: error instanceof Error ? error.message : String(error),
      });
    }

    const claimToken = await this.claimDelivery(delivery);

    if (!isDefined(claimToken)) {
      return this.buildContestedClaimResult(deliveryId);
    }

    let sendResult: Awaited<ReturnType<SendEmailService['sendComposedEmail']>>;

    try {
      sendResult = await this.sendEmailService.sendComposedEmail(
        composedData,
        deliveryId,
      );
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : String(error);

      this.logger.warn(
        `Connected-account email step ${step.id} failed for person ${person.id}: ${errorMessage}`,
      );

      await this.settleDelivery({
        deliveryId,
        claimToken,
        update: {
          state: CAMPAIGN_DELIVERY_STATE.FAILED,
          failureReason: CAMPAIGN_FAILURE_REASON.TEMPORARY_ERROR,
          claimToken: null,
          claimExpiresAt: null,
        },
      });

      return { outcome: 'FAILED', deliveryId, error: errorMessage };
    }

    let messageId: string | null = null;
    let messageThreadId: string | null = null;

    if (composedData.shouldPersistMessage) {
      await this.recordAfterSend(deliveryId, async () => {
        const persisted = await this.sendEmailService.persistSentMessage({
          sendResult,
          data: composedData,
          workspaceId,
          createdBy: actorMetadata,
        });

        messageId = persisted?.messageId ?? null;
        messageThreadId = persisted?.messageThreadId ?? null;

        if (!isDefined(persisted?.messageId)) {
          return;
        }

        await this.workspaceOrmManager
          .getRepositoryWithoutPermissionChecks(MessageWorkspaceEntity, {
            shouldSkipEventEmission: true,
          })
          .update(persisted.messageId, { messageCampaignId: campaign.id });

        await this.workspaceOrmManager
          .getRepositoryWithoutPermissionChecks(
            MessageParticipantWorkspaceEntity,
            { shouldSkipEventEmission: true },
          )
          .update(
            { messageId: persisted.messageId, personId: person.id },
            { messageCampaignId: campaign.id },
          );
      });
    }

    await this.settleDelivery({
      deliveryId,
      claimToken,
      update: {
        state: CAMPAIGN_DELIVERY_STATE.SENT,
        sentAt: new Date(),
        providerMessageId:
          sendResult.headerMessageId ?? `connected:${deliveryId}`,
        headerMessageId: sendResult.headerMessageId ?? null,
        messageId,
        messageThreadId,
        claimToken: null,
        claimExpiresAt: null,
      },
    });

    return {
      outcome: 'SENT',
      deliveryId,
      messageId,
      headerMessageId: sendResult.headerMessageId ?? null,
      messageThreadId,
    };
  }

  private async sendViaEmailGroup({
    workspaceId,
    campaign,
    step,
    person,
    delivery,
    variables,
    schedule,
    inReplyTo,
    parentMessageThreadId,
  }: {
    workspaceId: string;
    campaign: MessageCampaignWorkspaceEntity;
    step: CampaignSendEmailStep;
    person: PersonWorkspaceEntity;
    delivery: CampaignDeliveryDraft;
    variables: Record<string, string>;
    schedule: CampaignSendingSchedule;
    inReplyTo?: string;
    parentMessageThreadId?: string;
  }): Promise<CampaignStepDispatchResult> {
    const { deliveryId, recipientEmail } = delivery;
    const fromAddress = step.settings.fromAddress?.trim() ?? '';

    if (!isNonEmptyString(fromAddress)) {
      return this.failDelivery({
        delivery,
        failureReason: CAMPAIGN_FAILURE_REASON.CONFIGURATION_ERROR,
        error: 'Email group sender address is not configured on this step',
      });
    }

    const slotRefusal = await this.campaignSendSlotService.findSendSlotRefusal({
      workspaceId,
    });

    if (isDefined(slotRefusal)) {
      return {
        outcome: 'DEFER',
        retryAt: new Date(Date.now() + 15_000),
        reason: 'WORKSPACE_SEND_SLOT_THROTTLED',
      };
    }

    const channel = this.findChannelByAddress(
      await this.findEmailGroupChannels(workspaceId),
      fromAddress,
    );

    if (!isDefined(channel)) {
      return this.failDelivery({
        delivery,
        failureReason: CAMPAIGN_FAILURE_REASON.CONFIGURATION_ERROR,
        error: `Email group channel not found for ${fromAddress}`,
      });
    }

    let content;

    try {
      const rendered = await renderCampaignEmail({
        subjectTemplate: step.settings.subject,
        bodyTemplate: step.settings.bodyTemplate,
        variables,
      });

      content = {
        subject: rendered.subject,
        ...(await this.applyTracking({
          workspaceId,
          senderEmail: channel.connectedAccount.handle,
          deliveryId,
          recipientEmail,
          step,
          subject: rendered.subject,
          html: rendered.html,
          text: rendered.plainText,
        })),
      };
    } catch (error) {
      return this.failDelivery({
        delivery,
        failureReason: CAMPAIGN_FAILURE_REASON.TEMPORARY_ERROR,
        error: error instanceof Error ? error.message : String(error),
      });
    }

    const claimToken = await this.claimDelivery(delivery);

    if (!isDefined(claimToken)) {
      return this.buildContestedClaimResult(deliveryId);
    }

    const threadExternalId = buildCampaignThreadExternalId({
      messageId: deliveryId,
      fromAddress,
    });
    let sendResult: Awaited<
      ReturnType<EmailingDomainSenderService['sendEmail']>
    >;

    try {
      sendResult = await this.emailingDomainSenderService.sendEmail(
        workspaceId,
        channel.id,
        {
          from: fromAddress,
          to: [recipientEmail],
          subject: content.subject,
          html: content.html,
          text: content.text,
          sendKind: 'MARKETING',
          unsubscribeTopicId: step.settings.unsubscribeTopicId ?? undefined,
          deliveryReportEnvelopeId: deliveryId,
          headers: buildOutboundThreadingHeaders({
            threadExternalId,
            inReplyTo,
            references: inReplyTo ? [inReplyTo] : [],
          }),
        },
      );
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : String(error);

      if (/rate.?limit|throttl|too many requests/i.test(errorMessage)) {
        await this.releaseClaimBackToQueued({ deliveryId, claimToken });

        return {
          outcome: 'DEFER',
          retryAt: this.scheduleWindowService.computeNextEligibleSendTime({
            now: new Date(Date.now() + 60_000),
            schedule,
          }),
          reason: errorMessage,
        };
      }

      await this.settleDelivery({
        deliveryId,
        claimToken,
        update: {
          state: CAMPAIGN_DELIVERY_STATE.FAILED,
          failureReason: CAMPAIGN_FAILURE_REASON.TEMPORARY_ERROR,
          claimToken: null,
          claimExpiresAt: null,
        },
      });

      return { outcome: 'FAILED', deliveryId, error: errorMessage };
    }

    const newMessageThreadId = parentMessageThreadId ?? v4();
    const headerMessageId = sendResult.messageId ?? threadExternalId;
    const now = new Date();

    const isMessagePersisted = await this.recordAfterSend(deliveryId, () =>
      this.persistEmailGroupMessage({
        messageId: deliveryId,
        messageThreadId: newMessageThreadId,
        createThread: !isDefined(parentMessageThreadId),
        campaignId: campaign.id,
        messageChannelId: channel.id,
        fromAddress,
        recipientEmail,
        personId: person.id,
        subject: content.subject,
        text: content.text,
        headerMessageId,
        threadExternalId,
        sentAt: now,
      }),
    );
    const messageId = isMessagePersisted ? deliveryId : null;
    const messageThreadId = isMessagePersisted ? newMessageThreadId : null;

    await this.settleDelivery({
      deliveryId,
      claimToken,
      update: {
        state: CAMPAIGN_DELIVERY_STATE.SENT,
        sentAt: now,
        providerMessageId: sendResult.messageId ?? deliveryId,
        headerMessageId,
        messageId,
        messageThreadId,
        claimToken: null,
        claimExpiresAt: null,
      },
    });

    await this.recordAfterSend(deliveryId, () =>
      this.emailBillingService.billSentEmails({
        workspaceId,
        spenders: {},
        sentEmailCount: 1,
      }),
    );

    return {
      outcome: 'SENT',
      deliveryId,
      messageId,
      headerMessageId,
      messageThreadId,
    };
  }

  private async applyTracking({
    workspaceId,
    senderEmail,
    deliveryId,
    recipientEmail,
    step,
    subject,
    html,
    text,
  }: {
    workspaceId: string;
    senderEmail?: string | null;
    deliveryId: string;
    recipientEmail: string;
    step: CampaignSendEmailStep;
    subject: string;
    html: string;
    text: string;
  }): Promise<{ html: string; text: string }> {
    const { trackOpens, trackClicks } = step.settings;

    if (!trackOpens && !trackClicks) {
      return { html, text };
    }

    const senderDomain = isNonEmptyString(senderEmail)
      ? getDomainFromEmail(senderEmail)
      : undefined;

    const tracked = await this.campaignTrackingContentService
      .prepareBatch({
        workspaceId,
        senderDomain,
        template: { subject, html, text },
        plainTextSourceHtml: html,
        campaignVariables: [],
        recipients: [{ deliveryId, email: recipientEmail, replacements: {} }],
        isOpenTrackingAllowed: trackOpens,
        isClickTrackingAllowed: trackClicks,
      })
      .catch(() => null);

    if (!isDefined(tracked)) {
      return { html, text };
    }

    const replacements = tracked.replacementsByDeliveryId.get(deliveryId) ?? {};
    const fillTags = (template: string) =>
      Object.entries(replacements).reduce(
        (filled, [tag, value]) => filled.split(`{{${tag}}}`).join(value),
        template,
      );

    return {
      html: fillTags(tracked.template.html ?? html),
      text: fillTags(tracked.template.text ?? text),
    };
  }

  // The provider already has the message, so a bookkeeping error must not turn
  // a sent step into a failed or retried one.
  private async recordAfterSend(
    deliveryId: string,
    record: () => Promise<unknown>,
  ): Promise<boolean> {
    try {
      await record();

      return true;
    } catch (error) {
      this.logger.error(
        `Failed to record sent campaign delivery ${deliveryId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );

      return false;
    }
  }

  private async persistEmailGroupMessage({
    messageId,
    messageThreadId,
    createThread,
    campaignId,
    messageChannelId,
    fromAddress,
    recipientEmail,
    personId,
    subject,
    text,
    headerMessageId,
    threadExternalId,
    sentAt,
  }: {
    messageId: string;
    messageThreadId: string;
    createThread: boolean;
    campaignId: string;
    messageChannelId: string;
    fromAddress: string;
    recipientEmail: string;
    personId: string;
    subject: string;
    text: string;
    headerMessageId: string;
    threadExternalId: string;
    sentAt: Date;
  }): Promise<void> {
    if (createThread) {
      await this.workspaceOrmManager
        .getRepositoryWithoutPermissionChecks(MessageThreadWorkspaceEntity, {
          shouldSkipEventEmission: true,
        })
        .insert({ id: messageThreadId });
    }

    await this.workspaceOrmManager
      .getRepositoryWithoutPermissionChecks(MessageWorkspaceEntity, {
        shouldSkipEventEmission: true,
      })
      .insert({
        id: messageId,
        headerMessageId,
        messageThreadId,
        messageCampaignId: campaignId,
        subject,
        text,
        receivedAt: sentAt,
      });

    await this.workspaceOrmManager
      .getRepositoryWithoutPermissionChecks(
        MessageChannelMessageAssociationWorkspaceEntity,
        { shouldSkipEventEmission: true },
      )
      .insert({
        messageChannelId,
        messageId,
        messageExternalId: headerMessageId,
        messageThreadExternalId: threadExternalId,
        direction: MessageDirection.OUTGOING,
      });

    await this.workspaceOrmManager
      .getRepositoryWithoutPermissionChecks(MessageParticipantWorkspaceEntity, {
        shouldSkipEventEmission: true,
      })
      .insert([
        {
          messageId,
          role: MessageParticipantRole.FROM,
          handle: fromAddress,
        },
        {
          messageId,
          role: MessageParticipantRole.TO,
          handle: recipientEmail,
          personId,
          messageCampaignId: campaignId,
        },
      ]);
  }

  async findEmailGroupSenderIssue({
    workspaceId,
    sequence,
  }: {
    workspaceId: string;
    sequence: CampaignSequenceDefinition;
  }): Promise<string | null> {
    const fromAddresses = sequence.steps.flatMap((step) =>
      step.type === 'SEND_EMAIL' &&
      step.settings.senderType === 'EMAIL_GROUP' &&
      isDefined(step.settings.fromAddress)
        ? [step.settings.fromAddress]
        : [],
    );

    if (fromAddresses.length === 0) {
      return null;
    }

    const channels = await this.findEmailGroupChannels(workspaceId);
    const isLogDriver =
      this.twentyConfigService.get('EMAILING_DOMAIN_DRIVER') ===
      EmailingDomainDriver.LOG;

    for (const fromAddress of fromAddresses) {
      const channel = this.findChannelByAddress(channels, fromAddress);

      if (!isDefined(channel)) {
        return `No email channel is configured for ${fromAddress}`;
      }

      if (
        !isLogDriver &&
        !isDefined(channel.connectedAccount?.connectionParameters?.SMTP)
      ) {
        return `SMTP is not configured for ${fromAddress}`;
      }
    }

    return null;
  }

  private findEmailGroupChannels(
    workspaceId: string,
  ): Promise<MessageChannelEntity[]> {
    return this.messageChannelRepository.find({
      where: { workspaceId, type: MessageChannelType.EMAIL_GROUP },
      relations: { connectedAccount: true },
    });
  }

  private findChannelByAddress(
    channels: MessageChannelEntity[],
    address: string,
  ): MessageChannelEntity | undefined {
    const normalizedAddress = address.trim().toLowerCase();

    return channels.find(
      (channel) =>
        channel.connectedAccount?.handle?.trim().toLowerCase() ===
          normalizedAddress ||
        channel.handle?.trim().toLowerCase() === normalizedAddress,
    );
  }

  private async findRecordedResult(
    deliveryId: string,
  ): Promise<CampaignStepDispatchResult | null> {
    const repo = this.workspaceOrmManager.getRepositoryWithoutPermissionChecks(
      CampaignDeliveryWorkspaceEntity,
      { shouldSkipEventEmission: true },
    );
    const delivery = await repo.findOneBy({ id: deliveryId });
    const result = buildRecordedDeliveryResult({ delivery, now: new Date() });

    if (
      delivery?.state === CAMPAIGN_DELIVERY_STATE.SENDING &&
      result?.outcome === 'FAILED'
    ) {
      await repo.update(
        { id: deliveryId, state: CAMPAIGN_DELIVERY_STATE.SENDING },
        {
          state: CAMPAIGN_DELIVERY_STATE.FAILED,
          failureReason: CAMPAIGN_FAILURE_REASON.CLAIM_EXPIRED,
          claimToken: null,
          claimExpiresAt: null,
        },
      );
    }

    return result;
  }

  private async buildContestedClaimResult(
    deliveryId: string,
  ): Promise<CampaignStepDispatchResult> {
    return (
      (await this.findRecordedResult(deliveryId)) ?? {
        outcome: 'DEFER',
        retryAt: new Date(Date.now() + 60_000),
        reason: 'DELIVERY_CLAIMED',
      }
    );
  }

  private async claimDelivery({
    deliveryId,
    campaignId,
    personId,
    enrollmentId,
    stepId,
    channel,
    senderKey,
    recipientEmail,
  }: CampaignDeliveryDraft): Promise<string | null> {
    const repo = this.workspaceOrmManager.getRepositoryWithoutPermissionChecks(
      CampaignDeliveryWorkspaceEntity,
      { shouldSkipEventEmission: true },
    );

    const existing = await repo.findOneBy({ id: deliveryId });
    const claimToken = v4();
    const claimExpiresAt = new Date(
      Date.now() + CAMPAIGN_DELIVERY_CLAIM_TTL_MS,
    );

    if (!isDefined(existing)) {
      await repo.insert({
        id: deliveryId,
        campaignId,
        personId,
        enrollmentId,
        stepId,
        channel,
        senderKey,
        recipientEmail,
        state: CAMPAIGN_DELIVERY_STATE.SENDING,
        claimToken,
        claimExpiresAt,
      });

      return claimToken;
    }

    const result = await repo.update(
      { id: deliveryId, state: CAMPAIGN_DELIVERY_STATE.QUEUED },
      {
        state: CAMPAIGN_DELIVERY_STATE.SENDING,
        claimToken,
        claimExpiresAt,
      },
    );

    return (result.affected ?? 0) > 0 ? claimToken : null;
  }

  private async failDelivery({
    delivery,
    failureReason,
    error,
  }: {
    delivery: CampaignDeliveryDraft;
    failureReason: CampaignFailureReason;
    error: string;
  }): Promise<CampaignStepDispatchResult> {
    await this.upsertTerminalDelivery({
      ...delivery,
      state: CAMPAIGN_DELIVERY_STATE.FAILED,
      failureReason,
    });

    return { outcome: 'FAILED', deliveryId: delivery.deliveryId, error };
  }

  private async upsertTerminalDelivery({
    deliveryId,
    campaignId,
    personId,
    enrollmentId,
    stepId,
    channel,
    senderKey,
    recipientEmail,
    ...terminalState
  }: CampaignDeliveryDraft &
    (
      | {
          state: typeof CAMPAIGN_DELIVERY_STATE.SKIPPED;
          skipReason: CampaignSkipReason;
        }
      | {
          state: typeof CAMPAIGN_DELIVERY_STATE.FAILED;
          failureReason: CampaignFailureReason;
        }
    )): Promise<void> {
    const repo = this.workspaceOrmManager.getRepositoryWithoutPermissionChecks(
      CampaignDeliveryWorkspaceEntity,
      { shouldSkipEventEmission: true },
    );

    const existing = await repo.findOneBy({ id: deliveryId });

    if (isDefined(existing)) {
      await repo.update(
        { id: deliveryId, state: CAMPAIGN_DELIVERY_STATE.QUEUED },
        terminalState,
      );

      return;
    }

    await repo.insert({
      id: deliveryId,
      campaignId,
      personId,
      enrollmentId,
      stepId,
      channel,
      senderKey,
      recipientEmail,
      ...terminalState,
    });
  }

  private async settleDelivery({
    deliveryId,
    claimToken,
    update,
  }: {
    deliveryId: string;
    claimToken: string;
    update: Partial<CampaignDeliveryWorkspaceEntity>;
  }): Promise<void> {
    await this.workspaceOrmManager
      .getRepositoryWithoutPermissionChecks(CampaignDeliveryWorkspaceEntity, {
        shouldSkipEventEmission: true,
      })
      .update({ id: deliveryId, claimToken }, update);
  }

  private async releaseClaimBackToQueued({
    deliveryId,
    claimToken,
  }: {
    deliveryId: string;
    claimToken: string;
  }): Promise<void> {
    await this.settleDelivery({
      deliveryId,
      claimToken,
      update: {
        state: CAMPAIGN_DELIVERY_STATE.QUEUED,
        claimToken: null,
        claimExpiresAt: null,
      },
    });
  }

  private computeLinkedInDeferralTime(schedule: CampaignSendingSchedule): Date {
    // Defer 15 minutes or to the next sending window when LinkedIn safety guard rate-limits.
    const candidate = new Date(Date.now() + 15 * 60_000);

    return this.scheduleWindowService.computeNextEligibleSendTime({
      now: candidate,
      schedule,
    });
  }
}
