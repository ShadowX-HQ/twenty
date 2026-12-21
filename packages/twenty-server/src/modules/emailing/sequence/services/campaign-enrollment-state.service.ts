import { Injectable } from '@nestjs/common';

import {
  type CampaignEnrollmentContext,
  type CampaignEnrollmentStatus,
  type CampaignEnrollmentStepHistoryEntry,
  type CampaignEnrollmentStepPhase,
} from 'twenty-shared/types';
import { In } from 'typeorm';

import { WorkspaceOrmManager } from 'src/engine/twenty-orm/workspace-orm.manager';
import {
  NON_TERMINAL_CAMPAIGN_ENROLLMENT_STATUSES,
  RUNNABLE_CAMPAIGN_ENROLLMENT_STATUSES,
} from 'src/modules/emailing/sequence/constants/campaign-sequence.constants';
import { CampaignEnrollmentWorkspaceEntity } from 'src/modules/emailing/standard-objects/campaign-enrollment.workspace-entity';

export type CampaignEnrollmentWriteResult = 'SAVED' | 'PAUSED' | 'EXITED';

type CampaignEnrollmentProgress = {
  status: 'ACTIVE' | 'WAITING_DELAY' | 'WAITING_SEND_SLOT';
  currentStepId: string | null;
  currentStepPhase: CampaignEnrollmentStepPhase | null;
  nextExecutionAt: Date | null;
  context: CampaignEnrollmentContext;
  stepHistory: CampaignEnrollmentStepHistoryEntry[];
};

type CampaignEnrollmentOutcome = {
  status: Extract<
    CampaignEnrollmentStatus,
    'COMPLETED' | 'FAILED' | 'CANCELED' | 'EXITED_UNSUBSCRIBED'
  >;
  currentStepId: string | null;
  exitReason?: string;
  completedAt?: Date;
  context: CampaignEnrollmentContext;
  stepHistory: CampaignEnrollmentStepHistoryEntry[];
};

// A person can pause, cancel or reply while a job is mid-step, so every write
// a job makes is conditional on the status it is allowed to replace.
@Injectable()
export class CampaignEnrollmentStateService {
  constructor(private readonly workspaceOrmManager: WorkspaceOrmManager) {}

  async saveProgress({
    enrollmentId,
    progress,
  }: {
    enrollmentId: string;
    progress: CampaignEnrollmentProgress;
  }): Promise<CampaignEnrollmentWriteResult> {
    const repository = this.getRepository();

    const saved = await repository.update(
      { id: enrollmentId, status: In(RUNNABLE_CAMPAIGN_ENROLLMENT_STATUSES) },
      progress,
    );

    if ((saved.affected ?? 0) > 0) {
      return 'SAVED';
    }

    const { status, ...position } = progress;
    const savedWhilePaused = await repository.update(
      { id: enrollmentId, status: 'PAUSED' },
      { ...position, pausedPriorStatus: status },
    );

    if ((savedWhilePaused.affected ?? 0) > 0) {
      return 'PAUSED';
    }

    await repository.update(
      { id: enrollmentId },
      { context: progress.context, stepHistory: progress.stepHistory },
    );

    return 'EXITED';
  }

  async finish({
    enrollmentId,
    outcome,
  }: {
    enrollmentId: string;
    outcome: CampaignEnrollmentOutcome;
  }): Promise<void> {
    const repository = this.getRepository();

    const finished = await repository.update(
      {
        id: enrollmentId,
        status: In(NON_TERMINAL_CAMPAIGN_ENROLLMENT_STATUSES),
      },
      {
        ...outcome,
        currentStepPhase: null,
        nextExecutionAt: null,
        pausedPriorStatus: null,
        completedAt: outcome.completedAt ?? new Date(),
      },
    );

    if ((finished.affected ?? 0) > 0) {
      return;
    }

    await repository.update(
      { id: enrollmentId },
      { context: outcome.context, stepHistory: outcome.stepHistory },
    );
  }

  private getRepository() {
    return this.workspaceOrmManager.getRepositoryWithoutPermissionChecks(
      CampaignEnrollmentWorkspaceEntity,
      { shouldSkipEventEmission: true },
    );
  }
}
