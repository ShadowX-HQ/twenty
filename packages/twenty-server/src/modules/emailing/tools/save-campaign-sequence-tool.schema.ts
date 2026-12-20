import {
  campaignConditionPredicateSchema,
  campaignStepPositionSchema,
  emailDocumentSchema,
} from 'twenty-shared/utils';
import { z } from 'zod';

const TIME_HH_MM_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

const campaignDelayInputSchema = z
  .discriminatedUnion('mode', [
    z.object({
      mode: z.literal('IMMEDIATE'),
    }),
    z.object({
      mode: z.literal('DURATION'),
      days: z.number().int().min(0).max(365).default(0),
      hours: z.number().int().min(0).max(23).default(0),
      minutes: z.number().int().min(0).max(59).default(0),
      countBusinessDaysOnly: z.boolean().default(false),
    }),
    z.object({
      mode: z.literal('UNTIL_DATE'),
      scheduledDate: z
        .string()
        .min(1)
        .describe('ISO 8601 date-time string to wait until.'),
    }),
  ])
  .describe(
    'Wait before running this step. Use {"mode":"IMMEDIATE"} for the first step, or {"mode":"DURATION","days":3,"hours":0,"minutes":0,"countBusinessDaysOnly":false} for follow-ups.',
  );

const stepBaseInputSchema = z.object({
  id: z
    .string()
    .min(1)
    .describe(
      'Unique step identifier within this sequence (UUID or short id like "step-1"). Referenced by entryStepId, nextStepIds, replyToPreviousStepId, and condition targetStepId.',
    ),
  name: z
    .string()
    .min(1)
    .max(120)
    .describe('Human-readable label shown on the campaign workflow canvas.'),
  delayBefore: campaignDelayInputSchema.optional(),
  nextStepIds: z
    .array(z.string().min(1))
    .max(1)
    .optional()
    .describe(
      'Zero or one downstream step ID. Parallel outgoing edges are not supported (use a CONDITION step to branch). Omit or pass [] for terminal steps.',
    ),
  position: campaignStepPositionSchema
    .optional()
    .describe('Optional {x, y} canvas coordinates. Omit for automatic layout.'),
});

const sendEmailStepInputSchema = stepBaseInputSchema.extend({
  type: z.literal('SEND_EMAIL'),
  settings: z.object({
    senderType: z
      .enum(['ROTATION_GROUP', 'EMAIL_GROUP', 'CONNECTED_ACCOUNT'])
      .optional()
      .describe(
        'How the email sender is selected: ROTATION_GROUP (requires EMAIL rotationGroupId), EMAIL_GROUP (requires fromAddress from emailGroupChannels), or CONNECTED_ACCOUNT (requires connectedAccountId). Inferred if omitted.',
      ),
    rotationGroupId: z
      .string()
      .nullable()
      .optional()
      .describe(
        'UUID of an EMAIL communication rotation group (from list_campaign_sending_options.rotationGroups where channelKind === "EMAIL").',
      ),
    fromAddress: z
      .string()
      .nullable()
      .optional()
      .describe(
        'Workspace EMAIL_GROUP sender email address when senderType is EMAIL_GROUP.',
      ),
    connectedAccountId: z
      .string()
      .nullable()
      .optional()
      .describe(
        'Personal connected email account UUID when senderType is CONNECTED_ACCOUNT.',
      ),
    unsubscribeTopicId: z
      .string()
      .nullable()
      .optional()
      .describe('Optional unsubscribe topic UUID.'),
    replyToPreviousStepId: z
      .string()
      .nullable()
      .optional()
      .describe(
        'Optional ID of an upstream SEND_EMAIL step to send this email as a reply in the same thread. When set, subject may be empty to inherit "Re: <parent subject>".',
      ),
    subject: z
      .string()
      .max(998)
      .optional()
      .describe(
        'Email subject line. Optional when replyToPreviousStepId is set (inherits "Re: <parent subject>"). Supports {{variables}} and fallback syntax {{name.firstName | default: "there"}}.',
      ),
    body: z
      .union([emailDocumentSchema, z.string()])
      .optional()
      .describe(
        'Email body: either a structured TipTap email document ({type: "doc", content: [...]}) or plain text (blank lines split paragraphs; converted automatically to a valid TipTap email document). Supports {{variables}} from list_campaign_sending_options.availableVariables.',
      ),
    bodyTemplate: z
      .union([emailDocumentSchema, z.string()])
      .optional()
      .describe('Alias for body.'),
    trackOpens: z.boolean().optional(),
    trackClicks: z.boolean().optional(),
  }),
});

const sendLinkedInConnectionStepInputSchema = stepBaseInputSchema.extend({
  type: z.literal('SEND_LINKEDIN_CONNECTION'),
  settings: z.object({
    rotationGroupId: z
      .string()
      .nullable()
      .optional()
      .describe(
        'UUID of a LINKEDIN communication rotation group (from list_campaign_sending_options.rotationGroups where channelKind === "LINKEDIN").',
      ),
    messageChannelId: z
      .string()
      .nullable()
      .optional()
      .describe(
        'Specific LinkedIn messageChannelId (from list_campaign_sending_options.linkedInChannels) if not using a rotation group.',
      ),
    noteTemplate: z
      .string()
      .nullable()
      .optional()
      .describe(
        'Optional connection request note (max 300 characters when static). Supports {{variables}}.',
      ),
    note: z.string().nullable().optional().describe('Alias for noteTemplate.'),
    ifAlreadyConnected: z
      .enum(['CONTINUE', 'SKIP_TO_NEXT'])
      .optional()
      .describe(
        'Behavior if recipient is already connected on LinkedIn (default: SKIP_TO_NEXT).',
      ),
  }),
});

const sendLinkedInDmStepInputSchema = stepBaseInputSchema.extend({
  type: z.literal('SEND_LINKEDIN_DM'),
  settings: z.object({
    rotationGroupId: z
      .string()
      .nullable()
      .optional()
      .describe(
        'UUID of a LINKEDIN communication rotation group (from list_campaign_sending_options.rotationGroups where channelKind === "LINKEDIN").',
      ),
    messageChannelId: z
      .string()
      .nullable()
      .optional()
      .describe(
        'Specific LinkedIn messageChannelId (from list_campaign_sending_options.linkedInChannels) if not using a rotation group.',
      ),
    bodyTemplate: z
      .string()
      .optional()
      .describe('Plain text LinkedIn message body. Supports {{variables}}.'),
    message: z.string().optional().describe('Alias for bodyTemplate.'),
    ifNotConnected: z
      .enum(['SKIP_STEP', 'FAIL_STEP'])
      .optional()
      .describe(
        'Behavior if recipient is not connected on LinkedIn (default: SKIP_STEP).',
      ),
  }),
});

const conditionBranchInputSchema = z.object({
  id: z.string().min(1).describe('Unique branch ID within this condition.'),
  label: z
    .string()
    .min(1)
    .describe('Short branch label (e.g. "Opened email", "Accepted", "Else").'),
  predicate: campaignConditionPredicateSchema.describe(
    'Condition predicate. Must end the branches array with an {"kind": "ELSE"} branch. EMAIL_OPENED / LINK_CLICKED must reference an upstream SEND_EMAIL targetStepId; LINKEDIN_CONNECTION_ACCEPTED must reference an upstream SEND_LINKEDIN_CONNECTION targetStepId.',
  ),
  nextStepIds: z
    .array(z.string().min(1))
    .max(1)
    .optional()
    .describe('Zero or one downstream step ID for this branch.'),
});

const conditionStepInputSchema = stepBaseInputSchema.extend({
  type: z.literal('CONDITION'),
  settings: z.object({
    branches: z
      .array(conditionBranchInputSchema)
      .min(2)
      .describe(
        'At least two branches; the last branch MUST have kind "ELSE".',
      ),
  }),
});

const workflowActionStepInputSchema = stepBaseInputSchema.extend({
  type: z.literal('WORKFLOW_ACTION'),
  settings: z
    .object({
      actionSteps: z
        .array(
          z.looseObject({
            id: z.string().min(1),
            name: z.string(),
            type: z.string().min(1),
            nextStepIds: z.array(z.string()).nullable().optional(),
          }),
        )
        .min(1),
    })
    .describe(
      'Pass through existing WORKFLOW_ACTION steps returned by get_campaign_sequence unchanged unless explicitly removing them.',
    ),
});

const sequenceStepInputSchema = z.discriminatedUnion('type', [
  sendEmailStepInputSchema,
  sendLinkedInConnectionStepInputSchema,
  sendLinkedInDmStepInputSchema,
  conditionStepInputSchema,
  workflowActionStepInputSchema,
]);

const sendingWindowInputSchema = z.object({
  daysOfWeek: z
    .array(z.number().int().min(0).max(6))
    .min(1)
    .describe('Days of week (0 = Sunday, 1 = Monday, ..., 6 = Saturday).'),
  startTime: z
    .string()
    .regex(TIME_HH_MM_PATTERN)
    .describe('Window start time in 24h HH:MM format, e.g. "09:00".'),
  endTime: z
    .string()
    .regex(TIME_HH_MM_PATTERN)
    .describe('Window end time in 24h HH:MM format, e.g. "17:00".'),
});

const sendingScheduleInputSchema = z.object({
  timezone: z
    .string()
    .min(1)
    .optional()
    .describe('IANA timezone name, e.g. "America/New_York" or "UTC".'),
  windows: z.array(sendingWindowInputSchema).min(1).optional(),
  pacing: z
    .object({
      mode: z.enum(['INTERVAL', 'IMMEDIATE_BATCH']).optional(),
      minIntervalSeconds: z.number().int().min(0).max(86_400).optional(),
      maxIntervalSeconds: z.number().int().min(0).max(86_400).optional(),
      maxSendsPerDayPerChannel: z
        .number()
        .int()
        .min(1)
        .max(100_000)
        .nullable()
        .optional(),
    })
    .optional(),
  exitConditions: z
    .object({
      stopOnEmailReply: z.boolean().optional(),
      stopOnLinkedInReply: z.boolean().optional(),
      stopOnUnsubscribe: z.boolean().optional(),
      stopOnHardBounce: z.boolean().optional(),
    })
    .optional(),
  openTrackingPolicy: z
    .object({
      excludePrivacyProxyOpens: z.boolean().optional(),
      excludeSuspectedBots: z.boolean().optional(),
    })
    .optional(),
});

export const saveCampaignSequenceInputSchema = z.strictObject({
  campaignId: z
    .uuid()
    .optional()
    .describe(
      'Omit to create a new draft sequence campaign. Provide the UUID of an existing DRAFT or PAUSED messageCampaign record to update it.',
    ),
  name: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .optional()
    .describe('Campaign name shown in the Campaigns list.'),
  listId: z
    .uuid()
    .nullable()
    .optional()
    .describe('UUID of the audience messageList record to enroll on launch.'),
  enrollmentMode: z
    .enum(['AT_LAUNCH', 'CONTINUOUS'])
    .optional()
    .describe(
      'AT_LAUNCH enrolls the list once at launch. CONTINUOUS also enrolls people added to the list while the campaign is active, and keeps the campaign open until switched back.',
    ),
  sendingSchedule: sendingScheduleInputSchema
    .optional()
    .describe(
      'Partial or full sending schedule (timezone, sending windows, pacing, exit conditions, open tracking). Unspecified fields inherit the existing schedule or defaults.',
    ),
  sequenceDefinition: z
    .object({
      entryStepId: z
        .string()
        .min(1)
        .nullable()
        .describe('ID of the first step in the sequence.'),
      steps: z
        .array(sequenceStepInputSchema)
        .min(1)
        .describe(
          'Complete ordered list of steps replacing the campaign sequence and syncing its backing workflow canvas.',
        ),
    })
    .optional()
    .describe(
      'Full sequence graph. Replaces the sequence steps and automatically syncs the backing coreWorkflow canvas so the UI reflects your changes immediately.',
    ),
});

export type SaveCampaignSequenceToolInput = z.infer<
  typeof saveCampaignSequenceInputSchema
>;
