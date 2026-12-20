import { Injectable, type OnModuleInit } from '@nestjs/common';

import {
  type CampaignEnrollmentStatus,
  MessageCampaignStatus,
} from 'twenty-shared/types';
import { isDefined } from 'twenty-shared/utils';

import { type PendingWakeUpEntity } from 'src/engine/core-modules/pending-wake-up/entities/pending-wake-up.entity';
import { PendingWakeUpOwnerHandlerRegistryService } from 'src/engine/core-modules/pending-wake-up/services/pending-wake-up-owner-handler-registry.service';
import { PendingWakeUpService } from 'src/engine/core-modules/pending-wake-up/services/pending-wake-up.service';
import { type PendingWakeUpOutcome } from 'src/engine/core-modules/pending-wake-up/types/pending-wake-up-outcome.type';
import { type PendingWakeUpOwnerHandler } from 'src/engine/core-modules/pending-wake-up/types/pending-wake-up-owner-handler.type';
import { type PendingWakeUpOwnerState } from 'src/engine/core-modules/pending-wake-up/types/pending-wake-up-owner-state.type';
import { buildSystemAuthContext } from 'src/engine/twenty-orm/utils/build-system-auth-context.util';
import { WorkspaceOrmManager } from 'src/engine/twenty-orm/workspace-orm.manager';
import { CAMPAIGN_ENROLLMENT_WAKE_UP_OWNER_TYPE } from 'src/modules/emailing/sequence/constants/campaign-sequence.constants';
import { CampaignEnrollmentQueueService } from 'src/modules/emailing/sequence/services/campaign-enrollment-queue.service';
import { CampaignEnrollmentWorkspaceEntity } from 'src/modules/emailing/standard-objects/campaign-enrollment.workspace-entity';
import { MessageCampaignWorkspaceEntity } from 'src/modules/emailing/standard-objects/message-campaign.workspace-entity';

const WAITING_ENROLLMENT_STATUSES: ReadonlySet<CampaignEnrollmentStatus> =
  new Set(['WAITING_DELAY', 'WAITING_SEND_SLOT']);

type CampaignEnrollmentWakeUpPayload = {
  campaignId?: string;
  stepId?: string;
  purpose?: 'DELAY' | 'SEND_SLOT' | 'SEND_SLOT_RETRY';
};

@Injectable()
export class CampaignEnrollmentWakeUpHandler
  implements
    PendingWakeUpOwnerHandler<CampaignEnrollmentWorkspaceEntity>,
    OnModuleInit
{
  constructor(
    private readonly pendingWakeUpOwnerHandlerRegistryService: PendingWakeUpOwnerHandlerRegistryService,
    private readonly pendingWakeUpService: PendingWakeUpService,
    private readonly workspaceOrmManager: WorkspaceOrmManager,
    private readonly enrollmentQueueService: CampaignEnrollmentQueueService,
  ) {}

  onModuleInit(): void {
    this.pendingWakeUpOwnerHandlerRegistryService.register(
      CAMPAIGN_ENROLLMENT_WAKE_UP_OWNER_TYPE,
      this,
    );
  }

  async getOwnerState(
    wakeUp: PendingWakeUpEntity,
  ): Promise<PendingWakeUpOwnerState<CampaignEnrollmentWorkspaceEntity>> {
    const authContext = buildSystemAuthContext(wakeUp.workspaceId);

    return this.workspaceOrmManager.executeInWorkspaceContext(async () => {
      const enrollment = await this.workspaceOrmManager
        .getRepositoryWithoutPermissionChecks(
          CampaignEnrollmentWorkspaceEntity,
          { shouldSkipEventEmission: true },
        )
        .findOneBy({ id: wakeUp.ownerId });

      if (!isDefined(enrollment)) {
        return { status: 'GONE', owner: null };
      }

      if (enrollment.status === 'PAUSED') {
        return { status: 'NOT_READY' };
      }

      if (!WAITING_ENROLLMENT_STATUSES.has(enrollment.status)) {
        return { status: 'GONE', owner: enrollment };
      }

      const campaign = await this.workspaceOrmManager
        .getRepositoryWithoutPermissionChecks(MessageCampaignWorkspaceEntity, {
          shouldSkipEventEmission: true,
        })
        .findOneBy({ id: enrollment.campaignId });

      if (!isDefined(campaign)) {
        return { status: 'GONE', owner: enrollment };
      }

      if (campaign.status === MessageCampaignStatus.PAUSED) {
        return { status: 'NOT_READY' };
      }

      if (campaign.status !== MessageCampaignStatus.ACTIVE) {
        return { status: 'GONE', owner: enrollment };
      }

      return { status: 'WAITING', owner: enrollment };
    }, authContext);
  }

  async getReadPermissions(): Promise<null> {
    // Campaign enrollments only arm TIME wake-ups, never database EVENT wake-ups.
    return null;
  }

  async resolve({
    wakeUp,
    isOwnerGone,
  }: {
    wakeUp: PendingWakeUpEntity;
    outcome: PendingWakeUpOutcome;
    isOwnerGone: boolean;
  }): Promise<void> {
    const claimed = await this.pendingWakeUpService.claim({
      workspaceId: wakeUp.workspaceId,
      wakeUpId: wakeUp.id,
    });

    if (!isDefined(claimed) || isOwnerGone) {
      return;
    }

    const payload = (claimed.payload ?? {}) as CampaignEnrollmentWakeUpPayload;

    await this.enrollmentQueueService.queueAdvance({
      workspaceId: wakeUp.workspaceId,
      enrollmentId: wakeUp.ownerId,
      expectedStepId: payload.stepId,
      resumedFromPurpose: payload.purpose,
    });
  }
}
