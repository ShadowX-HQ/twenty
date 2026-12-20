import { forwardRef, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { CoreCommonApiModule } from 'src/engine/api/common/core-common-api.module';
import { ActorModule } from 'src/engine/core-modules/actor/actor.module';
import { CacheLockModule } from 'src/engine/core-modules/cache-lock/cache-lock.module';
import { UserWorkspaceModule } from 'src/engine/core-modules/user-workspace/user-workspace.module';
import { AddPeopleToMessageListJobService } from 'src/modules/emailing/services/add-people-to-message-list-job.service';
import { AddPeopleToMessageListService } from 'src/modules/emailing/services/add-people-to-message-list.service';
import { ApplicationModule } from 'src/engine/core-modules/application/application.module';
import { BillingModule } from 'src/engine/core-modules/billing/billing.module';
import { EmailingDomainModule } from 'src/engine/core-modules/emailing-domain/emailing-domain.module';
import { ShortLinkModule } from 'src/engine/core-modules/short-link/short-link.module';
import { CoreWorkflowServicesModule } from 'src/engine/core-modules/workflow/core-workflow-services.module';
import { LinkedInChannelModule } from 'src/modules/messaging/linkedin/linkedin-channel.module';
import { PendingWakeUpModule } from 'src/engine/core-modules/pending-wake-up/pending-wake-up.module';
import { RedisClientModule } from 'src/engine/core-modules/redis-client/redis-client.module';
import { ToolModule } from 'src/engine/core-modules/tool/tool.module';
import { MessagingSendManagerModule } from 'src/modules/messaging/message-outbound-manager/messaging-send-manager.module';
import { ClickHouseModule } from 'src/database/clickhouse/clickhouse.module';
import { MetricsModule } from 'src/engine/core-modules/metrics/metrics.module';
import { UnsubscribeTopicEntity } from 'src/engine/core-modules/emailing-domain/unsubscribe-topic.entity';
import { FileModule } from 'src/engine/core-modules/file/file.module';
import { MessageChannelEntity } from 'src/engine/metadata-modules/message-channel/entities/message-channel.entity';
import { WorkspaceEntity } from 'src/engine/core-modules/workspace/workspace.entity';
import { CommunicationRotationGroupMetadataModule } from 'src/engine/metadata-modules/communication-rotation-group/communication-rotation-group-metadata.module';
import { ConnectedAccountMetadataModule } from 'src/engine/metadata-modules/connected-account/connected-account-metadata.module';
import { MessageChannelMetadataModule } from 'src/engine/metadata-modules/message-channel/message-channel-metadata.module';
import { PermissionsModule } from 'src/engine/permissions/permissions.module';
import { WorkspaceManyOrAllFlatEntityMapsCacheModule } from 'src/engine/metadata-modules/flat-entity/services/workspace-many-or-all-flat-entity-maps-cache.module';
import { provideWorkspaceScopedRepository } from 'src/engine/twenty-orm/workspace-scoped-repository/provide-workspace-scoped-repository';
import { ViewModule } from 'src/engine/metadata-modules/view/view.module';
import { WorkspaceCacheModule } from 'src/engine/workspace-cache/workspace-cache.module';
import { UsageLimitModule } from 'src/engine/core-modules/usage-limit/usage-limit.module';
import { CampaignTrackingController } from 'src/modules/emailing/controllers/campaign-tracking.controller';
import { UnsubscribeController } from 'src/modules/emailing/controllers/unsubscribe.controller';
import { RecordCampaignEngagementJob } from 'src/modules/emailing/jobs/record-campaign-engagement.job';
import { CampaignEngagementCaptureService } from 'src/modules/emailing/services/campaign-engagement-capture.service';
import { CampaignEngagementEventService } from 'src/modules/emailing/services/campaign-engagement-event.service';
import { CampaignEngagementRecordingService } from 'src/modules/emailing/services/campaign-engagement-recording.service';
import { CampaignTrackingContentService } from 'src/modules/emailing/services/campaign-tracking-content.service';
import { ReconcileCampaignStatsCronCommand } from 'src/modules/emailing/crons/commands/reconcile-campaign-stats.cron.command';
import { ReconcileCampaignStatsCronJob } from 'src/modules/emailing/crons/jobs/reconcile-campaign-stats.cron.job';
import { MessageListResolver } from 'src/modules/emailing/resolvers/message-list.resolver';
import { MessageSuppressionResolver } from 'src/modules/emailing/resolvers/message-suppression.resolver';
import { UnsubscribeTopicResolver } from 'src/modules/emailing/resolvers/unsubscribe-topic.resolver';
import { CampaignImageService } from 'src/modules/emailing/services/campaign-image.service';
import { CampaignSendingWorkspaceService } from 'src/modules/emailing/services/campaign-sending-workspace.service';
import { CampaignVariableService } from 'src/modules/emailing/services/campaign-variable.service';
import { ThrottlerModule } from 'src/engine/core-modules/throttler/throttler.module';
import { EmailBillingService } from 'src/modules/emailing/services/email-billing.service';
import { EmailingDomainSenderService } from 'src/modules/emailing/services/emailing-domain-sender.service';
import { MessageCampaignStatisticsService } from 'src/modules/emailing/services/message-campaign-statistics.service';
import { MessageListMemberCampaignStatusService } from 'src/modules/emailing/services/message-list-member-campaign-status.service';
import { CampaignDeliveryReportAuditService } from 'src/modules/emailing/services/campaign-delivery-report-audit.service';
import { CampaignDeliveryStatusReportService } from 'src/modules/emailing/services/campaign-delivery-status-report.service';
import { ProcessCampaignDeliveryStatusReportsJob } from 'src/modules/emailing/jobs/process-campaign-delivery-status-reports.job';
import { MessageCampaignDeliveryFeedbackService } from 'src/modules/emailing/services/message-campaign-delivery-feedback.service';
import { CampaignSendSlotService } from 'src/modules/emailing/services/campaign-send-slot.service';
import { MessageListDuplicationService } from 'src/modules/emailing/services/message-list-duplication.service';
import { MessageSuppressionService } from 'src/modules/emailing/services/message-suppression.service';
import { UnsubscribeTopicService } from 'src/modules/emailing/services/unsubscribe-topic.service';
import { UnsubscribePreferencesService } from 'src/modules/emailing/services/unsubscribe-preferences.service';
import { CheckCampaignLaunchTool } from 'src/modules/emailing/tools/check-campaign-launch.tool';
import { CreateCampaignSuppressionTool } from 'src/modules/emailing/tools/create-campaign-suppression.tool';
import { CreateMessageListMembersTool } from 'src/modules/emailing/tools/create-message-list-members.tool';
import { DeleteCampaignSuppressionTool } from 'src/modules/emailing/tools/delete-campaign-suppression.tool';
import { DeleteUnsubscribeTopicTool } from 'src/modules/emailing/tools/delete-unsubscribe-topic.tool';
import { DuplicateMessageListTool } from 'src/modules/emailing/tools/duplicate-message-list.tool';
import { ListCampaignSuppressionsTool } from 'src/modules/emailing/tools/list-campaign-suppressions.tool';
import { ListUnsubscribeTopicsTool } from 'src/modules/emailing/tools/list-unsubscribe-topics.tool';
import { SaveUnsubscribeTopicTool } from 'src/modules/emailing/tools/save-unsubscribe-topic.tool';
import { GetCampaignOverviewTool } from 'src/modules/emailing/tools/get-campaign-overview.tool';
import { GetCampaignSequenceTool } from 'src/modules/emailing/tools/get-campaign-sequence.tool';
import { LaunchCampaignSequenceTool } from 'src/modules/emailing/tools/launch-campaign-sequence.tool';
import { ListCampaignSendingOptionsTool } from 'src/modules/emailing/tools/list-campaign-sending-options.tool';
import { ManageCampaignSequenceStatusTool } from 'src/modules/emailing/tools/manage-campaign-sequence-status.tool';
import { SaveCampaignSequenceTool } from 'src/modules/emailing/tools/save-campaign-sequence.tool';
import { SendCampaignTestTool } from 'src/modules/emailing/tools/send-campaign-test.tool';
import { AdvanceCampaignEnrollmentJob } from 'src/modules/emailing/sequence/jobs/advance-campaign-enrollment.job';
import { DetectCampaignRepliesJob } from 'src/modules/emailing/sequence/jobs/detect-campaign-replies.job';
import { MaterializeCampaignEnrollmentsJob } from 'src/modules/emailing/sequence/jobs/materialize-campaign-enrollments.job';
import { StopRemovedListMemberEnrollmentsJob } from 'src/modules/emailing/sequence/jobs/stop-removed-list-member-enrollments.job';
import { CampaignListMembershipListener } from 'src/modules/emailing/sequence/listeners/campaign-list-membership.listener';
import { CampaignSequenceResolver } from 'src/modules/emailing/sequence/resolvers/campaign-sequence.resolver';
import { CampaignConditionEvaluatorService } from 'src/modules/emailing/sequence/services/campaign-condition-evaluator.service';
import { CampaignEngagementSignalService } from 'src/modules/emailing/sequence/services/campaign-engagement-signal.service';
import { CAMPAIGN_ENGAGEMENT_SIGNAL_TOKEN } from 'src/modules/emailing/sequence/constants/campaign-sequence.constants';
import { CampaignEnrollmentRecoveryCronCommand } from 'src/modules/emailing/crons/commands/campaign-enrollment-recovery.cron.command';
import { CampaignEnrollmentRecoveryCronJob } from 'src/modules/emailing/crons/jobs/campaign-enrollment-recovery.cron.job';
import { RecoverWorkspaceCampaignEnrollmentsJob } from 'src/modules/emailing/sequence/jobs/recover-workspace-campaign-enrollments.job';
import { CampaignEnrollmentQueueService } from 'src/modules/emailing/sequence/services/campaign-enrollment-queue.service';
import { CampaignEnrollmentRecoveryService } from 'src/modules/emailing/sequence/services/campaign-enrollment-recovery.service';
import { CampaignEnrollmentStateService } from 'src/modules/emailing/sequence/services/campaign-enrollment-state.service';
import { CampaignEnrollmentWakeUpHandler } from 'src/modules/emailing/sequence/services/campaign-enrollment-wake-up.handler';
import { CampaignLinkedInAcceptanceService } from 'src/modules/emailing/sequence/services/campaign-linkedin-acceptance.service';
import { CampaignReplyDetectionService } from 'src/modules/emailing/sequence/services/campaign-reply-detection.service';
import { CampaignScheduleWindowService } from 'src/modules/emailing/sequence/services/campaign-schedule-window.service';
import { CampaignSendPacerService } from 'src/modules/emailing/sequence/services/campaign-send-pacer.service';
import { CampaignSequenceExecutionService } from 'src/modules/emailing/sequence/services/campaign-sequence-execution.service';
import { CampaignSequenceLifecycleService } from 'src/modules/emailing/sequence/services/campaign-sequence-lifecycle.service';
import { CampaignSequenceReportService } from 'src/modules/emailing/sequence/services/campaign-sequence-report.service';
import { CampaignStepTestSendService } from 'src/modules/emailing/sequence/services/campaign-step-test-send.service';
import { CampaignStepDispatchService } from 'src/modules/emailing/sequence/services/campaign-step-dispatch.service';
import { CampaignWorkflowActionService } from 'src/modules/emailing/sequence/services/campaign-workflow-action.service';
import { WorkflowVersionValidationModule } from 'src/modules/workflow/workflow-builder/workflow-validation/workflow-version-validation.module';
import { WorkflowRunModule } from 'src/modules/workflow/workflow-runner/workflow-run/workflow-run.module';

@Module({
  imports: [
    ActorModule,
    ApplicationModule,
    CacheLockModule,
    CoreCommonApiModule,
    UserWorkspaceModule,
    EmailingDomainModule,
    ThrottlerModule,
    CommunicationRotationGroupMetadataModule,
    ConnectedAccountMetadataModule,
    MessageChannelMetadataModule,
    FileModule,
    PermissionsModule,
    BillingModule,
    WorkspaceCacheModule,
    WorkspaceManyOrAllFlatEntityMapsCacheModule,
    ViewModule,
    UsageLimitModule,
    ClickHouseModule,
    MetricsModule,
    ShortLinkModule,
    forwardRef(() => CoreWorkflowServicesModule),
    LinkedInChannelModule,
    PendingWakeUpModule,
    RedisClientModule,
    ToolModule,
    MessagingSendManagerModule,
    WorkflowRunModule,
    WorkflowVersionValidationModule,
    TypeOrmModule.forFeature([
      MessageChannelEntity,
      UnsubscribeTopicEntity,
      WorkspaceEntity,
    ]),
  ],
  controllers: [UnsubscribeController, CampaignTrackingController],
  providers: [
    CampaignImageService,
    CampaignVariableService,
    EmailBillingService,
    CampaignSendSlotService,
    MessageCampaignDeliveryFeedbackService,
    CampaignDeliveryStatusReportService,
    CampaignDeliveryReportAuditService,
    ProcessCampaignDeliveryStatusReportsJob,
    MessageCampaignStatisticsService,
    MessageListMemberCampaignStatusService,
    MessageSuppressionService,
    UnsubscribePreferencesService,
    UnsubscribeTopicService,
    EmailingDomainSenderService,
    SaveCampaignSequenceTool,
    GetCampaignSequenceTool,
    ListCampaignSendingOptionsTool,
    CheckCampaignLaunchTool,
    LaunchCampaignSequenceTool,
    ManageCampaignSequenceStatusTool,
    GetCampaignOverviewTool,
    SendCampaignTestTool,
    ListCampaignSuppressionsTool,
    CreateCampaignSuppressionTool,
    DeleteCampaignSuppressionTool,
    CreateMessageListMembersTool,
    DuplicateMessageListTool,
    ListUnsubscribeTopicsTool,
    SaveUnsubscribeTopicTool,
    DeleteUnsubscribeTopicTool,
    MessageListDuplicationService,
    AddPeopleToMessageListService,
    AddPeopleToMessageListJobService,
    MessageListResolver,
    MessageSuppressionResolver,
    UnsubscribeTopicResolver,
    CampaignTrackingContentService,
    CampaignEngagementCaptureService,
    CampaignEngagementRecordingService,
    CampaignEngagementEventService,
    RecordCampaignEngagementJob,
    provideWorkspaceScopedRepository(UnsubscribeTopicEntity),
    CampaignSendingWorkspaceService,
    ReconcileCampaignStatsCronCommand,
    ReconcileCampaignStatsCronJob,
    CampaignScheduleWindowService,
    CampaignSendPacerService,
    CampaignConditionEvaluatorService,
    CampaignStepDispatchService,
    CampaignStepTestSendService,
    CampaignWorkflowActionService,
    CampaignEnrollmentStateService,
    CampaignEnrollmentQueueService,
    CampaignEnrollmentRecoveryService,
    RecoverWorkspaceCampaignEnrollmentsJob,
    CampaignEnrollmentRecoveryCronJob,
    CampaignEnrollmentRecoveryCronCommand,
    CampaignSequenceExecutionService,
    CampaignSequenceLifecycleService,
    CampaignSequenceReportService,
    CampaignEnrollmentWakeUpHandler,
    CampaignEngagementSignalService,
    {
      provide: CAMPAIGN_ENGAGEMENT_SIGNAL_TOKEN,
      useExisting: CampaignEngagementSignalService,
    },
    CampaignReplyDetectionService,
    CampaignLinkedInAcceptanceService,
    AdvanceCampaignEnrollmentJob,
    MaterializeCampaignEnrollmentsJob,
    StopRemovedListMemberEnrollmentsJob,
    CampaignListMembershipListener,
    DetectCampaignRepliesJob,
    CampaignSequenceResolver,
  ],
  exports: [
    AddPeopleToMessageListService,
    EmailingDomainSenderService,
    CampaignDeliveryReportAuditService,
    MessageCampaignDeliveryFeedbackService,
    MessageCampaignStatisticsService,
    MessageListMemberCampaignStatusService,
    MessageSuppressionService,
    CampaignSequenceLifecycleService,
    CampaignSequenceExecutionService,
    CampaignEngagementSignalService,
    {
      provide: CAMPAIGN_ENGAGEMENT_SIGNAL_TOKEN,
      useExisting: CampaignEngagementSignalService,
    },
    CampaignEnrollmentRecoveryCronCommand,
    ReconcileCampaignStatsCronCommand,
  ],
})
export class EmailingModule {}
