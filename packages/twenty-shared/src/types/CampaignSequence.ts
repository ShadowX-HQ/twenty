import { type StepFilter, type StepFilterGroup } from './StepFilters';

export type CampaignEnrollmentMode = 'AT_LAUNCH' | 'CONTINUOUS';

export type MessageListMemberCampaignStatus =
  | 'NOT_CONTACTED'
  | 'IN_PROGRESS'
  | 'CONTACTED'
  | 'ENGAGED'
  | 'REPLIED'
  | 'BOUNCED'
  | 'UNSUBSCRIBED'
  | 'SKIPPED'
  | 'FAILED'
  | 'STOPPED';

export type CampaignDayOfWeek = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export type CampaignSendingWindow = {
  daysOfWeek: CampaignDayOfWeek[];
  startTime: string;
  endTime: string;
};

export type CampaignPacingMode = 'INTERVAL' | 'IMMEDIATE_BATCH';

export type CampaignPacingConfig = {
  mode: CampaignPacingMode;
  minIntervalSeconds: number;
  maxIntervalSeconds: number;
  maxSendsPerDayPerChannel?: number | null;
};

export type CampaignExitConditions = {
  stopOnEmailReply: boolean;
  stopOnLinkedInReply: boolean;
  stopOnUnsubscribe: boolean;
  stopOnHardBounce: boolean;
};

export type CampaignOpenTrackingPolicy = {
  excludePrivacyProxyOpens: boolean;
  excludeSuspectedBots: boolean;
};

export type CampaignSendingSchedule = {
  timezone: string;
  windows: CampaignSendingWindow[];
  pacing: CampaignPacingConfig;
  exitConditions: CampaignExitConditions;
  openTrackingPolicy: CampaignOpenTrackingPolicy;
};

export type CampaignStepDelay =
  | {
      mode: 'IMMEDIATE';
    }
  | {
      mode: 'DURATION';
      days: number;
      hours: number;
      minutes: number;
      countBusinessDaysOnly: boolean;
    }
  | {
      mode: 'UNTIL_DATE';
      scheduledDate: string;
    };

export type CampaignStepType =
  | 'SEND_EMAIL'
  | 'SEND_LINKEDIN_CONNECTION'
  | 'SEND_LINKEDIN_DM'
  | 'CONDITION'
  | 'WORKFLOW_ACTION';

export type CampaignStepPosition = {
  x: number;
  y: number;
};

export type CampaignStepBase = {
  id: string;
  type: CampaignStepType;
  name: string;
  position: CampaignStepPosition | null;
  delayBefore: CampaignStepDelay;
  nextStepIds: string[];
};

export type CampaignEmailSenderType =
  | 'EMAIL_GROUP'
  | 'CONNECTED_ACCOUNT'
  | 'ROTATION_GROUP';

export type CampaignSendEmailStepSettings = {
  senderType: CampaignEmailSenderType;
  fromAddress?: string | null;
  connectedAccountId?: string | null;
  rotationGroupId?: string | null;
  unsubscribeTopicId?: string | null;
  replyToPreviousStepId?: string | null;
  subject: string;
  bodyTemplate: string;
  trackOpens: boolean;
  trackClicks: boolean;
};

export type CampaignSendEmailStep = CampaignStepBase & {
  type: 'SEND_EMAIL';
  settings: CampaignSendEmailStepSettings;
};

export type CampaignSendLinkedInConnectionStepSettings = {
  messageChannelId?: string | null;
  rotationGroupId?: string | null;
  noteTemplate?: string | null;
  ifAlreadyConnected: 'CONTINUE' | 'SKIP_TO_NEXT';
};

export type CampaignSendLinkedInConnectionStep = CampaignStepBase & {
  type: 'SEND_LINKEDIN_CONNECTION';
  settings: CampaignSendLinkedInConnectionStepSettings;
};

export type CampaignSendLinkedInDmStepSettings = {
  messageChannelId?: string | null;
  rotationGroupId?: string | null;
  bodyTemplate: string;
  ifNotConnected: 'SKIP_STEP' | 'FAIL_STEP';
};

export type CampaignSendLinkedInDmStep = CampaignStepBase & {
  type: 'SEND_LINKEDIN_DM';
  settings: CampaignSendLinkedInDmStepSettings;
};

export type CampaignConditionPredicate =
  | {
      kind: 'EMAIL_OPENED';
      targetStepId: string;
    }
  | {
      kind: 'LINK_CLICKED';
      targetStepId: string;
      urlContains?: string | null;
    }
  | {
      kind: 'REPLIED';
      targetStepId?: string | null;
      channel?: 'EMAIL' | 'LINKEDIN' | 'ANY';
    }
  | {
      kind: 'LINKEDIN_CONNECTION_ACCEPTED';
      targetStepId: string;
    }
  | {
      kind: 'HAS_LINKEDIN_PROFILE';
    }
  | {
      kind: 'PERSON_FIELD_FILTER';
      stepFilterGroups: StepFilterGroup[];
      stepFilters: StepFilter[];
    }
  | {
      kind: 'ELSE';
    };

export type CampaignConditionBranch = {
  id: string;
  label: string;
  predicate: CampaignConditionPredicate;
  nextStepIds: string[];
};

export type CampaignConditionStepSettings = {
  branches: CampaignConditionBranch[];
};

export type CampaignConditionStep = CampaignStepBase & {
  type: 'CONDITION';
  settings: CampaignConditionStepSettings;
};

export type CampaignWorkflowActionDefinition = {
  id: string;
  name: string;
  type: string;
  valid?: boolean;
  position?: CampaignStepPosition | null;
  nextStepIds?: string[] | null;
  settings?: object;
};

export type CampaignWorkflowActionStep = CampaignStepBase & {
  type: 'WORKFLOW_ACTION';
  // The action itself first, followed by its loop body when it is an iterator.
  settings: { actionSteps: CampaignWorkflowActionDefinition[] };
};

export type CampaignStep =
  | CampaignSendEmailStep
  | CampaignSendLinkedInConnectionStep
  | CampaignSendLinkedInDmStep
  | CampaignConditionStep
  | CampaignWorkflowActionStep;

export type CampaignSequenceDefinition = {
  schemaVersion: number;
  entryStepId: string | null;
  steps: CampaignStep[];
};

export type CampaignDeliveryChannel =
  | 'EMAIL'
  | 'LINKEDIN_CONNECTION'
  | 'LINKEDIN_DM';

export type CampaignEnrollmentStatus =
  | 'ENROLLED'
  | 'ACTIVE'
  | 'WAITING_DELAY'
  | 'WAITING_SEND_SLOT'
  | 'PAUSED'
  | 'COMPLETED'
  | 'EXITED_REPLIED'
  | 'EXITED_UNSUBSCRIBED'
  | 'EXITED_BOUNCED'
  | 'FAILED'
  | 'CANCELED';

export type CampaignEnrollmentStepPhase =
  | 'WAITING_DELAY'
  | 'WAITING_SEND_SLOT'
  | 'EXECUTING';

export type CampaignEnrollmentThreadRef = {
  messageId?: string | null;
  headerMessageId?: string | null;
  messageThreadId?: string | null;
};

export type CampaignEnrollmentStarter = {
  workspaceMemberId: string;
  firstName: string;
  lastName: string;
};

export type CampaignPendingWorkflowRun = {
  stepId: string;
  workflowRunId: string;
  pollCount: number;
  startedAt?: string;
};

export type CampaignEnrollmentAssignedSender = {
  senderType: 'EMAIL_GROUP' | 'CONNECTED_ACCOUNT' | 'LINKEDIN_CHANNEL';
  messageChannelId: string;
  connectedAccountId: string;
  fromAddress?: string | null;
  senderKey: string;
};

export type CampaignEnrollmentContext = {
  stepThreads: Record<string, CampaignEnrollmentThreadRef>;
  assignedSenders?: Record<string, CampaignEnrollmentAssignedSender>;
  stepSenders?: Record<string, CampaignEnrollmentAssignedSender>;
  retryCount?: number;
  lastError?: string | null;
  isHeldForCredits?: boolean;
  startedBy?: CampaignEnrollmentStarter | null;
  stepResults?: Record<string, object>;
  pendingWorkflowRun?: CampaignPendingWorkflowRun | null;
};

export type CampaignEnrollmentStepHistoryEntry = {
  stepId: string;
  stepType: CampaignStepType;
  status: 'COMPLETED' | 'SKIPPED' | 'FAILED';
  enteredAt: string;
  finishedAt: string;
  branchId?: string | null;
  deliveryId?: string | null;
  error?: string | null;
};

export type CampaignBranchMetrics = {
  branchId: string;
  count: number;
};

export type CampaignStepMetrics = {
  stepId: string;
  enrolledCount: number;
  waitingDelayCount: number;
  waitingSendSlotCount: number;
  sentCount: number;
  deliveredCount: number;
  openedCount: number;
  clickedCount: number;
  repliedCount: number;
  acceptedCount: number;
  failedCount: number;
  skippedCount: number;
  branches: CampaignBranchMetrics[];
};

export type CampaignOverviewStep = {
  stepId: string;
  name: string;
  type: CampaignStepType;
  reachedCount: number;
  waitingCount: number;
  sentCount: number;
  openedCount: number;
  clickedCount: number;
  repliedCount: number;
  failedCount: number;
};

export type CampaignOverview = {
  enrolledCount: number;
  inProgressCount: number;
  completedCount: number;
  deliveredCount: number;
  bouncedCount: number;
  failedCount: number;
  repliedCount: number;
  heldForCreditsCount: number;
  hasOpenTracking: boolean;
  hasClickTracking: boolean;
  steps: CampaignOverviewStep[];
};

export type CampaignActivityType =
  | 'ENROLLED'
  | 'SENT'
  | 'OPENED'
  | 'CLICKED'
  | 'REPLIED'
  | 'CONNECTION_ACCEPTED'
  | 'BOUNCED'
  | 'COMPLETED'
  | 'SKIPPED'
  | 'FAILED'
  | 'CONDITION_MET'
  | 'CONDITION_NOT_MET'
  | 'WAITING'
  | 'FINISHED'
  | 'EXITED';

export type CampaignActivityEvent = {
  id: string;
  personId: string;
  type: CampaignActivityType;
  occurredAt: string;
  stepName: string | null;
  detail: string | null;
  workflowRunId: string | null;
};

export type CampaignLaunchCheck = {
  recipientCount: number;
  stepCount: number;
  issues: string[];
};
