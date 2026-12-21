import { useLingui } from '@lingui/react/macro';

import { SettingsPageContainer } from '@/settings/components/SettingsPageContainer';
import { SettingsDiscoveryHeroCard } from '@/settings/components/SettingsDiscoveryHeroCard';
import { ClickTrackingSwitch } from '@/settings/workspace/components/ClickTrackingSwitch';
import { OpenTrackingSwitch } from '@/settings/workspace/components/OpenTrackingSwitch';
import { SettingsWorkspaceEmailGroupSection } from '@/settings/workspace/components/SettingsWorkspaceEmailGroupSection';
import { SettingsWorkspaceEmailSyncSection } from '@/settings/workspace/components/SettingsWorkspaceEmailSyncSection';
import { SettingsWorkspaceLinkedInSection } from '@/settings/workspace/components/SettingsWorkspaceLinkedInSection';
import { SettingsWorkspaceLinkDomainsSection } from '@/settings/workspace/components/SettingsWorkspaceLinkDomainsSection';
import { SettingsPageLayout } from '@/settings/components/layout/SettingsPageLayout';
import { SettingsTabBar } from '@/settings/components/layout/SettingsTabBar';
import { useSettingsActiveTabId } from '@/settings/components/layout/useSettingsActiveTabId';
import { SettingsPath } from 'twenty-shared/types';
import { getSettingsPath } from 'twenty-shared/utils';
import { Section } from 'twenty-ui/components/layout';
import {
  IconBrandWhatsapp,
  IconChevronRight,
  IconForbid,
  IconMailX,
  IconPhone,
} from 'twenty-ui/icon';
import { Button } from 'twenty-ui/primitives/input';
import { Card } from 'twenty-ui/primitives/surfaces';
import coverDark from '~/pages/settings/communications/assets/cover-dark.png';
import coverLight from '~/pages/settings/communications/assets/cover-light.png';
import linkedInCoverDark from '~/pages/settings/communications/assets/linkedin-cover-dark.png';
import linkedInCoverLight from '~/pages/settings/communications/assets/linkedin-cover-light.png';
import { SettingsCardSeparator } from '@/settings/components/SettingsCardSeparator';
import { SettingsOptionCardContentButton } from '@/settings/components/SettingsOptions/SettingsOptionCardContentButton';
import { SettingsSectionAnchor } from '@/settings/components/SettingsSectionAnchor';
import { SETTINGS_COMMUNICATION_PAGE } from '@/settings/workspace/constants/SettingsCommunicationPage';
import { SETTINGS_COMMUNICATION_SECTION_IDS } from '@/settings/workspace/constants/SettingsCommunicationSectionIds';
import { SETTINGS_COMMUNICATION_TABS } from '@/settings/workspace/constants/SettingsCommunicationTabs';
import { useNavigateSettings } from '~/hooks/useNavigateSettings';

const EMAILS_TAB =
  SETTINGS_COMMUNICATION_PAGE.tabs[SETTINGS_COMMUNICATION_TABS.TABS_IDS.EMAILS];
const LINKEDIN_TAB =
  SETTINGS_COMMUNICATION_PAGE.tabs[
    SETTINGS_COMMUNICATION_TABS.TABS_IDS.LINKEDIN
  ];

export const SettingsWorkspaceCommunications = () => {
  const { t } = useLingui();

  const pageLabel = t(SETTINGS_COMMUNICATION_PAGE.label);

  const navigateSettings = useNavigateSettings();

  const tabs = [
    {
      id: SETTINGS_COMMUNICATION_TABS.TABS_IDS.EMAILS,
      title: t(EMAILS_TAB.label),
      Icon: EMAILS_TAB.Icon,
    },
    {
      id: SETTINGS_COMMUNICATION_TABS.TABS_IDS.LINKEDIN,
      title: t(LINKEDIN_TAB.label),
      Icon: LINKEDIN_TAB.Icon,
    },
    {
      id: SETTINGS_COMMUNICATION_TABS.TABS_IDS.WHATSAPP,
      title: t`Whatsapp`,
      Icon: IconBrandWhatsapp,
      disabled: true,
      pill: t`Soon`,
    },
    {
      id: SETTINGS_COMMUNICATION_TABS.TABS_IDS.CALLS,
      title: t`Calls`,
      Icon: IconPhone,
      disabled: true,
      pill: t`Soon`,
    },
  ];

  const activeTabId = useSettingsActiveTabId(
    SETTINGS_COMMUNICATION_TABS.COMPONENT_INSTANCE_ID,
    [
      SETTINGS_COMMUNICATION_TABS.TABS_IDS.EMAILS,
      SETTINGS_COMMUNICATION_TABS.TABS_IDS.LINKEDIN,
    ],
  );

  const isLinkedInTab =
    activeTabId === SETTINGS_COMMUNICATION_TABS.TABS_IDS.LINKEDIN;

  return (
    <SettingsPageLayout
      title={pageLabel}
      secondaryBar={
        <SettingsTabBar
          aria-label={t`Workspace communications`}
          tabs={tabs}
          componentInstanceId={
            SETTINGS_COMMUNICATION_TABS.COMPONENT_INSTANCE_ID
          }
        />
      }
      links={[
        {
          children: t`Workspace`,
          href: getSettingsPath(SettingsPath.General),
        },
        { children: pageLabel },
      ]}
    >
      <SettingsPageContainer>
        <Section.Root>
          <SettingsDiscoveryHeroCard
            lightSrc={isLinkedInTab ? linkedInCoverLight : coverLight}
            darkSrc={isLinkedInTab ? linkedInCoverDark : coverDark}
            instanceIdPrefix="settings-communications-hero"
            tabs={[]}
          />
        </Section.Root>
        {isLinkedInTab ? (
          <SettingsWorkspaceLinkedInSection />
        ) : (
          <>
            <SettingsWorkspaceEmailGroupSection />
            <SettingsWorkspaceLinkDomainsSection />
            <SettingsWorkspaceEmailSyncSection />
            <SettingsSectionAnchor
              sectionId={SETTINGS_COMMUNICATION_SECTION_IDS.SENDING_POLICIES}
            >
              <Section.Root>
                <Section.Header
                  title={t(
                    EMAILS_TAB.sections[
                      SETTINGS_COMMUNICATION_SECTION_IDS.SENDING_POLICIES
                    ].label,
                  )}
                  description={t`Tracking, blocked contacts and opt-outs for this workspace`}
                />
                <Card.Root>
                  <OpenTrackingSwitch divider />
                  <ClickTrackingSwitch divider />
                  <SettingsOptionCardContentButton
                    Icon={IconForbid}
                    title={t`Blocklist`}
                    description={t`People and domains left out of email and calendar sync`}
                    Button={
                      <Button
                        size="sm"
                        variant="outline"
                        endIcon={<IconChevronRight />}
                        onClick={() =>
                          navigateSettings(SettingsPath.WorkspaceBlocklist)
                        }
                      >
                        {t`Manage`}
                      </Button>
                    }
                  />
                  <SettingsCardSeparator />
                  <SettingsOptionCardContentButton
                    Icon={IconMailX}
                    title={t`Unsubscribe`}
                    description={t`Unsubscribers, opt-out topics and the opt-out page`}
                    Button={
                      <Button
                        size="sm"
                        variant="outline"
                        endIcon={<IconChevronRight />}
                        onClick={() =>
                          navigateSettings(SettingsPath.Unsubscribe)
                        }
                      >
                        {t`Manage`}
                      </Button>
                    }
                  />
                </Card.Root>
              </Section.Root>
            </SettingsSectionAnchor>
          </>
        )}
      </SettingsPageContainer>
    </SettingsPageLayout>
  );
};
