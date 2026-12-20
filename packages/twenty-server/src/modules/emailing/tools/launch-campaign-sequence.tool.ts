import { ToolCategory } from 'twenty-shared/ai';
import { isDefined } from 'twenty-shared/utils';
import { z } from 'zod';

import { EmailingDomainException } from 'src/engine/core-modules/emailing-domain/exceptions/emailing-domain.exception';
import { DefineTool } from 'src/engine/core-modules/tool-provider/decorators/define-tool.decorator';
import { BaseTool } from 'src/engine/core-modules/tool-provider/interfaces/base-tool.interface';
import { type ToolExecuteArgs } from 'src/engine/core-modules/tool-provider/types/tool-execute-args.type';
import { type ToolOutput } from 'src/engine/core-modules/tool/types/tool-output.type';
import { MESSAGE_CAMPAIGN_SEND_ACCESS_POLICY } from 'src/modules/emailing/constants/message-campaign-send-access-policy.constant';
import { CampaignSequenceLifecycleService } from 'src/modules/emailing/sequence/services/campaign-sequence-lifecycle.service';

const launchCampaignSequenceInputSchema = z.strictObject({
  campaignId: z
    .uuid()
    .describe(
      'The UUID of the DRAFT or SCHEDULED sequence campaign to launch.',
    ),
  scheduledAt: z
    .string()
    .datetime({ offset: true })
    .optional()
    .describe(
      'Optional future ISO 8601 date-time to schedule launch for. Omit to launch immediately.',
    ),
  expectedRecipientCount: z
    .number()
    .int()
    .min(1)
    .describe(
      'The recipientCount from check_campaign_launch that the user explicitly approved. Refused if the audience count changed.',
    ),
});

@DefineTool({
  name: 'launch_campaign_sequence',
  isDestructive: true,
  category: ToolCategory.ACTION,
  accessPolicy: MESSAGE_CAMPAIGN_SEND_ACCESS_POLICY,
  description:
    'Launch or schedule a sequence campaign, enrolling its audience list and starting outreach (emails and/or LinkedIn steps). ' +
    'This contacts real people. Only call it after running check_campaign_launch, showing the user the recipient count and sequence summary, and receiving explicit approval.',
})
export class LaunchCampaignSequenceTool extends BaseTool<
  typeof launchCampaignSequenceInputSchema
> {
  readonly inputSchema = launchCampaignSequenceInputSchema;

  constructor(
    private readonly lifecycleService: CampaignSequenceLifecycleService,
  ) {
    super();
  }

  async execute({
    input: { campaignId, scheduledAt, expectedRecipientCount },
    context: { workspaceId, userWorkspaceId },
  }: ToolExecuteArgs<
    typeof launchCampaignSequenceInputSchema
  >): Promise<ToolOutput> {
    if (!isDefined(userWorkspaceId)) {
      return {
        success: false,
        message: 'Failed to launch campaign sequence',
        error: 'This tool can only run on behalf of a workspace member',
      };
    }

    try {
      const check = await this.lifecycleService.getLaunchCheck({
        workspaceId,
        campaignId,
      });

      if (check.issues.length > 0) {
        return {
          success: false,
          message: 'Campaign sequence is not ready to launch',
          error: check.issues.join('; '),
          result: check,
        };
      }

      if (check.recipientCount !== expectedRecipientCount) {
        return {
          success: false,
          message: 'Audience size changed since launch check',
          error: `Expected ${expectedRecipientCount} recipient(s), but the audience list currently has ${check.recipientCount}. Re-confirm with the user before launching.`,
          result: check,
        };
      }

      const scheduledAtDate = isDefined(scheduledAt)
        ? new Date(scheduledAt)
        : undefined;

      const result = await this.lifecycleService.launchSequence({
        workspaceId,
        userWorkspaceId,
        campaignId,
        scheduledAt: scheduledAtDate,
      });

      return {
        success: true,
        message: isDefined(scheduledAtDate)
          ? `Campaign sequence scheduled for ${scheduledAtDate.toISOString()} (${result.enrolledCount} recipient(s))`
          : `Campaign sequence launched to ${result.enrolledCount} recipient(s)`,
        result,
      };
    } catch (error) {
      if (error instanceof EmailingDomainException) {
        return {
          success: false,
          message: 'Failed to launch campaign sequence',
          error: error.message,
        };
      }

      return {
        success: false,
        message: 'Failed to launch campaign sequence',
        error:
          error instanceof Error
            ? error.message
            : 'Failed to launch campaign sequence',
      };
    }
  }
}
