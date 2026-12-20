import { ToolCategory } from 'twenty-shared/ai';
import { z } from 'zod';

import { DefineTool } from 'src/engine/core-modules/tool-provider/decorators/define-tool.decorator';
import { BaseTool } from 'src/engine/core-modules/tool-provider/interfaces/base-tool.interface';
import { type ToolExecuteArgs } from 'src/engine/core-modules/tool-provider/types/tool-execute-args.type';
import { type ToolOutput } from 'src/engine/core-modules/tool/types/tool-output.type';
import { MESSAGE_CAMPAIGN_READ_ACCESS_POLICY } from 'src/modules/emailing/constants/message-campaign-read-access-policy.constant';
import { CampaignSequenceReportService } from 'src/modules/emailing/sequence/services/campaign-sequence-report.service';
import { CustomException } from 'src/utils/custom-exception';

const getCampaignOverviewInputSchema = z.strictObject({
  campaignId: z
    .uuid()
    .describe('The UUID of the messageCampaign record to report on.'),
  includeRecentActivity: z
    .boolean()
    .default(false)
    .describe(
      'Set true to include the most recent enrollment and delivery activity events (up to 25).',
    ),
});

@DefineTool({
  name: 'get_campaign_overview',
  isReadOnly: true,
  category: ToolCategory.ACTION,
  accessPolicy: MESSAGE_CAMPAIGN_READ_ACCESS_POLICY,
  description:
    'Get performance overview and per-step metrics for a sequence campaign: ' +
    'enrolled, in-progress, completed, replied, credit-held counts, per-step sent/opened/clicked/replied/failed stats, ' +
    'and optionally recent activity events.',
})
export class GetCampaignOverviewTool extends BaseTool<
  typeof getCampaignOverviewInputSchema
> {
  readonly inputSchema = getCampaignOverviewInputSchema;

  constructor(private readonly reportService: CampaignSequenceReportService) {
    super();
  }

  async execute({
    input: { campaignId, includeRecentActivity },
    context: { workspaceId },
  }: ToolExecuteArgs<
    typeof getCampaignOverviewInputSchema
  >): Promise<ToolOutput> {
    try {
      const overview = await this.reportService.getOverview({
        workspaceId,
        campaignId,
      });

      const recentActivity = includeRecentActivity
        ? (
            await this.reportService.getActivity({
              workspaceId,
              campaignId,
            })
          ).slice(0, 25)
        : undefined;

      return {
        success: true,
        message:
          `Campaign overview: ${overview.enrolledCount} enrolled, ` +
          `${overview.inProgressCount} in progress, ` +
          `${overview.completedCount} completed, ` +
          `${overview.repliedCount} replied`,
        result: {
          campaignId,
          overview,
          ...(recentActivity ? { recentActivity } : {}),
        },
      };
    } catch (error) {
      if (error instanceof CustomException) {
        return {
          success: false,
          message: 'Failed to get campaign overview',
          error: error.message,
        };
      }

      throw error;
    }
  }
}
