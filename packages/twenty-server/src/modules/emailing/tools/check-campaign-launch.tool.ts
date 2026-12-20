import { ToolCategory } from 'twenty-shared/ai';
import { z } from 'zod';

import { DefineTool } from 'src/engine/core-modules/tool-provider/decorators/define-tool.decorator';
import { BaseTool } from 'src/engine/core-modules/tool-provider/interfaces/base-tool.interface';
import { type ToolExecuteArgs } from 'src/engine/core-modules/tool-provider/types/tool-execute-args.type';
import { type ToolOutput } from 'src/engine/core-modules/tool/types/tool-output.type';
import { MESSAGE_CAMPAIGN_READ_ACCESS_POLICY } from 'src/modules/emailing/constants/message-campaign-read-access-policy.constant';
import { CampaignSequenceLifecycleService } from 'src/modules/emailing/sequence/services/campaign-sequence-lifecycle.service';
import { CustomException } from 'src/utils/custom-exception';

const checkCampaignLaunchInputSchema = z.strictObject({
  campaignId: z
    .uuid()
    .describe('The UUID of the messageCampaign record to validate for launch.'),
});

@DefineTool({
  name: 'check_campaign_launch',
  isReadOnly: true,
  category: ToolCategory.ACTION,
  accessPolicy: MESSAGE_CAMPAIGN_READ_ACCESS_POLICY,
  description:
    'Validate whether a sequence campaign is ready to launch without launching it. ' +
    'Returns recipientCount, stepCount, readyToLaunch, and any blocking issues ' +
    '(missing audience list, unconfigured sender or rotation group, missing subject/body, invalid schedule, etc.). ' +
    'Always call this before launch_campaign_sequence and show the recipient count to the user.',
})
export class CheckCampaignLaunchTool extends BaseTool<
  typeof checkCampaignLaunchInputSchema
> {
  readonly inputSchema = checkCampaignLaunchInputSchema;

  constructor(
    private readonly lifecycleService: CampaignSequenceLifecycleService,
  ) {
    super();
  }

  async execute({
    input: { campaignId },
    context: { workspaceId },
  }: ToolExecuteArgs<
    typeof checkCampaignLaunchInputSchema
  >): Promise<ToolOutput> {
    try {
      const check = await this.lifecycleService.getLaunchCheck({
        workspaceId,
        campaignId,
      });
      const readyToLaunch = check.issues.length === 0;

      return {
        success: true,
        message: readyToLaunch
          ? `Campaign is ready to launch to ${check.recipientCount} recipient(s) across ${check.stepCount} step(s)`
          : `Campaign is not ready to launch: ${check.issues.join('; ')}`,
        result: {
          campaignId,
          readyToLaunch,
          ...check,
        },
      };
    } catch (error) {
      if (error instanceof CustomException) {
        return {
          success: false,
          message: 'Failed to check campaign launch readiness',
          error: error.message,
        };
      }

      throw error;
    }
  }
}
