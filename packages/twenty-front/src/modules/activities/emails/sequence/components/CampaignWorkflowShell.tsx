import { styled } from '@linaria/react';
import { useLingui } from '@lingui/react/macro';
import { useStore } from 'jotai';
import { useEffect, useState } from 'react';
import { MessageCampaignStatus } from 'twenty-shared/types';
import { isDefined } from 'twenty-shared/utils';
import { IconHistory, IconSend, IconSitemap } from 'twenty-ui/icon';
import { Text } from 'twenty-ui/primitives/typography';
import { themeCssVariables } from 'twenty-ui/theme';

import { CampaignActivityTab } from '@/activities/emails/sequence/components/CampaignActivityTab';
import { CampaignHeaderActions } from '@/activities/emails/sequence/components/CampaignHeaderActions';
import { CampaignLaunchTab } from '@/activities/emails/sequence/components/CampaignLaunchTab';
import { CAMPAIGN_TAB_IDS } from '@/activities/emails/sequence/constants/CampaignTabIds';
import { useCampaignSequenceActions } from '@/activities/emails/sequence/hooks/useCampaignSequenceActions';
import { campaignIdByCoreWorkflowIdFamilyState } from '@/activities/emails/sequence/states/campaignIdByCoreWorkflowIdFamilyState';
import { type MessageCampaign } from '@/activities/emails/types/MessageCampaign';
import { CoreWorkflowEditor } from '@/object-core/workflows/components/CoreWorkflowEditor';
import { useSidePanelMenu } from '@/side-panel/hooks/useSidePanelMenu';
import { TabList } from '@/ui/layout/tab-list/components/TabList';
import { TabListRoot } from '@/ui/layout/tab-list/components/TabListRoot';
import { useTabListActiveTabId } from '@/ui/layout/tab-list/hooks/useTabListActiveTabId';
import { activeTabIdComponentState } from '@/ui/layout/tab-list/states/activeTabIdComponentState';
import { useSetAtomComponentState } from '@/ui/utilities/state/jotai/hooks/useSetAtomComponentState';

const StyledShell = styled.div`
  background: ${themeCssVariables.background.primary};
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 520px;
  position: relative;
  width: 100%;
`;

const StyledTabList = styled(TabList)`
  flex-shrink: 0;
  padding: 0 ${themeCssVariables.spacing[2]};
`;

const StyledTabContent = styled.div`
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  overflow-y: auto;
  position: relative;
  width: 100%;
`;

const StyledLoadingContainer = styled.div`
  align-items: center;
  display: flex;
  flex: 1;
  justify-content: center;
  padding: ${themeCssVariables.spacing[6]};
`;

type CampaignWorkflowShellProps = {
  campaign: MessageCampaign;
};

export const CampaignWorkflowShell = ({
  campaign,
}: CampaignWorkflowShellProps) => {
  const { t } = useLingui();
  const store = useStore();
  const { closeSidePanelMenu } = useSidePanelMenu();
  const { ensureCampaignWorkflow } = useCampaignSequenceActions();

  const [workflowRef, setWorkflowRef] = useState<{
    coreWorkflowId: string;
    coreWorkflowVersionId: string;
  } | null>(null);
  const [failedToLoad, setFailedToLoad] = useState(false);

  useEffect(() => {
    let isCancelled = false;
    setFailedToLoad(false);

    const provision = async () => {
      const result = await ensureCampaignWorkflow(campaign.id);

      if (isCancelled) {
        return;
      }

      if (!isDefined(result)) {
        setFailedToLoad(true);

        return;
      }

      store.set(
        campaignIdByCoreWorkflowIdFamilyState.atomFamily(result.coreWorkflowId),
        campaign.id,
      );
      setWorkflowRef(result);
    };

    void provision();

    return () => {
      isCancelled = true;
    };
  }, [campaign.id, ensureCampaignWorkflow, store]);

  const isEditable =
    campaign.status === MessageCampaignStatus.DRAFT ||
    campaign.status === MessageCampaignStatus.PAUSED;

  const componentInstanceId = `campaign-tabs-${campaign.id}`;
  const tabs = [
    { id: CAMPAIGN_TAB_IDS.SEQUENCE, title: t`Sequence`, Icon: IconSitemap },
    { id: CAMPAIGN_TAB_IDS.ACTIVITY, title: t`Activity`, Icon: IconHistory },
    { id: CAMPAIGN_TAB_IDS.LAUNCH, title: t`Launch`, Icon: IconSend },
  ];
  const defaultTabId =
    campaign.status === MessageCampaignStatus.DRAFT
      ? CAMPAIGN_TAB_IDS.SEQUENCE
      : CAMPAIGN_TAB_IDS.ACTIVITY;
  const activeTabId = useTabListActiveTabId({
    componentInstanceId,
    visibleTabIds: tabs.map((tab) => tab.id),
    defaultTabId,
    behaveAsLinks: false,
  });
  const setActiveTabId = useSetAtomComponentState(
    activeTabIdComponentState,
    componentInstanceId,
  );

  return (
    <StyledShell>
      <TabListRoot componentInstanceId={componentInstanceId}>
        <StyledTabList
          aria-label={t`Campaign sections`}
          tabs={tabs}
          behaveAsLinks={false}
          componentInstanceId={componentInstanceId}
          defaultActiveTabId={defaultTabId}
          onClickTab={closeSidePanelMenu}
          rightComponent={<CampaignHeaderActions campaign={campaign} />}
        />
      </TabListRoot>

      <StyledTabContent>
        {activeTabId === CAMPAIGN_TAB_IDS.ACTIVITY && (
          <CampaignActivityTab
            key={`${campaign.id}:${campaign.status}`}
            campaign={campaign}
          />
        )}
        {activeTabId === CAMPAIGN_TAB_IDS.LAUNCH && (
          <CampaignLaunchTab
            campaign={campaign}
            isWorkflowReady={isDefined(workflowRef)}
            onOpenSequence={() => setActiveTabId(CAMPAIGN_TAB_IDS.SEQUENCE)}
          />
        )}
        {activeTabId === CAMPAIGN_TAB_IDS.SEQUENCE &&
          (isDefined(workflowRef) ? (
            <CoreWorkflowEditor
              coreWorkflowId={workflowRef.coreWorkflowId}
              coreWorkflowVersionId={workflowRef.coreWorkflowVersionId}
              readonly={!isEditable}
            />
          ) : (
            <StyledLoadingContainer>
              <Text size="sm" color="secondary">
                {failedToLoad
                  ? t`Could not load campaign workflow.`
                  : t`Loading campaign workflow...`}
              </Text>
            </StyledLoadingContainer>
          ))}
      </StyledTabContent>
    </StyledShell>
  );
};
