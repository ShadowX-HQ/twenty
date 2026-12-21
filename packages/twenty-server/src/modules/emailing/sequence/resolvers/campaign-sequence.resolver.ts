import { UseFilters, UseGuards, UsePipes } from '@nestjs/common';
import { Args, Int, Mutation, Query } from '@nestjs/graphql';

import { type CampaignActivityType } from 'twenty-shared/types';
import { isDefined } from 'twenty-shared/utils';

import { MetadataResolver } from 'src/engine/api/graphql/graphql-config/decorators/metadata-resolver.decorator';
import { UUIDScalarType } from 'src/engine/api/graphql/workspace-schema-builder/graphql-types/scalars';
import { AuthGraphqlApiExceptionFilter } from 'src/engine/core-modules/auth/filters/auth-graphql-api-exception.filter';
import { EmailGroupAccessGraphqlApiExceptionFilter } from 'src/engine/core-modules/emailing-domain/filters/email-group-access-graphql-api-exception.filter';
import { EmailingDomainGraphqlApiExceptionFilter } from 'src/engine/core-modules/emailing-domain/filters/emailing-domain-graphql-api-exception.filter';
import { ResolverValidationPipe } from 'src/engine/core-modules/graphql/pipes/resolver-validation.pipe';
import { UsageLimitGraphqlApiExceptionFilter } from 'src/engine/core-modules/usage-limit/filters/usage-limit-graphql-api-exception.filter';
import { WorkspaceEntity } from 'src/engine/core-modules/workspace/workspace.entity';
import { type WorkspaceAuthContext } from 'src/engine/core-modules/auth/types/workspace-auth-context.type';
import { AuthContext } from 'src/engine/decorators/auth/auth-context.decorator';
import { AuthUserWorkspaceId } from 'src/engine/decorators/auth/auth-user-workspace-id.decorator';
import { AuthWorkspace } from 'src/engine/decorators/auth/auth-workspace.decorator';
import { AccessPolicyGuard } from 'src/engine/guards/access-policy.guard';
import { buildSystemAuthContext } from 'src/engine/twenty-orm/utils/build-system-auth-context.util';
import { WorkspaceOrmManager } from 'src/engine/twenty-orm/workspace-orm.manager';
import { MESSAGE_CAMPAIGN_READ_ACCESS_POLICY } from 'src/modules/emailing/constants/message-campaign-read-access-policy.constant';
import { MESSAGE_CAMPAIGN_SEND_ACCESS_POLICY } from 'src/modules/emailing/constants/message-campaign-send-access-policy.constant';
import { MESSAGE_CAMPAIGN_WRITE_ACCESS_POLICY } from 'src/modules/emailing/constants/message-campaign-write-access-policy.constant';
import {
  CampaignActivityEventDTO,
  CampaignEnrollmentItemDTO,
  CampaignLaunchCheckDTO,
  CampaignOverviewDTO,
  CampaignSequenceActionOutputDTO,
  CampaignStepMetricsDTO,
  EnsureMessageCampaignWorkflowOutputDTO,
  LaunchMessageCampaignSequenceInput,
  MessageCampaignSequenceActionInput,
  SaveMessageCampaignSequenceInput,
  SendMessageCampaignStepTestInput,
  SendMessageCampaignStepTestOutputDTO,
  StopCampaignEnrollmentInput,
  SetMessageCampaignEnrollmentModeInput,
  SetMessageCampaignEnrollmentModeOutputDTO,
} from 'src/modules/emailing/sequence/dtos/campaign-sequence.dto';
import { CampaignSequenceLifecycleService } from 'src/modules/emailing/sequence/services/campaign-sequence-lifecycle.service';
import { CampaignSequenceReportService } from 'src/modules/emailing/sequence/services/campaign-sequence-report.service';
import { CampaignStepTestSendService } from 'src/modules/emailing/sequence/services/campaign-step-test-send.service';
import { CampaignEnrollmentWorkspaceEntity } from 'src/modules/emailing/standard-objects/campaign-enrollment.workspace-entity';

@UseFilters(
  EmailGroupAccessGraphqlApiExceptionFilter,
  EmailingDomainGraphqlApiExceptionFilter,
  AuthGraphqlApiExceptionFilter,
  UsageLimitGraphqlApiExceptionFilter,
)
@UsePipes(ResolverValidationPipe)
@MetadataResolver()
export class CampaignSequenceResolver {
  constructor(
    private readonly lifecycleService: CampaignSequenceLifecycleService,
    private readonly reportService: CampaignSequenceReportService,
    private readonly campaignStepTestSendService: CampaignStepTestSendService,
    private readonly workspaceOrmManager: WorkspaceOrmManager,
  ) {}

  @Mutation(() => EnsureMessageCampaignWorkflowOutputDTO)
  @UseGuards(AccessPolicyGuard(MESSAGE_CAMPAIGN_WRITE_ACCESS_POLICY))
  async ensureMessageCampaignWorkflow(
    @Args('input') input: MessageCampaignSequenceActionInput,
    @AuthWorkspace() currentWorkspace: WorkspaceEntity,
    @AuthContext() authContext: WorkspaceAuthContext,
  ): Promise<EnsureMessageCampaignWorkflowOutputDTO> {
    return this.lifecycleService.ensureCampaignWorkflow({
      workspaceId: currentWorkspace.id,
      authContext,
      campaignId: input.campaignId,
    });
  }

  @Mutation(() => CampaignSequenceActionOutputDTO)
  @UseGuards(AccessPolicyGuard(MESSAGE_CAMPAIGN_WRITE_ACCESS_POLICY))
  async saveMessageCampaignSequence(
    @Args('input') input: SaveMessageCampaignSequenceInput,
    @AuthWorkspace() currentWorkspace: WorkspaceEntity,
    @AuthContext() authContext: WorkspaceAuthContext,
  ): Promise<CampaignSequenceActionOutputDTO> {
    const updated = await this.lifecycleService.saveSequence({
      workspaceId: currentWorkspace.id,
      authContext,
      campaignId: input.campaignId,
      sequenceDefinition: input.sequenceDefinition,
      sendingSchedule: input.sendingSchedule,
    });

    return {
      campaignId: updated.id,
      status: updated.status,
    };
  }

  @Mutation(() => CampaignSequenceActionOutputDTO)
  @UseGuards(AccessPolicyGuard(MESSAGE_CAMPAIGN_SEND_ACCESS_POLICY))
  async launchMessageCampaignSequence(
    @Args('input') input: LaunchMessageCampaignSequenceInput,
    @AuthWorkspace() currentWorkspace: WorkspaceEntity,
    @AuthUserWorkspaceId() userWorkspaceId: string,
  ): Promise<CampaignSequenceActionOutputDTO> {
    return this.lifecycleService.launchSequence({
      workspaceId: currentWorkspace.id,
      userWorkspaceId,
      campaignId: input.campaignId,
      scheduledAt: input.scheduledAt,
    });
  }

  @Mutation(() => CampaignSequenceActionOutputDTO)
  @UseGuards(AccessPolicyGuard(MESSAGE_CAMPAIGN_SEND_ACCESS_POLICY))
  async pauseMessageCampaignSequence(
    @Args('input') input: MessageCampaignSequenceActionInput,
    @AuthWorkspace() currentWorkspace: WorkspaceEntity,
  ): Promise<CampaignSequenceActionOutputDTO> {
    return this.lifecycleService.pauseSequence({
      workspaceId: currentWorkspace.id,
      campaignId: input.campaignId,
    });
  }

  @Mutation(() => SendMessageCampaignStepTestOutputDTO)
  @UseGuards(AccessPolicyGuard(MESSAGE_CAMPAIGN_WRITE_ACCESS_POLICY))
  async sendMessageCampaignStepTest(
    @Args('input') input: SendMessageCampaignStepTestInput,
    @AuthWorkspace() currentWorkspace: WorkspaceEntity,
    @AuthUserWorkspaceId({ allowUndefined: true })
    userWorkspaceId: string | undefined,
  ): Promise<SendMessageCampaignStepTestOutputDTO> {
    await this.campaignStepTestSendService.sendStepTest({
      workspaceId: currentWorkspace.id,
      userWorkspaceId,
      campaignId: input.campaignId,
      stepId: input.stepId,
      toAddress: input.toAddress,
      subject: input.subject,
      body: input.body,
    });

    return { success: true };
  }

  @Mutation(() => SetMessageCampaignEnrollmentModeOutputDTO)
  @UseGuards(AccessPolicyGuard(MESSAGE_CAMPAIGN_SEND_ACCESS_POLICY))
  async setMessageCampaignEnrollmentMode(
    @Args('input') input: SetMessageCampaignEnrollmentModeInput,
    @AuthWorkspace() currentWorkspace: WorkspaceEntity,
  ): Promise<SetMessageCampaignEnrollmentModeOutputDTO> {
    return this.lifecycleService.setEnrollmentMode({
      workspaceId: currentWorkspace.id,
      campaignId: input.campaignId,
      enrollmentMode: input.enrollmentMode,
    });
  }

  @Mutation(() => CampaignSequenceActionOutputDTO)
  @UseGuards(AccessPolicyGuard(MESSAGE_CAMPAIGN_SEND_ACCESS_POLICY))
  async resumeMessageCampaignSequence(
    @Args('input') input: MessageCampaignSequenceActionInput,
    @AuthWorkspace() currentWorkspace: WorkspaceEntity,
  ): Promise<CampaignSequenceActionOutputDTO> {
    return this.lifecycleService.resumeSequence({
      workspaceId: currentWorkspace.id,
      campaignId: input.campaignId,
    });
  }

  @Mutation(() => CampaignSequenceActionOutputDTO)
  @UseGuards(AccessPolicyGuard(MESSAGE_CAMPAIGN_SEND_ACCESS_POLICY))
  async cancelMessageCampaignSequence(
    @Args('input') input: MessageCampaignSequenceActionInput,
    @AuthWorkspace() currentWorkspace: WorkspaceEntity,
  ): Promise<CampaignSequenceActionOutputDTO> {
    return this.lifecycleService.cancelSequence({
      workspaceId: currentWorkspace.id,
      campaignId: input.campaignId,
    });
  }

  @Mutation(() => Boolean)
  @UseGuards(AccessPolicyGuard(MESSAGE_CAMPAIGN_SEND_ACCESS_POLICY))
  async stopCampaignEnrollment(
    @Args('input') input: StopCampaignEnrollmentInput,
    @AuthWorkspace() currentWorkspace: WorkspaceEntity,
  ): Promise<boolean> {
    return this.lifecycleService.stopEnrollment({
      workspaceId: currentWorkspace.id,
      enrollmentId: input.enrollmentId,
    });
  }

  @Query(() => [CampaignStepMetricsDTO])
  @UseGuards(AccessPolicyGuard(MESSAGE_CAMPAIGN_READ_ACCESS_POLICY))
  async messageCampaignStepMetrics(
    @Args('campaignId', { type: () => UUIDScalarType }) campaignId: string,
    @AuthWorkspace() currentWorkspace: WorkspaceEntity,
  ): Promise<CampaignStepMetricsDTO[]> {
    return this.lifecycleService.getStepMetrics({
      workspaceId: currentWorkspace.id,
      campaignId,
    });
  }

  @Query(() => CampaignOverviewDTO)
  @UseGuards(AccessPolicyGuard(MESSAGE_CAMPAIGN_READ_ACCESS_POLICY))
  async messageCampaignOverview(
    @Args('campaignId', { type: () => UUIDScalarType }) campaignId: string,
    @AuthWorkspace() currentWorkspace: WorkspaceEntity,
  ): Promise<CampaignOverviewDTO> {
    return this.reportService.getOverview({
      workspaceId: currentWorkspace.id,
      campaignId,
    });
  }

  @Query(() => [CampaignActivityEventDTO])
  @UseGuards(AccessPolicyGuard(MESSAGE_CAMPAIGN_READ_ACCESS_POLICY))
  async messageCampaignActivity(
    @Args('campaignId', { type: () => UUIDScalarType }) campaignId: string,
    @AuthWorkspace() currentWorkspace: WorkspaceEntity,
    @Args('types', { type: () => [String], nullable: true })
    types?: CampaignActivityType[],
    @Args('stepId', { type: () => String, nullable: true }) stepId?: string,
    @Args('search', { type: () => String, nullable: true }) search?: string,
    @Args('limit', { type: () => Int, nullable: true }) limit?: number,
    @Args('offset', { type: () => Int, nullable: true }) offset?: number,
  ): Promise<CampaignActivityEventDTO[]> {
    return this.reportService.getActivity({
      workspaceId: currentWorkspace.id,
      campaignId,
      types,
      stepId,
      search,
      limit,
      offset,
    });
  }

  @Query(() => CampaignLaunchCheckDTO)
  @UseGuards(AccessPolicyGuard(MESSAGE_CAMPAIGN_READ_ACCESS_POLICY))
  async messageCampaignLaunchCheck(
    @Args('campaignId', { type: () => UUIDScalarType }) campaignId: string,
    @AuthWorkspace() currentWorkspace: WorkspaceEntity,
  ): Promise<CampaignLaunchCheckDTO> {
    return this.lifecycleService.getLaunchCheck({
      workspaceId: currentWorkspace.id,
      campaignId,
    });
  }

  @Query(() => [CampaignEnrollmentItemDTO])
  @UseGuards(AccessPolicyGuard(MESSAGE_CAMPAIGN_READ_ACCESS_POLICY))
  async messageCampaignEnrollments(
    @Args('campaignId', { type: () => UUIDScalarType }) campaignId: string,
    @AuthWorkspace() currentWorkspace: WorkspaceEntity,
    @Args('stepId', { type: () => String, nullable: true }) stepId?: string,
    @Args('status', { type: () => String, nullable: true }) status?: string,
    @Args('limit', { type: () => Int, nullable: true }) limit?: number,
  ): Promise<CampaignEnrollmentItemDTO[]> {
    const authContext = buildSystemAuthContext(currentWorkspace.id);

    return this.workspaceOrmManager.executeInWorkspaceContext(async () => {
      const enrollments = await this.workspaceOrmManager
        .getRepositoryWithoutPermissionChecks(
          CampaignEnrollmentWorkspaceEntity,
          { shouldSkipEventEmission: true },
        )
        .find({
          where: {
            campaignId,
            ...(isDefined(stepId) ? { currentStepId: stepId } : {}),
            ...(isDefined(status)
              ? {
                  status: status as CampaignEnrollmentWorkspaceEntity['status'],
                }
              : {}),
          },
          order: { updatedAt: 'DESC' },
          take: Math.min(limit ?? 100, 500),
        });

      return enrollments.map((enrollment) => ({
        id: enrollment.id,
        campaignId: enrollment.campaignId,
        personId: enrollment.personId,
        status: enrollment.status,
        currentStepId: enrollment.currentStepId,
        nextExecutionAt: enrollment.nextExecutionAt,
        enrolledAt: enrollment.enrolledAt,
        completedAt: enrollment.completedAt,
        repliedAt: enrollment.repliedAt,
        exitReason: enrollment.exitReason,
        stepHistory: enrollment.stepHistory,
      }));
    }, authContext);
  }
}
