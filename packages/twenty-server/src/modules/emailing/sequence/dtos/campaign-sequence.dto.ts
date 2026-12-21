import { Field, InputType, Int, ObjectType } from '@nestjs/graphql';

import {
  IsDate,
  IsEmail,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
} from 'class-validator';
import GraphQLJSON from 'graphql-type-json';
import {
  type CampaignActivityType,
  type CampaignEnrollmentMode,
  type CampaignSendingSchedule,
  type CampaignSequenceDefinition,
  type CampaignStepType,
} from 'twenty-shared/types';

import { UUIDScalarType } from 'src/engine/api/graphql/workspace-schema-builder/graphql-types/scalars';

@InputType()
export class SaveMessageCampaignSequenceInput {
  @Field(() => UUIDScalarType)
  @IsUUID()
  campaignId: string;

  @Field(() => GraphQLJSON, { nullable: true })
  @IsOptional()
  sequenceDefinition?: CampaignSequenceDefinition | null;

  @Field(() => GraphQLJSON, { nullable: true })
  @IsOptional()
  sendingSchedule?: CampaignSendingSchedule | null;
}

@InputType()
export class LaunchMessageCampaignSequenceInput {
  @Field(() => UUIDScalarType)
  @IsUUID()
  campaignId: string;

  @Field(() => Date, { nullable: true })
  @IsOptional()
  @IsDate()
  scheduledAt?: Date;
}

@InputType()
export class MessageCampaignSequenceActionInput {
  @Field(() => UUIDScalarType)
  @IsUUID()
  campaignId: string;
}

@InputType()
export class SetMessageCampaignEnrollmentModeInput {
  @Field(() => UUIDScalarType)
  @IsUUID()
  campaignId: string;

  @Field(() => String)
  @IsIn(['AT_LAUNCH', 'CONTINUOUS'])
  enrollmentMode: CampaignEnrollmentMode;
}

@ObjectType('SetMessageCampaignEnrollmentModeOutput')
export class SetMessageCampaignEnrollmentModeOutputDTO {
  @Field(() => UUIDScalarType)
  campaignId: string;

  @Field(() => String)
  enrollmentMode: CampaignEnrollmentMode;
}

@InputType()
export class SendMessageCampaignStepTestInput {
  @Field(() => UUIDScalarType)
  @IsUUID()
  campaignId: string;

  @Field(() => String)
  @IsString()
  @IsNotEmpty()
  stepId: string;

  @Field(() => String)
  @IsEmail()
  toAddress: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  subject?: string;

  @Field(() => String, { nullable: true })
  @IsOptional()
  @IsString()
  body?: string;
}

@ObjectType('SendMessageCampaignStepTestOutput')
export class SendMessageCampaignStepTestOutputDTO {
  @Field(() => Boolean)
  success: boolean;
}

@InputType()
export class StopCampaignEnrollmentInput {
  @Field(() => UUIDScalarType)
  @IsUUID()
  enrollmentId: string;
}

@ObjectType('EnsureMessageCampaignWorkflowOutput')
export class EnsureMessageCampaignWorkflowOutputDTO {
  @Field(() => UUIDScalarType)
  coreWorkflowId: string;

  @Field(() => UUIDScalarType)
  coreWorkflowVersionId: string;
}

@ObjectType('CampaignSequenceActionOutput')
export class CampaignSequenceActionOutputDTO {
  @Field(() => UUIDScalarType)
  campaignId: string;

  @Field(() => String)
  status: string;

  @Field(() => Int, { nullable: true })
  enrolledCount?: number;
}

@ObjectType('CampaignBranchMetrics')
export class CampaignBranchMetricsDTO {
  @Field(() => String)
  branchId: string;

  @Field(() => Int)
  count: number;
}

@ObjectType('CampaignStepMetrics')
export class CampaignStepMetricsDTO {
  @Field(() => String)
  stepId: string;

  @Field(() => Int)
  enrolledCount: number;

  @Field(() => Int)
  waitingDelayCount: number;

  @Field(() => Int)
  waitingSendSlotCount: number;

  @Field(() => Int)
  sentCount: number;

  @Field(() => Int)
  deliveredCount: number;

  @Field(() => Int)
  openedCount: number;

  @Field(() => Int)
  clickedCount: number;

  @Field(() => Int)
  repliedCount: number;

  @Field(() => Int)
  acceptedCount: number;

  @Field(() => Int)
  failedCount: number;

  @Field(() => Int)
  skippedCount: number;

  @Field(() => [CampaignBranchMetricsDTO])
  branches: CampaignBranchMetricsDTO[];
}

@ObjectType('CampaignEnrollmentItem')
export class CampaignEnrollmentItemDTO {
  @Field(() => UUIDScalarType)
  id: string;

  @Field(() => UUIDScalarType)
  campaignId: string;

  @Field(() => UUIDScalarType)
  personId: string;

  @Field(() => String)
  status: string;

  @Field(() => String, { nullable: true })
  currentStepId: string | null;

  @Field(() => Date, { nullable: true })
  nextExecutionAt: Date | null;

  @Field(() => Date)
  enrolledAt: Date;

  @Field(() => Date, { nullable: true })
  completedAt: Date | null;

  @Field(() => Date, { nullable: true })
  repliedAt: Date | null;

  @Field(() => String, { nullable: true })
  exitReason: string | null;

  @Field(() => GraphQLJSON, { nullable: true })
  stepHistory: unknown;
}

@ObjectType('CampaignOverviewStep')
export class CampaignOverviewStepDTO {
  @Field(() => String)
  stepId: string;

  @Field(() => String)
  name: string;

  @Field(() => String)
  type: CampaignStepType;

  @Field(() => Int)
  reachedCount: number;

  @Field(() => Int)
  waitingCount: number;

  @Field(() => Int)
  sentCount: number;

  @Field(() => Int)
  openedCount: number;

  @Field(() => Int)
  clickedCount: number;

  @Field(() => Int)
  repliedCount: number;

  @Field(() => Int)
  failedCount: number;
}

@ObjectType('CampaignOverview')
export class CampaignOverviewDTO {
  @Field(() => Int)
  enrolledCount: number;

  @Field(() => Int)
  inProgressCount: number;

  @Field(() => Int)
  completedCount: number;

  @Field(() => Int)
  deliveredCount: number;

  @Field(() => Int)
  bouncedCount: number;

  @Field(() => Int)
  failedCount: number;

  @Field(() => Int)
  repliedCount: number;

  @Field(() => Int)
  heldForCreditsCount: number;

  @Field(() => Boolean)
  hasOpenTracking: boolean;

  @Field(() => Boolean)
  hasClickTracking: boolean;

  @Field(() => [CampaignOverviewStepDTO])
  steps: CampaignOverviewStepDTO[];
}

@ObjectType('CampaignActivityEvent')
export class CampaignActivityEventDTO {
  @Field(() => String)
  id: string;

  @Field(() => UUIDScalarType)
  personId: string;

  @Field(() => String)
  type: CampaignActivityType;

  @Field(() => Date)
  occurredAt: Date;

  @Field(() => String, { nullable: true })
  stepName: string | null;

  @Field(() => String, { nullable: true })
  detail: string | null;

  @Field(() => UUIDScalarType, { nullable: true })
  workflowRunId: string | null;
}

@ObjectType('CampaignLaunchCheck')
export class CampaignLaunchCheckDTO {
  @Field(() => Int)
  recipientCount: number;

  @Field(() => Int)
  stepCount: number;

  @Field(() => [String])
  issues: string[];
}
