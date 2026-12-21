import {
  CommunicationChannelKind,
  ConnectedAccountProvider,
  MessageChannelType,
} from 'twenty-shared/types';
import { type Repository } from 'typeorm';

import { CommunicationRotationGroupExceptionCode } from 'src/engine/metadata-modules/communication-rotation-group/communication-rotation-group.exception';
import { CommunicationRotationGroupMemberEntity } from 'src/engine/metadata-modules/communication-rotation-group/entities/communication-rotation-group-member.entity';
import { CommunicationRotationGroupEntity } from 'src/engine/metadata-modules/communication-rotation-group/entities/communication-rotation-group.entity';
import { CommunicationRotationGroupMetadataService } from 'src/engine/metadata-modules/communication-rotation-group/services/communication-rotation-group-metadata.service';
import { type CommunicationRotationService } from 'src/engine/metadata-modules/communication-rotation-group/services/communication-rotation.service';
import { type ConnectedAccountEntity } from 'src/engine/metadata-modules/connected-account/entities/connected-account.entity';
import { type MessageChannelEntity } from 'src/engine/metadata-modules/message-channel/entities/message-channel.entity';

const WORKSPACE_ID = '11111111-1111-4111-8111-111111111111';
const GROUP_A_ID = '22222222-2222-4222-8222-222222222222';
const GROUP_B_ID = '33333333-3333-4333-8333-333333333333';
const CHANNEL_1_ID = '44444444-4444-4444-8444-444444444444';
const CHANNEL_2_ID = '55555555-5555-4555-8555-555555555555';

describe('CommunicationRotationGroupMetadataService', () => {
  let service: CommunicationRotationGroupMetadataService;
  let txGroupRepo: {
    update: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
  };
  let txMemberRepo: {
    findOne: jest.Mock;
    find: jest.Mock;
    delete: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
  };
  let rotationGroupRepository: {
    findOne: jest.Mock;
    find: jest.Mock;
    delete: jest.Mock;
    manager: { transaction: jest.Mock };
  };
  let rotationGroupMemberRepository: {
    findOne: jest.Mock;
    delete: jest.Mock;
    update: jest.Mock;
  };
  let messageChannelRepository: {
    findOne: jest.Mock;
    find: jest.Mock;
  };
  let connectedAccountRepository: {
    update: jest.Mock;
  };
  let communicationRotationService: {
    evaluateMemberEligibility: jest.Mock;
  };

  beforeEach(() => {
    txGroupRepo = {
      update: jest.fn().mockResolvedValue({ affected: 1 }),
      create: jest.fn((data) => ({ id: GROUP_A_ID, ...data })),
      save: jest.fn(async (entity) => entity),
    };
    txMemberRepo = {
      findOne: jest.fn(),
      find: jest.fn().mockResolvedValue([]),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
      create: jest.fn((data) => ({ id: 'new-member-id', ...data })),
      save: jest.fn(async (entities) => entities),
    };

    rotationGroupRepository = {
      findOne: jest.fn(),
      find: jest.fn().mockResolvedValue([]),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
      manager: {
        transaction: jest.fn(async (callback) =>
          callback({
            getRepository: (entityClass: unknown) =>
              entityClass === CommunicationRotationGroupEntity
                ? txGroupRepo
                : txMemberRepo,
          }),
        ),
      },
    };
    rotationGroupMemberRepository = {
      findOne: jest.fn(),
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    messageChannelRepository = {
      findOne: jest.fn(),
      find: jest.fn().mockResolvedValue([]),
    };
    connectedAccountRepository = {
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    communicationRotationService = {
      evaluateMemberEligibility: jest.fn().mockResolvedValue({
        eligible: true,
        isHealthy: true,
        reason: 'OK',
        retryAt: null,
        sentToday: 0,
        effectiveDailyCap: null,
      }),
    };

    service = new CommunicationRotationGroupMetadataService(
      rotationGroupRepository as unknown as Repository<CommunicationRotationGroupEntity>,
      rotationGroupMemberRepository as unknown as Repository<CommunicationRotationGroupMemberEntity>,
      messageChannelRepository as unknown as Repository<MessageChannelEntity>,
      connectedAccountRepository as unknown as Repository<ConnectedAccountEntity>,
      communicationRotationService as unknown as CommunicationRotationService,
    );
  });

  describe('moveChannelToRotationGroup', () => {
    it('removes membership when targetRotationGroupId is null', async () => {
      const result = await service.moveChannelToRotationGroup({
        workspaceId: WORKSPACE_ID,
        messageChannelId: CHANNEL_1_ID,
        targetRotationGroupId: null,
      });

      expect(result).toBe(true);
      expect(rotationGroupMemberRepository.delete).toHaveBeenCalledWith({
        workspaceId: WORKSPACE_ID,
        messageChannelId: CHANNEL_1_ID,
      });
    });

    it('preserves warmup, daily cap override, and quarantine state when moving across groups', async () => {
      const warmupStartedAt = new Date('2026-12-01T00:00:00.000Z');
      const quarantinedUntil = new Date('2026-12-10T00:00:00.000Z');

      rotationGroupRepository.findOne.mockResolvedValue({
        id: GROUP_B_ID,
        workspaceId: WORKSPACE_ID,
        channelKind: CommunicationChannelKind.EMAIL,
      });
      messageChannelRepository.findOne.mockResolvedValue({
        id: CHANNEL_1_ID,
        workspaceId: WORKSPACE_ID,
        type: MessageChannelType.EMAIL_GROUP,
        handle: 'sales@acme.com',
        connectedAccount: {
          id: 'acc-1',
          provider: ConnectedAccountProvider.EMAIL_GROUP,
          handle: 'sales@acme.com',
        },
      });
      txMemberRepo.findOne.mockResolvedValue({
        id: 'old-member-id',
        workspaceId: WORKSPACE_ID,
        rotationGroupId: GROUP_A_ID,
        messageChannelId: CHANNEL_1_ID,
        dailySendCapOverride: 75,
        warmupEnabled: true,
        warmupStartCap: 10,
        warmupIncrement: 5,
        warmupIntervalDays: 2,
        warmupStartedAt,
        quarantinedUntil,
        quarantineReason: 'Bounce rate exceeded',
        isEnabled: true,
      });
      txMemberRepo.find.mockResolvedValue([
        {
          id: 'existing-in-target',
          messageChannelId: CHANNEL_2_ID,
          position: 0,
        },
      ]);

      await service.moveChannelToRotationGroup({
        workspaceId: WORKSPACE_ID,
        messageChannelId: CHANNEL_1_ID,
        targetRotationGroupId: GROUP_B_ID,
        targetPosition: 0,
      });

      expect(txMemberRepo.delete).toHaveBeenCalledWith({
        id: 'old-member-id',
        workspaceId: WORKSPACE_ID,
      });
      expect(txMemberRepo.save).toHaveBeenCalledWith([
        expect.objectContaining({
          rotationGroupId: GROUP_B_ID,
          messageChannelId: CHANNEL_1_ID,
          position: 0,
          dailySendCapOverride: 75,
          warmupEnabled: true,
          warmupStartCap: 10,
          warmupIncrement: 5,
          warmupIntervalDays: 2,
          warmupStartedAt,
          quarantinedUntil,
          quarantineReason: 'Bounce rate exceeded',
          isEnabled: true,
        }),
        expect.objectContaining({
          id: 'existing-in-target',
          messageChannelId: CHANNEL_2_ID,
          position: 1,
        }),
      ]);
    });

    it('rejects moving an incompatible channel kind into a rotation group', async () => {
      rotationGroupRepository.findOne.mockResolvedValue({
        id: GROUP_B_ID,
        workspaceId: WORKSPACE_ID,
        channelKind: CommunicationChannelKind.LINKEDIN,
      });
      messageChannelRepository.findOne.mockResolvedValue({
        id: CHANNEL_1_ID,
        workspaceId: WORKSPACE_ID,
        type: MessageChannelType.EMAIL_GROUP,
        handle: 'sales@acme.com',
        connectedAccount: {
          id: 'acc-1',
          provider: ConnectedAccountProvider.EMAIL_GROUP,
          handle: 'sales@acme.com',
        },
      });

      await expect(
        service.moveChannelToRotationGroup({
          workspaceId: WORKSPACE_ID,
          messageChannelId: CHANNEL_1_ID,
          targetRotationGroupId: GROUP_B_ID,
        }),
      ).rejects.toMatchObject({
        code: CommunicationRotationGroupExceptionCode.INVALID_CHANNEL_FOR_GROUP,
      });
    });
  });

  describe('assignChannelToAutoAddGroupIfConfigured', () => {
    it('skips enrollment if the channel is already assigned to a rotation group', async () => {
      rotationGroupRepository.findOne.mockResolvedValue({
        id: GROUP_A_ID,
        workspaceId: WORKSPACE_ID,
        channelKind: CommunicationChannelKind.EMAIL,
        autoAddNewChannels: true,
        isActive: true,
      });
      rotationGroupMemberRepository.findOne.mockResolvedValue({
        id: 'existing-membership',
        messageChannelId: CHANNEL_1_ID,
      });

      await service.assignChannelToAutoAddGroupIfConfigured({
        workspaceId: WORKSPACE_ID,
        messageChannelId: CHANNEL_1_ID,
        channelKind: CommunicationChannelKind.EMAIL,
      });

      expect(
        rotationGroupRepository.manager.transaction,
      ).not.toHaveBeenCalled();
    });

    it('enrolls an ungrouped channel into the active auto-add group', async () => {
      rotationGroupRepository.findOne
        .mockResolvedValueOnce({
          id: GROUP_A_ID,
          workspaceId: WORKSPACE_ID,
          channelKind: CommunicationChannelKind.LINKEDIN,
          autoAddNewChannels: true,
          isActive: true,
        })
        .mockResolvedValueOnce({
          id: GROUP_A_ID,
          workspaceId: WORKSPACE_ID,
          channelKind: CommunicationChannelKind.LINKEDIN,
        });
      rotationGroupMemberRepository.findOne.mockResolvedValue(null);
      messageChannelRepository.findOne.mockResolvedValue({
        id: CHANNEL_1_ID,
        workspaceId: WORKSPACE_ID,
        type: MessageChannelType.APP,
        handle: 'linkedin-1',
        connectedAccount: {
          id: 'acc-li',
          provider: ConnectedAccountProvider.LINKEDIN,
          handle: 'linkedin-1',
        },
      });
      txMemberRepo.findOne.mockResolvedValue(null);
      txMemberRepo.find.mockResolvedValue([]);

      await service.assignChannelToAutoAddGroupIfConfigured({
        workspaceId: WORKSPACE_ID,
        messageChannelId: CHANNEL_1_ID,
        channelKind: CommunicationChannelKind.LINKEDIN,
      });

      expect(txMemberRepo.save).toHaveBeenCalledWith([
        expect.objectContaining({
          rotationGroupId: GROUP_A_ID,
          messageChannelId: CHANNEL_1_ID,
          position: 0,
        }),
      ]);
    });
  });

  describe('toggleRotationGroupMemberEnabled & updateConnectedAccountRotationOptIn', () => {
    it('scopes member toggle by workspaceId', async () => {
      const updated = await service.toggleRotationGroupMemberEnabled({
        workspaceId: WORKSPACE_ID,
        memberId: 'member-1',
        isEnabled: false,
      });

      expect(updated).toBe(true);
      expect(rotationGroupMemberRepository.update).toHaveBeenCalledWith(
        { id: 'member-1', workspaceId: WORKSPACE_ID },
        { isEnabled: false },
      );
    });

    it('scopes opt-in update by workspaceId and caller userWorkspaceId', async () => {
      const updated = await service.updateConnectedAccountRotationOptIn({
        workspaceId: WORKSPACE_ID,
        connectedAccountId: 'acc-1',
        userWorkspaceId: 'uw-1',
        allowWorkspaceRotation: false,
      });

      expect(updated).toBe(true);
      expect(connectedAccountRepository.update).toHaveBeenCalledWith(
        {
          id: 'acc-1',
          workspaceId: WORKSPACE_ID,
          userWorkspaceId: 'uw-1',
        },
        { allowWorkspaceRotation: false },
      );
    });
  });

  describe('multi-group membership on updateGroup', () => {
    it('only replaces members inside the updated group', async () => {
      rotationGroupRepository.findOne
        .mockResolvedValueOnce({
          id: GROUP_A_ID,
          workspaceId: WORKSPACE_ID,
          name: 'Outbound',
          channelKind: CommunicationChannelKind.EMAIL,
          members: [],
        })
        .mockResolvedValueOnce({
          id: GROUP_A_ID,
          workspaceId: WORKSPACE_ID,
          name: 'Outbound',
          channelKind: CommunicationChannelKind.EMAIL,
          members: [],
        });
      messageChannelRepository.find.mockResolvedValue([
        {
          id: CHANNEL_1_ID,
          workspaceId: WORKSPACE_ID,
          type: MessageChannelType.EMAIL_GROUP,
          handle: 'sales@acme.com',
          connectedAccount: {
            id: 'acc-1',
            provider: ConnectedAccountProvider.EMAIL_GROUP,
            handle: 'sales@acme.com',
          },
        },
      ]);
      txMemberRepo.find.mockResolvedValue([]);

      await service.updateGroup({
        workspaceId: WORKSPACE_ID,
        input: {
          id: GROUP_A_ID,
          members: [{ messageChannelId: CHANNEL_1_ID, position: 0 }],
        },
      });

      expect(txMemberRepo.delete).toHaveBeenCalledTimes(1);
      expect(txMemberRepo.delete).toHaveBeenCalledWith({
        rotationGroupId: GROUP_A_ID,
        workspaceId: WORKSPACE_ID,
      });
    });
  });
});
