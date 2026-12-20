import { Module } from '@nestjs/common';

import { WorkspaceIteratorModule } from 'src/database/commands/command-runners/workspace-iterator.module';
import { SyncCallStandardObjectsCommand } from 'src/database/commands/upgrade-version-command/2-72/2-72-workspace-command-1796727238881-sync-call-standard-objects.command';
import { RemoveGoToPrefixFromCommandMenuItemLabelsCommand } from 'src/database/commands/upgrade-version-command/2-72/2-72-workspace-command-1796733558000-remove-go-to-prefix-from-command-menu-item-labels.command';
import { SyncCampaignSequenceMetadataCommand } from 'src/database/commands/upgrade-version-command/2-72/2-72-workspace-command-1796756800000-sync-campaign-sequence-metadata.command';
import { ConvertDraftCampaignsToSequencesCommand } from 'src/database/commands/upgrade-version-command/2-72/2-72-workspace-command-1796756801000-convert-draft-campaigns-to-sequences.command';
import { ListEveryCallParticipantCommand } from 'src/database/commands/upgrade-version-command/2-72/2-72-workspace-command-1796797686864-list-every-call-participant.command';
import { SyncCallViewsAndRecordPagesCommand } from 'src/database/commands/upgrade-version-command/2-72/2-72-workspace-command-1796797695120-sync-call-views-and-record-pages.command';
import { SyncListMemberCampaignStatusMetadataCommand } from 'src/database/commands/upgrade-version-command/2-72/2-72-workspace-command-1796900000000-sync-list-member-campaign-status-metadata.command';
import { BackfillListMemberCampaignStatusCommand } from 'src/database/commands/upgrade-version-command/2-72/2-72-workspace-command-1796900001000-backfill-list-member-campaign-status.command';
import { ConvertSingleMessageCampaignsToSequencesCommand } from 'src/database/commands/upgrade-version-command/2-72/2-72-workspace-command-1796900002000-convert-single-message-campaigns-to-sequences.command';
import { DropSingleMessageCampaignMetadataCommand } from 'src/database/commands/upgrade-version-command/2-72/2-72-workspace-command-1796900003000-drop-single-message-campaign-metadata.command';
import { BackfillCampaignBuildingSkillCommand } from 'src/database/commands/upgrade-version-command/2-72/2-72-workspace-command-1796841592120-backfill-campaign-building-skill.command';
import { UpdateRolesSkillAccessModelCommand } from 'src/database/commands/upgrade-version-command/2-72/2-72-workspace-command-1796810082936-update-roles-skill-access-model.command';
import { CopyCommandMenuItemRulesToTreesCommand } from 'src/database/commands/upgrade-version-command/2-72/2-72-workspace-command-1796904883949-copy-command-menu-item-rules-to-trees.command';
import { UpdateViewAndDashboardBuildingSkillsToolArgumentsCommand } from 'src/database/commands/upgrade-version-command/2-72/2-72-workspace-command-1796860027430-update-view-and-dashboard-building-skills-tool-arguments.command';
import { UpdateSkillsToObjectAndFieldToolNamesCommand } from 'src/database/commands/upgrade-version-command/2-72/2-72-workspace-command-1797009622129-update-skills-to-object-and-field-tool-names.command';
import { UpdateSkillsToViewToolNamesCommand } from 'src/database/commands/upgrade-version-command/2-72/2-72-workspace-command-1797030140157-update-skills-to-view-tool-names.command';
import { UpdateSkillsToNameReferencesCommand } from 'src/database/commands/upgrade-version-command/2-72/2-72-workspace-command-1796993010517-update-skills-to-name-references.command';
import { RepointDomainsCommandMenuItemCommand } from 'src/database/commands/upgrade-version-command/2-72/2-72-workspace-command-1796914068000-repoint-domains-command-menu-item.command';
import { SortInboxThreadViewsByLastActivityCommand } from 'src/database/commands/upgrade-version-command/2-72/2-72-workspace-command-1797007564608-sort-inbox-thread-views-by-last-activity.command';
import { UpdateWorkflowBuildingSkillBuildWithStatedDefaultsCommand } from 'src/database/commands/upgrade-version-command/2-72/2-72-workspace-command-1797017975953-update-workflow-building-skill-build-with-stated-defaults.command';
import { CopyRemainingPageLayoutWidgetRulesToConditionalAvailabilityCommand } from 'src/database/commands/upgrade-version-command/2-72/2-72-workspace-command-1797027348504-copy-remaining-page-layout-widget-rules-to-conditional-availability.command';
import { UpdateWorkflowBuildingSkillToolNamesCommand } from 'src/database/commands/upgrade-version-command/2-72/2-72-workspace-command-1797031747989-update-workflow-building-skill-tool-names.command';
import { SwitchRemainingWorkspacesToChatAccessRulesCommand } from 'src/database/commands/upgrade-version-command/2-72/2-72-workspace-command-1797087157000-switch-remaining-workspaces-to-chat-access-rules.command';
import { AgentChatRecordTargetsPathService } from 'src/database/commands/upgrade-version-command/2-72/services/agent-chat-record-targets-path.service';
import { AgentChatShareToParticipantService } from 'src/database/commands/upgrade-version-command/2-72/services/agent-chat-share-to-participant.service';
import { InboxThreadModule } from 'src/engine/metadata-modules/ai/ai-chat/inbox-thread.module';
import { InboxThreadAccessModule } from 'src/engine/permissions/inbox-thread-access/inbox-thread-access.module';
import { PrivateRecordModule } from 'src/engine/permissions/private-record/private-record.module';
import { RecordShareModule } from 'src/engine/permissions/record-share/record-share.module';
import { UpdateRolesSkillSetToolNamesCommand } from 'src/database/commands/upgrade-version-command/2-72/2-72-workspace-command-1797072571586-update-roles-skill-set-tool-names.command';
import { UpdateWorkflowBuildingSkillLifecycleToolsCommand } from 'src/database/commands/upgrade-version-command/2-72/2-72-workspace-command-1797072725002-update-workflow-building-skill-lifecycle-tools.command';
import { ApplicationModule } from 'src/engine/core-modules/application/application.module';
import { FeatureFlagModule } from 'src/engine/core-modules/feature-flag/feature-flag.module';
import { WorkspaceCacheModule } from 'src/engine/workspace-cache/workspace-cache.module';
import { WorkspaceMigrationModule } from 'src/engine/workspace-manager/workspace-migration/workspace-migration.module';

@Module({
  imports: [
    InboxThreadAccessModule,
    InboxThreadModule,
    ApplicationModule,
    FeatureFlagModule,
    PrivateRecordModule,
    RecordShareModule,
    WorkspaceCacheModule,
    WorkspaceIteratorModule,
    WorkspaceMigrationModule,
  ],
  providers: [
    SyncCallStandardObjectsCommand,
    RemoveGoToPrefixFromCommandMenuItemLabelsCommand,
    SyncCampaignSequenceMetadataCommand,
    ConvertDraftCampaignsToSequencesCommand,
    ListEveryCallParticipantCommand,
    SyncCallViewsAndRecordPagesCommand,
    BackfillCampaignBuildingSkillCommand,
    SyncListMemberCampaignStatusMetadataCommand,
    BackfillListMemberCampaignStatusCommand,
    ConvertSingleMessageCampaignsToSequencesCommand,
    DropSingleMessageCampaignMetadataCommand,
    UpdateRolesSkillAccessModelCommand,
    UpdateViewAndDashboardBuildingSkillsToolArgumentsCommand,
    UpdateSkillsToNameReferencesCommand,
    UpdateSkillsToObjectAndFieldToolNamesCommand,
    UpdateSkillsToViewToolNamesCommand,
    CopyCommandMenuItemRulesToTreesCommand,
    RepointDomainsCommandMenuItemCommand,
    SortInboxThreadViewsByLastActivityCommand,
    UpdateWorkflowBuildingSkillBuildWithStatedDefaultsCommand,
    CopyRemainingPageLayoutWidgetRulesToConditionalAvailabilityCommand,
    UpdateWorkflowBuildingSkillToolNamesCommand,
    SwitchRemainingWorkspacesToChatAccessRulesCommand,
    AgentChatRecordTargetsPathService,
    AgentChatShareToParticipantService,
    UpdateRolesSkillSetToolNamesCommand,
    UpdateWorkflowBuildingSkillLifecycleToolsCommand,
  ],
})
export class V2_72_UpgradeVersionCommandModule {}
