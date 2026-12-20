import { Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';

import { ToolCategory } from 'twenty-shared/ai';
import {
  ConnectedAccountProvider,
  EmailOperation,
  MessageChannelType,
} from 'twenty-shared/types';
import { isDefined } from 'twenty-shared/utils';
import { Repository } from 'typeorm';
import { z } from 'zod';

import { type WorkspaceAuthContext } from 'src/engine/core-modules/auth/types/workspace-auth-context.type';
import { DefineTool } from 'src/engine/core-modules/tool-provider/decorators/define-tool.decorator';
import { BaseTool } from 'src/engine/core-modules/tool-provider/interfaces/base-tool.interface';
import { type ToolExecuteArgs } from 'src/engine/core-modules/tool-provider/types/tool-execute-args.type';
import { type ToolOutput } from 'src/engine/core-modules/tool/types/tool-output.type';
import { CommunicationRotationGroupMetadataService } from 'src/engine/metadata-modules/communication-rotation-group/services/communication-rotation-group-metadata.service';
import { ConnectedAccountMetadataService } from 'src/engine/metadata-modules/connected-account/connected-account-metadata.service';
import { MessageChannelEntity } from 'src/engine/metadata-modules/message-channel/entities/message-channel.entity';
import { buildSystemAuthContext } from 'src/engine/twenty-orm/utils/build-system-auth-context.util';
import { WorkspaceOrmManager } from 'src/engine/twenty-orm/workspace-orm.manager';
import { MESSAGE_CAMPAIGN_READ_ACCESS_POLICY } from 'src/modules/emailing/constants/message-campaign-read-access-policy.constant';
import {
  CAMPAIGN_COMPUTED_VARIABLE_DEFINITIONS,
  CampaignVariableService,
} from 'src/modules/emailing/services/campaign-variable.service';
import { UnsubscribeTopicService } from 'src/modules/emailing/services/unsubscribe-topic.service';
import { MessageListMemberWorkspaceEntity } from 'src/modules/emailing/standard-objects/message-list-member.workspace-entity';
import { MessageListWorkspaceEntity } from 'src/modules/emailing/standard-objects/message-list.workspace-entity';
import { CustomException } from 'src/utils/custom-exception';

const listCampaignSendingOptionsInputSchema = z.strictObject({});

@DefineTool({
  name: 'list_campaign_sending_options',
  isReadOnly: true,
  category: ToolCategory.ACTION,
  accessPolicy: MESSAGE_CAMPAIGN_READ_ACCESS_POLICY,
  description:
    'List all workspace options needed to configure a campaign sequence: ' +
    'communication rotation groups (separate EMAIL and LINKEDIN groups with their IDs and member channels), ' +
    'workspace EMAIL_GROUP sending addresses, personal connected email accounts, LinkedIn message channels, ' +
    'unsubscribe topics, audience lists (with member counts), and supported {{template}} variables. ' +
    'Call this before save_campaign_sequence whenever you need sender IDs, rotation group IDs, list IDs, or valid variable names.',
})
export class ListCampaignSendingOptionsTool extends BaseTool<
  typeof listCampaignSendingOptionsInputSchema
> {
  readonly inputSchema = listCampaignSendingOptionsInputSchema;

  constructor(
    @InjectRepository(MessageChannelEntity)
    private readonly messageChannelRepository: Repository<MessageChannelEntity>,
    private readonly connectedAccountMetadataService: ConnectedAccountMetadataService,
    private readonly unsubscribeTopicService: UnsubscribeTopicService,
    private readonly campaignVariableService: CampaignVariableService,
    private readonly workspaceOrmManager: WorkspaceOrmManager,
    @Optional()
    private readonly rotationGroupMetadataService?: CommunicationRotationGroupMetadataService,
  ) {
    super();
  }

  async execute({
    context: { workspaceId, userWorkspaceId, authContext },
  }: ToolExecuteArgs<
    typeof listCampaignSendingOptionsInputSchema
  >): Promise<ToolOutput> {
    try {
      const [
        rotationGroups,
        messageChannels,
        connectedEmailAccounts,
        unsubscribeTopics,
        personVariables,
        audienceLists,
      ] = await Promise.all([
        this.rotationGroupMetadataService
          ? this.rotationGroupMetadataService.listGroups({ workspaceId })
          : Promise.resolve([]),
        this.messageChannelRepository.find({
          where: { workspaceId },
          relations: { connectedAccount: true },
          order: { createdAt: 'ASC' },
        }),
        isDefined(userWorkspaceId)
          ? this.connectedAccountMetadataService.findMailboxesUsableByCaller({
              workspaceId,
              userWorkspaceId,
              operation: EmailOperation.SEND,
            })
          : Promise.resolve([]),
        this.unsubscribeTopicService.getUnsubscribeTopics(workspaceId),
        this.campaignVariableService.getPersonCampaignVariables(workspaceId),
        this.loadAudienceLists({ workspaceId, authContext }),
      ]);

      const emailGroupChannels = messageChannels
        .filter((channel) => channel.type === MessageChannelType.EMAIL_GROUP)
        .map((channel) => ({
          messageChannelId: channel.id,
          connectedAccountId: channel.connectedAccountId,
          fromAddress: channel.connectedAccount?.handle ?? channel.handle,
          displayName:
            channel.displayName ?? channel.connectedAccount?.name ?? null,
          smtpConfigured: isDefined(
            channel.connectedAccount?.connectionParameters?.SMTP,
          ),
        }));

      const linkedInChannels = messageChannels
        .filter(
          (channel) =>
            channel.type === MessageChannelType.APP &&
            channel.connectedAccount?.provider ===
              ConnectedAccountProvider.LINKEDIN,
        )
        .map((channel) => ({
          messageChannelId: channel.id,
          connectedAccountId: channel.connectedAccountId,
          handle: channel.connectedAccount?.handle ?? channel.handle,
          displayName:
            channel.displayName ?? channel.connectedAccount?.name ?? null,
          isSyncEnabled: channel.isSyncEnabled,
        }));

      const formattedRotationGroups = rotationGroups.map((group) => ({
        id: group.id,
        name: group.name,
        channelKind: group.channelKind,
        strategy: group.strategy,
        isActive: group.isActive,
        members: group.members.map((member) => ({
          messageChannelId: member.messageChannelId,
          handle: member.handle,
          displayName: member.displayName ?? null,
          isEnabled: member.isEnabled,
          isHealthy: member.isHealthy,
          healthReason: member.healthReason ?? null,
        })),
      }));

      const formattedConnectedAccounts = connectedEmailAccounts.map(
        (account) => ({
          connectedAccountId: account.id,
          handle: account.handle,
          provider: account.provider,
          name: account.name ?? null,
        }),
      );

      const availableVariables = [
        ...CAMPAIGN_COMPUTED_VARIABLE_DEFINITIONS,
        ...personVariables.definitions.map(({ name, label }) => ({
          name,
          label,
        })),
      ];

      return {
        success: true,
        message:
          `Found ${formattedRotationGroups.length} rotation group(s), ` +
          `${emailGroupChannels.length} email group channel(s), ` +
          `${formattedConnectedAccounts.length} connected email account(s), ` +
          `${linkedInChannels.length} LinkedIn channel(s), and ` +
          `${audienceLists.length} audience list(s)`,
        result: {
          rotationGroups: formattedRotationGroups,
          emailGroupChannels,
          connectedEmailAccounts: formattedConnectedAccounts,
          linkedInChannels,
          unsubscribeTopics: unsubscribeTopics.map((topic) => ({
            id: topic.id,
            name: topic.name,
            visibility: topic.visibility,
          })),
          audienceLists,
          availableVariables,
        },
      };
    } catch (error) {
      if (error instanceof CustomException) {
        return {
          success: false,
          message: 'Failed to list campaign sending options',
          error: error.message,
        };
      }

      throw error;
    }
  }

  private async loadAudienceLists({
    workspaceId,
    authContext,
  }: {
    workspaceId: string;
    authContext?: WorkspaceAuthContext;
  }): Promise<
    Array<{
      id: string;
      name: string;
      memberCount: number;
    }>
  > {
    const effectiveAuthContext =
      authContext ?? buildSystemAuthContext(workspaceId);

    return this.workspaceOrmManager.executeInWorkspaceContext(async () => {
      const listRepo = isDefined(authContext)
        ? await this.workspaceOrmManager.getRepository(
            MessageListWorkspaceEntity,
          )
        : this.workspaceOrmManager.getRepositoryWithoutPermissionChecks(
            MessageListWorkspaceEntity,
          );
      const memberRepo =
        this.workspaceOrmManager.getRepositoryWithoutPermissionChecks(
          MessageListMemberWorkspaceEntity,
        );

      const lists = await listRepo.find({
        order: { createdAt: 'DESC' },
        take: 50,
      });

      if (lists.length === 0) {
        return [];
      }

      const listIds = lists.map((list) => list.id);
      const countRows = await memberRepo
        .createQueryBuilder('member')
        .select('member."listId"', 'listId')
        .addSelect('COUNT(*)', 'count')
        .where('member."listId" IN (:...listIds)', { listIds })
        .groupBy('member."listId"')
        .getRawMany<{ listId: string; count: string }>();

      const countByListId = new Map(
        countRows.map((row) => [row.listId, Number(row.count) || 0]),
      );

      return lists.map((list) => ({
        id: list.id,
        name: list.name ?? '',
        memberCount: countByListId.get(list.id) ?? 0,
      }));
    }, effectiveAuthContext);
  }
}
