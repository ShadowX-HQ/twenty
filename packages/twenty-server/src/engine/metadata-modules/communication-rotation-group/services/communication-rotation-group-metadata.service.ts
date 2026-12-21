import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';

import {
  CommunicationChannelKind,
  CommunicationRotationStickyScope,
  CommunicationRotationStrategy,
} from 'twenty-shared/types';
import { isDefined } from 'twenty-shared/utils';
import { In, Repository } from 'typeorm';

import { ConnectedAccountEntity } from 'src/engine/metadata-modules/connected-account/entities/connected-account.entity';

import {
  CommunicationRotationGroupException,
  CommunicationRotationGroupExceptionCode,
} from 'src/engine/metadata-modules/communication-rotation-group/communication-rotation-group.exception';
import { type CommunicationRotationGroupMemberDTO } from 'src/engine/metadata-modules/communication-rotation-group/dtos/communication-rotation-group-member.dto';
import { type CommunicationRotationGroupDTO } from 'src/engine/metadata-modules/communication-rotation-group/dtos/communication-rotation-group.dto';
import { type CreateCommunicationRotationGroupInput } from 'src/engine/metadata-modules/communication-rotation-group/dtos/create-communication-rotation-group.input';
import { type RotationGroupMemberInput } from 'src/engine/metadata-modules/communication-rotation-group/dtos/rotation-group-member.input';
import { type UpdateCommunicationRotationGroupInput } from 'src/engine/metadata-modules/communication-rotation-group/dtos/update-communication-rotation-group.input';
import { CommunicationRotationGroupMemberEntity } from 'src/engine/metadata-modules/communication-rotation-group/entities/communication-rotation-group-member.entity';
import { CommunicationRotationGroupEntity } from 'src/engine/metadata-modules/communication-rotation-group/entities/communication-rotation-group.entity';
import { CommunicationRotationService } from 'src/engine/metadata-modules/communication-rotation-group/services/communication-rotation.service';
import { isChannelCompatibleWithKind } from 'src/engine/metadata-modules/communication-rotation-group/utils/rotation-channel-compatibility.util';
import { MessageChannelEntity } from 'src/engine/metadata-modules/message-channel/entities/message-channel.entity';

@Injectable()
export class CommunicationRotationGroupMetadataService {
  constructor(
    // eslint-disable-next-line twenty/prefer-workspace-scoped-repository -- every query and transaction scopes explicitly by workspaceId
    @InjectRepository(CommunicationRotationGroupEntity)
    private readonly rotationGroupRepository: Repository<CommunicationRotationGroupEntity>,
    // eslint-disable-next-line twenty/prefer-workspace-scoped-repository -- every query and transaction scopes explicitly by workspaceId
    @InjectRepository(CommunicationRotationGroupMemberEntity)
    private readonly rotationGroupMemberRepository: Repository<CommunicationRotationGroupMemberEntity>,
    @InjectRepository(MessageChannelEntity)
    private readonly messageChannelRepository: Repository<MessageChannelEntity>,
    @InjectRepository(ConnectedAccountEntity)
    private readonly connectedAccountRepository: Repository<ConnectedAccountEntity>,
    private readonly communicationRotationService: CommunicationRotationService,
  ) {}

  async listGroups({
    workspaceId,
    channelKind,
  }: {
    workspaceId: string;
    channelKind?: CommunicationChannelKind;
  }): Promise<CommunicationRotationGroupDTO[]> {
    const groups = await this.rotationGroupRepository.find({
      where: {
        workspaceId,
        ...(isDefined(channelKind) ? { channelKind } : {}),
      },
      relations: {
        members: {
          messageChannel: {
            connectedAccount: true,
          },
        },
      },
      order: { createdAt: 'DESC' },
    });

    return Promise.all(
      groups.map((group) => this.toDTO({ workspaceId, group })),
    );
  }

  async findGroupById({
    workspaceId,
    id,
  }: {
    workspaceId: string;
    id: string;
  }): Promise<CommunicationRotationGroupDTO> {
    const group = await this.rotationGroupRepository.findOne({
      where: { id, workspaceId },
      relations: {
        members: {
          messageChannel: {
            connectedAccount: true,
          },
        },
      },
    });

    if (!isDefined(group)) {
      throw new CommunicationRotationGroupException(
        `Rotation group ${id} not found`,
        CommunicationRotationGroupExceptionCode.ROTATION_GROUP_NOT_FOUND,
      );
    }

    return this.toDTO({ workspaceId, group });
  }

  async createGroup({
    workspaceId,
    input,
  }: {
    workspaceId: string;
    input: CreateCommunicationRotationGroupInput;
  }): Promise<CommunicationRotationGroupDTO> {
    const trimmedName = input.name.trim();

    if (trimmedName.length === 0) {
      throw new CommunicationRotationGroupException(
        'Rotation group name is required',
        CommunicationRotationGroupExceptionCode.INVALID_INPUT,
      );
    }

    const existing = await this.rotationGroupRepository.findOne({
      where: {
        workspaceId,
        channelKind: input.channelKind,
        name: trimmedName,
      },
    });

    if (isDefined(existing)) {
      throw new CommunicationRotationGroupException(
        `Rotation group "${trimmedName}" already exists for ${input.channelKind}`,
        CommunicationRotationGroupExceptionCode.DUPLICATE_ROTATION_GROUP_NAME,
      );
    }

    const memberInputs = input.members ?? [];

    await this.validateMemberInputsOrThrow({
      workspaceId,
      channelKind: input.channelKind,
      members: memberInputs,
    });

    const createdGroup = await this.rotationGroupRepository.manager.transaction(
      async (entityManager) => {
        const groupRepo = entityManager.getRepository(
          CommunicationRotationGroupEntity,
        );
        const memberRepo = entityManager.getRepository(
          CommunicationRotationGroupMemberEntity,
        );

        if (input.autoAddNewChannels) {
          await groupRepo.update(
            { workspaceId, channelKind: input.channelKind },
            { autoAddNewChannels: false },
          );
        }

        const savedGroup = await groupRepo.save(
          groupRepo.create({
            workspaceId,
            name: trimmedName,
            description: input.description?.trim() || null,
            channelKind: input.channelKind,
            strategy:
              input.strategy ?? CommunicationRotationStrategy.ROUND_ROBIN,
            stickyPerRecipient: input.stickyPerRecipient ?? true,
            stickyScope:
              input.stickyScope ?? CommunicationRotationStickyScope.RECIPIENT,
            espMatchingEnabled: input.espMatchingEnabled ?? false,
            bounceRateQuarantineThreshold:
              input.bounceRateQuarantineThreshold !== undefined
                ? input.bounceRateQuarantineThreshold
                : input.channelKind === CommunicationChannelKind.EMAIL
                  ? 5
                  : null,
            quarantineMinSampleSize: input.quarantineMinSampleSize ?? 20,
            failoverEnabled: input.failoverEnabled ?? true,
            autoAddNewChannels: input.autoAddNewChannels ?? false,
            isActive: input.isActive ?? true,
          }),
        );

        if (memberInputs.length > 0) {
          const now = new Date();
          const memberEntities = memberInputs.map((member, index) => {
            const warmupEnabled = member.warmupEnabled ?? false;

            return memberRepo.create({
              workspaceId,
              rotationGroupId: savedGroup.id,
              messageChannelId: member.messageChannelId,
              position: member.position ?? index,
              dailySendCapOverride: member.dailySendCapOverride ?? null,
              warmupEnabled,
              warmupStartCap: member.warmupStartCap ?? null,
              warmupIncrement: member.warmupIncrement ?? null,
              warmupIntervalDays: member.warmupIntervalDays ?? null,
              warmupStartedAt: warmupEnabled ? now : null,
              quarantinedUntil: null,
              quarantineReason: null,
              isEnabled: member.isEnabled ?? true,
            });
          });

          await memberRepo.save(memberEntities);
        }

        return savedGroup;
      },
    );

    return this.findGroupById({ workspaceId, id: createdGroup.id });
  }

  async updateGroup({
    workspaceId,
    input,
  }: {
    workspaceId: string;
    input: UpdateCommunicationRotationGroupInput;
  }): Promise<CommunicationRotationGroupDTO> {
    const existingGroup = await this.rotationGroupRepository.findOne({
      where: { id: input.id, workspaceId },
    });

    if (!isDefined(existingGroup)) {
      throw new CommunicationRotationGroupException(
        `Rotation group ${input.id} not found`,
        CommunicationRotationGroupExceptionCode.ROTATION_GROUP_NOT_FOUND,
      );
    }

    let nextName = existingGroup.name;

    if (isDefined(input.name)) {
      const trimmedName = input.name.trim();

      if (trimmedName.length === 0) {
        throw new CommunicationRotationGroupException(
          'Rotation group name cannot be empty',
          CommunicationRotationGroupExceptionCode.INVALID_INPUT,
        );
      }

      if (trimmedName !== existingGroup.name) {
        const duplicate = await this.rotationGroupRepository.findOne({
          where: {
            workspaceId,
            channelKind: existingGroup.channelKind,
            name: trimmedName,
          },
        });

        if (isDefined(duplicate) && duplicate.id !== existingGroup.id) {
          throw new CommunicationRotationGroupException(
            `Rotation group "${trimmedName}" already exists for ${existingGroup.channelKind}`,
            CommunicationRotationGroupExceptionCode.DUPLICATE_ROTATION_GROUP_NAME,
          );
        }
      }

      nextName = trimmedName;
    }

    if (isDefined(input.members)) {
      await this.validateMemberInputsOrThrow({
        workspaceId,
        channelKind: existingGroup.channelKind,
        members: input.members,
      });
    }

    await this.rotationGroupRepository.manager.transaction(
      async (entityManager) => {
        const groupRepo = entityManager.getRepository(
          CommunicationRotationGroupEntity,
        );
        const memberRepo = entityManager.getRepository(
          CommunicationRotationGroupMemberEntity,
        );

        if (input.autoAddNewChannels) {
          await groupRepo.update(
            { workspaceId, channelKind: existingGroup.channelKind },
            { autoAddNewChannels: false },
          );
        }

        await groupRepo.update(
          { id: existingGroup.id, workspaceId },
          {
            name: nextName,
            ...(input.description !== undefined
              ? { description: input.description?.trim() || null }
              : {}),
            ...(isDefined(input.strategy) ? { strategy: input.strategy } : {}),
            ...(isDefined(input.stickyPerRecipient)
              ? { stickyPerRecipient: input.stickyPerRecipient }
              : {}),
            ...(isDefined(input.stickyScope)
              ? { stickyScope: input.stickyScope }
              : {}),
            ...(isDefined(input.espMatchingEnabled)
              ? { espMatchingEnabled: input.espMatchingEnabled }
              : {}),
            ...(input.bounceRateQuarantineThreshold !== undefined
              ? {
                  bounceRateQuarantineThreshold:
                    input.bounceRateQuarantineThreshold,
                }
              : {}),
            ...(isDefined(input.quarantineMinSampleSize)
              ? { quarantineMinSampleSize: input.quarantineMinSampleSize }
              : {}),
            ...(isDefined(input.failoverEnabled)
              ? { failoverEnabled: input.failoverEnabled }
              : {}),
            ...(isDefined(input.autoAddNewChannels)
              ? { autoAddNewChannels: input.autoAddNewChannels }
              : {}),
            ...(isDefined(input.isActive) ? { isActive: input.isActive } : {}),
          },
        );

        if (isDefined(input.members)) {
          const previousMembers = await memberRepo.find({
            where: {
              rotationGroupId: existingGroup.id,
              workspaceId,
            },
          });
          const previousByChannelId = new Map(
            previousMembers.map((prev) => [prev.messageChannelId, prev]),
          );

          await memberRepo.delete({
            rotationGroupId: existingGroup.id,
            workspaceId,
          });

          if (input.members.length > 0) {
            const now = new Date();
            const memberEntities = input.members.map((member, index) => {
              const previous = previousByChannelId.get(member.messageChannelId);
              const warmupEnabled = member.warmupEnabled ?? false;
              const warmupStartedAt = warmupEnabled
                ? (previous?.warmupStartedAt ?? now)
                : null;

              return memberRepo.create({
                workspaceId,
                rotationGroupId: existingGroup.id,
                messageChannelId: member.messageChannelId,
                position: member.position ?? index,
                dailySendCapOverride: member.dailySendCapOverride ?? null,
                warmupEnabled,
                warmupStartCap: member.warmupStartCap ?? null,
                warmupIncrement: member.warmupIncrement ?? null,
                warmupIntervalDays: member.warmupIntervalDays ?? null,
                warmupStartedAt,
                quarantinedUntil: previous?.quarantinedUntil ?? null,
                quarantineReason: previous?.quarantineReason ?? null,
                isEnabled: member.isEnabled ?? true,
              });
            });

            await memberRepo.save(memberEntities);
          }
        }
      },
    );

    return this.findGroupById({ workspaceId, id: existingGroup.id });
  }

  async moveChannelToRotationGroup({
    workspaceId,
    messageChannelId,
    targetRotationGroupId,
    targetPosition,
  }: {
    workspaceId: string;
    messageChannelId: string;
    targetRotationGroupId: string | null;
    targetPosition?: number | null;
  }): Promise<boolean> {
    if (!isDefined(targetRotationGroupId)) {
      await this.rotationGroupMemberRepository.delete({
        workspaceId,
        messageChannelId,
      });

      return true;
    }

    const [targetGroup, channel] = await Promise.all([
      this.rotationGroupRepository.findOne({
        where: { id: targetRotationGroupId, workspaceId },
      }),
      this.messageChannelRepository.findOne({
        where: { id: messageChannelId, workspaceId },
        relations: { connectedAccount: true },
      }),
    ]);

    if (!isDefined(targetGroup)) {
      throw new CommunicationRotationGroupException(
        `Rotation group ${targetRotationGroupId} not found`,
        CommunicationRotationGroupExceptionCode.ROTATION_GROUP_NOT_FOUND,
      );
    }

    if (
      !isDefined(channel) ||
      !isChannelCompatibleWithKind(channel, targetGroup.channelKind)
    ) {
      throw new CommunicationRotationGroupException(
        `Channel ${messageChannelId} is not compatible with ${targetGroup.channelKind} rotation groups`,
        CommunicationRotationGroupExceptionCode.INVALID_CHANNEL_FOR_GROUP,
      );
    }

    await this.rotationGroupRepository.manager.transaction(
      async (entityManager) => {
        const memberRepo = entityManager.getRepository(
          CommunicationRotationGroupMemberEntity,
        );

        const existing = await memberRepo.findOne({
          where: { workspaceId, messageChannelId },
        });

        if (isDefined(existing)) {
          await memberRepo.delete({ id: existing.id, workspaceId });
        }

        const currentTargetMembers = await memberRepo.find({
          where: { workspaceId, rotationGroupId: targetGroup.id },
          order: { position: 'ASC', createdAt: 'ASC' },
        });

        const insertAt = isDefined(targetPosition)
          ? Math.max(0, Math.min(currentTargetMembers.length, targetPosition))
          : currentTargetMembers.length;

        const inserted = memberRepo.create({
          workspaceId,
          rotationGroupId: targetGroup.id,
          messageChannelId,
          position: insertAt,
          dailySendCapOverride: existing?.dailySendCapOverride ?? null,
          warmupEnabled: existing?.warmupEnabled ?? false,
          warmupStartCap: existing?.warmupStartCap ?? null,
          warmupIncrement: existing?.warmupIncrement ?? null,
          warmupIntervalDays: existing?.warmupIntervalDays ?? null,
          warmupStartedAt: existing?.warmupStartedAt ?? null,
          quarantinedUntil: existing?.quarantinedUntil ?? null,
          quarantineReason: existing?.quarantineReason ?? null,
          isEnabled: existing?.isEnabled ?? true,
        });

        const reordered = [...currentTargetMembers];

        reordered.splice(insertAt, 0, inserted);

        await memberRepo.save(
          reordered.map((member, index) => ({ ...member, position: index })),
        );
      },
    );

    return true;
  }

  async toggleRotationGroupMemberEnabled({
    workspaceId,
    memberId,
    isEnabled,
  }: {
    workspaceId: string;
    memberId: string;
    isEnabled: boolean;
  }): Promise<boolean> {
    const result = await this.rotationGroupMemberRepository.update(
      { id: memberId, workspaceId },
      { isEnabled },
    );

    return (result.affected ?? 0) > 0;
  }

  async assignChannelToAutoAddGroupIfConfigured({
    workspaceId,
    messageChannelId,
    channelKind,
  }: {
    workspaceId: string;
    messageChannelId: string;
    channelKind: CommunicationChannelKind;
  }): Promise<void> {
    const autoGroup = await this.rotationGroupRepository.findOne({
      where: {
        workspaceId,
        channelKind,
        autoAddNewChannels: true,
        isActive: true,
      },
    });

    if (!isDefined(autoGroup)) {
      return;
    }

    const alreadyGrouped = await this.rotationGroupMemberRepository.findOne({
      where: { workspaceId, messageChannelId },
    });

    if (isDefined(alreadyGrouped)) {
      return;
    }

    await this.moveChannelToRotationGroup({
      workspaceId,
      messageChannelId,
      targetRotationGroupId: autoGroup.id,
    });
  }

  async updateConnectedAccountRotationOptIn({
    workspaceId,
    connectedAccountId,
    userWorkspaceId,
    allowWorkspaceRotation,
  }: {
    workspaceId: string;
    connectedAccountId: string;
    userWorkspaceId: string;
    allowWorkspaceRotation: boolean;
  }): Promise<boolean> {
    const result = await this.connectedAccountRepository.update(
      { id: connectedAccountId, workspaceId, userWorkspaceId },
      { allowWorkspaceRotation },
    );

    return (result.affected ?? 0) > 0;
  }

  async deleteGroup({
    workspaceId,
    id,
  }: {
    workspaceId: string;
    id: string;
  }): Promise<boolean> {
    const result = await this.rotationGroupRepository.delete({
      id,
      workspaceId,
    });

    if ((result.affected ?? 0) === 0) {
      throw new CommunicationRotationGroupException(
        `Rotation group ${id} not found`,
        CommunicationRotationGroupExceptionCode.ROTATION_GROUP_NOT_FOUND,
      );
    }

    return true;
  }

  async validateGroupForLaunch({
    workspaceId,
    rotationGroupId,
    expectedChannelKind,
  }: {
    workspaceId: string;
    rotationGroupId: string;
    expectedChannelKind: CommunicationChannelKind;
  }): Promise<string | null> {
    const group = await this.rotationGroupRepository.findOne({
      where: { id: rotationGroupId, workspaceId },
      relations: {
        members: {
          messageChannel: {
            connectedAccount: true,
          },
        },
      },
    });

    if (!isDefined(group)) {
      return `Selected rotation group no longer exists`;
    }

    if (!group.isActive) {
      return `Rotation group "${group.name}" is paused`;
    }

    if (group.channelKind !== expectedChannelKind) {
      return `Rotation group "${group.name}" does not match channel ${expectedChannelKind}`;
    }

    const actionKind =
      expectedChannelKind === CommunicationChannelKind.LINKEDIN
        ? 'LINKEDIN_DM'
        : 'EMAIL';
    const evaluations = await Promise.all(
      (group.members ?? []).map((member) =>
        this.communicationRotationService.evaluateMemberEligibility({
          workspaceId,
          channelKind: group.channelKind,
          member,
          actionKind,
        }),
      ),
    );

    if (!evaluations.some((entry) => entry.isHealthy)) {
      return `Rotation group "${group.name}" has no healthy enabled accounts`;
    }

    return null;
  }

  private async validateMemberInputsOrThrow({
    workspaceId,
    channelKind,
    members,
  }: {
    workspaceId: string;
    channelKind: CommunicationChannelKind;
    members: RotationGroupMemberInput[];
  }): Promise<void> {
    if (members.length === 0) {
      return;
    }

    const channelIds = members.map((member) => member.messageChannelId);
    const uniqueChannelIds = new Set(channelIds);

    if (uniqueChannelIds.size !== channelIds.length) {
      throw new CommunicationRotationGroupException(
        'Duplicate messageChannelId in rotation group members',
        CommunicationRotationGroupExceptionCode.DUPLICATE_MEMBER,
      );
    }

    const channels = await this.messageChannelRepository.find({
      where: {
        workspaceId,
        id: In([...uniqueChannelIds]),
      },
      relations: { connectedAccount: true },
    });

    if (channels.length !== uniqueChannelIds.size) {
      throw new CommunicationRotationGroupException(
        'One or more message channels were not found in this workspace',
        CommunicationRotationGroupExceptionCode.INVALID_CHANNEL_FOR_GROUP,
      );
    }

    for (const channel of channels) {
      if (!isChannelCompatibleWithKind(channel, channelKind)) {
        throw new CommunicationRotationGroupException(
          `Message channel ${channel.id} (${channel.handle}) is not compatible with ${channelKind} rotation groups`,
          CommunicationRotationGroupExceptionCode.INVALID_CHANNEL_FOR_GROUP,
        );
      }
    }
  }

  private async toDTO({
    workspaceId,
    group,
  }: {
    workspaceId: string;
    group: CommunicationRotationGroupEntity;
  }): Promise<CommunicationRotationGroupDTO> {
    const orderedMembers = [...(group.members ?? [])].sort((left, right) => {
      if (left.position !== right.position) {
        return left.position - right.position;
      }

      return left.createdAt.getTime() - right.createdAt.getTime();
    });

    const actionKind =
      group.channelKind === CommunicationChannelKind.LINKEDIN
        ? 'LINKEDIN_DM'
        : 'EMAIL';

    const memberDTOs: CommunicationRotationGroupMemberDTO[] = await Promise.all(
      orderedMembers.map(async (member) => {
        const eligibility =
          await this.communicationRotationService.evaluateMemberEligibility({
            workspaceId,
            channelKind: group.channelKind,
            member,
            actionKind,
          });
        const channel = member.messageChannel;
        const connectedAccount = channel.connectedAccount;

        return {
          id: member.id,
          messageChannelId: member.messageChannelId,
          connectedAccountId: channel.connectedAccountId,
          handle: connectedAccount?.handle ?? channel.handle,
          displayName: channel.displayName ?? connectedAccount?.name ?? null,
          provider: connectedAccount.provider,
          channelType: channel.type,
          position: member.position,
          dailySendCapOverride: member.dailySendCapOverride ?? null,
          warmupEnabled: member.warmupEnabled ?? false,
          warmupStartCap: member.warmupStartCap ?? null,
          warmupIncrement: member.warmupIncrement ?? null,
          warmupIntervalDays: member.warmupIntervalDays ?? null,
          isWarmingUp: eligibility.isWarmingUp ?? false,
          quarantinedUntil: member.quarantinedUntil ?? null,
          quarantineReason: member.quarantineReason ?? null,
          allowWorkspaceRotation:
            connectedAccount?.allowWorkspaceRotation ?? false,
          isEnabled: member.isEnabled,
          isHealthy: eligibility.isHealthy,
          healthReason: eligibility.isHealthy ? null : eligibility.reason,
          sentToday: eligibility.sentToday,
          effectiveDailyCap: eligibility.effectiveDailyCap,
        };
      }),
    );

    const activeMemberCount = memberDTOs.filter(
      (member) => member.isEnabled && member.isHealthy,
    ).length;

    return {
      id: group.id,
      name: group.name,
      description: group.description,
      channelKind: group.channelKind,
      strategy: group.strategy,
      stickyPerRecipient: group.stickyPerRecipient,
      stickyScope:
        group.stickyScope ?? CommunicationRotationStickyScope.RECIPIENT,
      espMatchingEnabled: group.espMatchingEnabled ?? false,
      bounceRateQuarantineThreshold:
        group.bounceRateQuarantineThreshold ?? null,
      quarantineMinSampleSize: group.quarantineMinSampleSize ?? 20,
      failoverEnabled: group.failoverEnabled,
      autoAddNewChannels: group.autoAddNewChannels ?? false,
      isActive: group.isActive,
      members: memberDTOs,
      activeMemberCount,
      totalMemberCount: memberDTOs.length,
      createdAt: group.createdAt,
      updatedAt: group.updatedAt,
    };
  }
}
