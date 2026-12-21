import { styled } from '@linaria/react';
import { useLingui } from '@lingui/react/macro';
import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { MessageChannelType, SettingsPath } from 'twenty-shared/types';
import { getSettingsPath, isDefined } from 'twenty-shared/utils';
import { useToast } from 'twenty-ui/components/feedback';
import { Section } from 'twenty-ui/components/layout';
import { IconMail, IconPlug, IconTrash } from 'twenty-ui/icon';
import { Button } from 'twenty-ui/primitives/input';
import { Text } from 'twenty-ui/primitives/typography';
import { themeCssVariables } from 'twenty-ui/theme';

import { SettingsAccountsMessageChannelDetails } from '@/settings/accounts/components/SettingsAccountsMessageChannelDetails';
import { useDeleteEmailGroupChannel } from '@/settings/accounts/hooks/useDeleteEmailGroupChannel';
import { useMyMessageChannels } from '@/settings/accounts/hooks/useMyMessageChannels';
import { useUpdateEmailGroupChannel } from '@/settings/accounts/hooks/useUpdateEmailGroupChannel';
import { SettingsEditableTitle } from '@/settings/components/SettingsEditableTitle';
import { SettingsPageContainer } from '@/settings/components/SettingsPageContainer';
import { SettingsSkeletonLoader } from '@/settings/components/SettingsSkeletonLoader';
import { SettingsPageLayout } from '@/settings/components/layout/SettingsPageLayout';
import { SettingsTabBar } from '@/settings/components/layout/SettingsTabBar';
import { useSettingsActiveTabId } from '@/settings/components/layout/useSettingsActiveTabId';
import { useEmailingLinkDomains } from '@/settings/workspace/hooks/useEmailingLinkDomains';
import {
  buildWorkspaceConnectionParametersPayload,
  createInitialWorkspaceSmtpImapFormState,
  isWorkspaceSmtpImapFormValid,
  SettingsWorkspaceEmailChannelSmtpImapForm,
  type WorkspaceSmtpImapFormState,
} from '@/settings/workspace/components/SettingsWorkspaceEmailChannelSmtpImapForm';
import { SETTINGS_COMMUNICATION_PAGE } from '@/settings/workspace/constants/SettingsCommunicationPage';
import { SettingsTextInput } from '@/ui/input/components/SettingsTextInput';
import { ConfirmationDialog } from '@/ui/layout/dialog/components/ConfirmationDialog';
import { useDialog } from '@/ui/layout/dialog/hooks/useDialog';
import { useNavigateSettings } from '~/hooks/useNavigateSettings';
import { NotFound } from '~/pages/not-found/NotFound';

const DELETE_EMAIL_GROUP_MODAL_ID = 'delete-email-group-channel-modal';
const EMAIL_GROUP_CHANNEL_TAB_LIST_ID = 'email-group-channel-detail-tabs';

const EMAIL_GROUP_CHANNEL_TAB_IDS = {
  CONNECTION: 'connection',
  SYNC: 'sync',
} as const;

const StyledSaveRow = styled.div`
  display: flex;
  justify-content: flex-end;
  margin-top: ${themeCssVariables.spacing[2]};
`;

export const SettingsWorkspaceCommunicationGroupChannelDetail = () => {
  const { t } = useLingui();
  const navigateSettings = useNavigateSettings();
  const { messageChannelId } = useParams<{ messageChannelId: string }>();
  const { channels, loading } = useMyMessageChannels();
  const { linkDomains } = useEmailingLinkDomains();
  const { openDialog } = useDialog();
  const { enqueueToast } = useToast();
  const { deleteEmailGroupChannel, loading: deleting } =
    useDeleteEmailGroupChannel();
  const { updateEmailGroupChannel, loading: updating } =
    useUpdateEmailGroupChannel();

  const [displayNameDraft, setDisplayNameDraft] = useState<string | null>(null);
  const [connectionState, setConnectionState] =
    useState<WorkspaceSmtpImapFormState | null>(null);
  const [loadedChannelId, setLoadedChannelId] = useState<string | null>(null);
  const [formResetVersion, setFormResetVersion] = useState(0);

  const tabListComponentInstanceId = `${EMAIL_GROUP_CHANNEL_TAB_LIST_ID}-${messageChannelId}`;
  const tabs = [
    {
      id: EMAIL_GROUP_CHANNEL_TAB_IDS.CONNECTION,
      title: t`Connection`,
      Icon: IconPlug,
    },
    {
      id: EMAIL_GROUP_CHANNEL_TAB_IDS.SYNC,
      title: t`Sync`,
      Icon: IconMail,
    },
  ];
  const activeTabId = useSettingsActiveTabId(
    tabListComponentInstanceId,
    tabs.map((tab) => tab.id),
  );

  const channel = channels.find(
    (item) =>
      item.id === messageChannelId &&
      item.type === MessageChannelType.EMAIL_GROUP,
  );

  const existingConnectionParameters =
    channel?.connectedAccount?.connectionParameters ?? null;

  useEffect(() => {
    if (isDefined(channel) && loadedChannelId !== channel.id) {
      setLoadedChannelId(channel.id);
      setDisplayNameDraft(null);
      setConnectionState(
        createInitialWorkspaceSmtpImapFormState(existingConnectionParameters),
      );
      setFormResetVersion((version) => version + 1);
    }
  }, [channel, existingConnectionParameters, loadedChannelId]);

  if (loading) {
    return <SettingsSkeletonLoader />;
  }

  if (!isDefined(channel) || !isDefined(channel.connectedAccount)) {
    return <NotFound />;
  }

  const sourceHandle = channel.connectedAccount.handle;
  const effectiveConnectionState =
    connectionState ??
    createInitialWorkspaceSmtpImapFormState(existingConnectionParameters);
  const canSaveConnection =
    isWorkspaceSmtpImapFormValid(
      effectiveConnectionState,
      existingConnectionParameters,
    ) && !updating;

  const commitDisplayName = async () => {
    const trimmed = (displayNameDraft ?? channel.displayName ?? '').trim();
    const current = channel.displayName ?? '';

    setDisplayNameDraft(null);

    if (trimmed === current) {
      return;
    }

    try {
      const result = await updateEmailGroupChannel({
        id: channel.id,
        displayName: trimmed.length > 0 ? trimmed : null,
      });

      if (isDefined(result.data)) {
        enqueueToast({
          status: 'success',
          children: t`Sender name updated`,
        });
      }
    } catch {
      // Error toast is already displayed by useUpdateEmailGroupChannel
    }
  };

  const handleSaveConnection = async () => {
    const connectionParameters = buildWorkspaceConnectionParametersPayload(
      effectiveConnectionState,
      existingConnectionParameters,
    );

    try {
      const result = await updateEmailGroupChannel({
        id: channel.id,
        connectionParameters,
      });

      if (isDefined(result.data)) {
        setConnectionState(
          createInitialWorkspaceSmtpImapFormState(
            result.data.updateEmailGroupChannel.connectedAccount
              ?.connectionParameters ?? existingConnectionParameters,
          ),
        );
        setFormResetVersion((version) => version + 1);
        enqueueToast({
          status: 'success',
          children: t`Connection settings updated`,
        });
      }
    } catch {
      // Error toast is already displayed by useUpdateEmailGroupChannel
    }
  };

  const handleDelete = async () => {
    try {
      await deleteEmailGroupChannel(channel.id);
      enqueueToast({
        status: 'success',
        children: t`Email channel deleted`,
      });
      navigateSettings(SettingsPath.WorkspaceCommunications);
    } catch {
      // Error toast is already displayed by useDeleteEmailGroupChannel
    }
  };

  return (
    <SettingsPageLayout
      title={
        <SettingsEditableTitle
          instanceId="email-group-channel-title"
          value={displayNameDraft ?? channel.displayName ?? ''}
          placeholder={sourceHandle}
          disabled={updating}
          onChange={setDisplayNameDraft}
          onEnter={commitDisplayName}
          onClickOutside={commitDisplayName}
          onEscape={() => setDisplayNameDraft(null)}
        />
      }
      links={[
        {
          children: t`Workspace`,
          href: getSettingsPath(SettingsPath.General),
        },
        {
          children: t(SETTINGS_COMMUNICATION_PAGE.label),
          href: getSettingsPath(SettingsPath.WorkspaceCommunications),
        },
        { children: sourceHandle },
      ]}
      actionButton={
        <Button
          startIcon={<IconTrash />}
          size="sm"
          disabled={deleting}
          onClick={() => openDialog(DELETE_EMAIL_GROUP_MODAL_ID)}
          variant="outline"
          color="danger"
        >{t`Delete`}</Button>
      }
      secondaryBar={
        <SettingsTabBar
          aria-label={t`Email channel settings`}
          tabs={tabs}
          componentInstanceId={tabListComponentInstanceId}
        />
      }
    >
      <SettingsPageContainer>
        {activeTabId === EMAIL_GROUP_CHANNEL_TAB_IDS.SYNC ? (
          <SettingsAccountsMessageChannelDetails messageChannel={channel} />
        ) : (
          <>
            <Section.Root>
              <Section.Header
                title={t`Shared email`}
                description={t`The workspace email address used for sending and receiving messages on this channel.`}
              />
              <SettingsTextInput
                instanceId="email-group-source"
                value={sourceHandle}
                disabled
                fullWidth
              />
              {(() => {
                const emailDomain = sourceHandle.split('@')[1]?.toLowerCase();
                const linkDomain = linkDomains.find(
                  (item) => item.domain === emailDomain,
                );

                if (!isDefined(linkDomain)) {
                  return null;
                }

                return (
                  <Text size="sm" color="tertiary">
                    {t`Tracking`}: {linkDomain.trackingHostname} ·{' '}
                    {t`Unsubscribe`}: {linkDomain.unsubscribeHostname} ·{' '}
                    {linkDomain.status === 'ACTIVE'
                      ? t`Active`
                      : linkDomain.status === 'FAILED'
                        ? t`Failed`
                        : t`Pending`}
                  </Text>
                );
              })()}
            </Section.Root>

            <Section.Root>
              <SettingsWorkspaceEmailChannelSmtpImapForm
                key={`${channel.id}-${formResetVersion}`}
                value={effectiveConnectionState}
                onChange={setConnectionState}
                existing={existingConnectionParameters}
                disabled={updating}
              />
              <StyledSaveRow>
                <Button
                  variant="solid"
                  color="accent"
                  size="sm"
                  loading={updating}
                  disabled={!canSaveConnection}
                  onClick={handleSaveConnection}
                >
                  {t`Save connection settings`}
                </Button>
              </StyledSaveRow>
            </Section.Root>
          </>
        )}
      </SettingsPageContainer>
      <ConfirmationDialog
        dialogId={DELETE_EMAIL_GROUP_MODAL_ID}
        title={t`Delete email channel`}
        subtitle={t`Are you sure you want to delete ${sourceHandle}? Inbound IMAP sync and outbound SMTP sending for this address will stop working.`}
        onConfirmClick={handleDelete}
        confirmButtonText={t`Delete`}
        confirmButtonColor="danger"
        loading={deleting}
      />
    </SettingsPageLayout>
  );
};
