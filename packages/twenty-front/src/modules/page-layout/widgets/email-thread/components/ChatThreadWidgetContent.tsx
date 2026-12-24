import { CustomResolverFetchMoreLoader } from '@/activities/components/CustomResolverFetchMoreLoader';
import { ChatThreadComposer } from '@/activities/emails/components/ChatThreadComposer';
import { ChatThreadDisconnectedBanner } from '@/activities/emails/components/ChatThreadDisconnectedBanner';
import { ChatThreadMessages } from '@/activities/emails/components/ChatThreadMessages';
import { useChatThreadCounterparts } from '@/activities/emails/hooks/useChatThreadCounterparts';
import { useKeepScrollPositionOnPrepend } from '@/activities/emails/hooks/useKeepScrollPositionOnPrepend';
import { useSendPendingChatMessage } from '@/activities/emails/hooks/useSendPendingChatMessage';
import { useReplyConnectedAccount } from '@/activities/emails/hooks/useReplyConnectedAccount';
import { useStickToBottomScroll } from '@/activities/emails/hooks/useStickToBottomScroll';
import { type EmailThreadMessageWithSender } from '@/activities/emails/types/EmailThreadMessageWithSender';
import { getDisplayNameFromParticipant } from '@/activities/emails/utils/getDisplayNameFromParticipant';
import { currentWorkspaceMemberState } from '@/auth/states/currentWorkspaceMemberState';
import { WidgetRelationsHeader } from '@/page-layout/widgets/components/WidgetRelationsHeader';
import { useApplicationsWithPreferences } from '@/settings/app-preferences/hooks/useApplicationsWithPreferences';
import { isPersonalConnectedAccount } from '@/settings/app-preferences/utils/isPersonalConnectedAccount';
import { canStartConnectionProviderAuthorization } from '@/settings/applications/utils/canStartConnectionProviderAuthorization';
import { isApplicationConnectionReconnectNeeded } from '@/settings/applications/utils/isApplicationConnectionReconnectNeeded';
import { useHasPermissionFlag } from '@/settings/roles/hooks/useHasPermissionFlag';
import {
  StyledWidgetContentContainer,
  StyledWidgetScrollContainer,
} from '@/ui/layout/components/WidgetContentContainer';
import { useAtomStateValue } from '@/ui/utilities/state/jotai/hooks/useAtomStateValue';
import { isNonEmptyString } from '@sniptt/guards';
import { styled } from '@linaria/react';
import { useApolloClient } from '@apollo/client/react';
import { useLingui } from '@lingui/react/macro';
import { ConnectedAccountProvider, SettingsPath } from 'twenty-shared/types';
import { isDefined } from 'twenty-shared/utils';
import { Callout } from 'twenty-ui/components/feedback';
import { Button } from 'twenty-ui/primitives/input';
import { themeCssVariables } from 'twenty-ui/theme';
import {
  MyConnectedAccountsDocument,
  PermissionFlagType,
} from '~/generated-metadata/graphql';
import { useNavigateSettings } from '~/hooks/useNavigateSettings';

const StyledChatThreadBody = styled.div`
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  padding: 0 ${themeCssVariables.spacing[4]} ${themeCssVariables.spacing[2]};
`;

const StyledChatThreadScrollContent = styled.div`
  display: flex;
  flex: 1 0 auto;
  flex-direction: column;
`;

const StyledLinkedInBannerSlot = styled.div`
  padding: ${themeCssVariables.spacing[2]} ${themeCssVariables.spacing[4]} 0;
`;

type LinkedInDisconnectedBannerProps = {
  messageChannelId: string;
  isAuthFailed: boolean;
};

const LinkedInDisconnectedBanner = ({
  messageChannelId,
  isAuthFailed,
}: LinkedInDisconnectedBannerProps) => {
  const { t } = useLingui();
  const navigateSettings = useNavigateSettings();

  return (
    <StyledLinkedInBannerSlot>
      <Callout
        status="warning"
        fullWidth
        title={
          isAuthFailed
            ? t`LinkedIn session expired or paused`
            : t`LinkedIn sync is paused`
        }
        description={t`Reconnect or enable sync in LinkedIn channel settings to send messages.`}
        action={
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              navigateSettings(SettingsPath.LinkedInChannelDetail, {
                messageChannelId,
              })
            }
          >
            {t`Open settings`}
          </Button>
        }
      />
    </StyledLinkedInBannerSlot>
  );
};

type ChatThreadWidgetContentProps = {
  messageThreadId: string;
  messages: EmailThreadMessageWithSender[];
  loading: boolean;
  onFetchMoreMessages: () => void;
  messageChannelId: string | null;
  onMessageSent: () => Promise<unknown>;
};

export const ChatThreadWidgetContent = ({
  messageThreadId,
  messages,
  loading,
  onFetchMoreMessages,
  messageChannelId,
  onMessageSent,
}: ChatThreadWidgetContentProps) => {
  const { t } = useLingui();
  const { messageChannel, connectedAccount } =
    useReplyConnectedAccount(messageChannelId);
  const { sendPendingChatMessage } = useSendPendingChatMessage();
  const { applicationsWithPreferences } = useApplicationsWithPreferences();
  const apolloClient = useApolloClient();
  const currentWorkspaceMember = useAtomStateValue(currentWorkspaceMemberState);
  const hasSendPermission = useHasPermissionFlag(
    PermissionFlagType.SEND_EMAIL_TOOL,
  );
  const counterparts = useChatThreadCounterparts(messages);
  const soleCounterpart = counterparts?.length === 1 ? counterparts[0] : null;
  const { scrollContainerRef, scrollContentRef } = useStickToBottomScroll();

  useKeepScrollPositionOnPrepend({
    scrollContainerRef,
    scrollContentRef,
    firstItemId: messages[0]?.id,
  });

  const connectionProvider = applicationsWithPreferences
    .flatMap(({ connectionProviders }) => connectionProviders)
    .find(({ id }) => id === connectedAccount?.connectionProviderId);

  const isLinkedInChannel =
    connectedAccount?.provider === ConnectedAccountProvider.LINKEDIN;

  const isLinkedInDisconnected =
    isLinkedInChannel &&
    (isDefined(connectedAccount.authFailedAt) ||
      !isDefined(messageChannel) ||
      !messageChannel.isSyncEnabled);

  const isDisconnected = isLinkedInChannel
    ? isLinkedInDisconnected
    : isDefined(connectedAccount) &&
      isApplicationConnectionReconnectNeeded(connectedAccount);

  const userWorkspaceId = currentWorkspaceMember?.userWorkspaceId;

  const canReconnect =
    isDefined(connectedAccount) &&
    isDefined(connectionProvider) &&
    isNonEmptyString(userWorkspaceId) &&
    isPersonalConnectedAccount({
      account: connectedAccount,
      userWorkspaceId,
    }) &&
    canStartConnectionProviderAuthorization(connectionProvider);

  const canChannelSend =
    isDefined(messageChannel) &&
    (isLinkedInChannel
      ? true
      : isNonEmptyString(messageChannel.messagingProviderUniversalIdentifier) &&
        messageChannel.isSyncEnabled);

  const composerChannelName = isLinkedInChannel
    ? (messageChannel?.displayName ?? t`LinkedIn`)
    : connectionProvider?.displayName;

  return (
    <StyledWidgetContentContainer>
      {isLinkedInDisconnected && isDefined(messageChannel) && (
        <LinkedInDisconnectedBanner
          messageChannelId={messageChannel.id}
          isAuthFailed={isDefined(connectedAccount?.authFailedAt)}
        />
      )}
      {!isLinkedInChannel &&
        isDisconnected &&
        isDefined(connectedAccount) &&
        isDefined(connectionProvider) &&
        isDefined(connectedAccount.applicationId) && (
          <ChatThreadDisconnectedBanner
            applicationId={connectedAccount.applicationId}
            connectionProviderName={connectionProvider.name}
            connectionProviderType={connectionProvider.type}
            channelName={connectionProvider.displayName}
            connectedAccountId={connectedAccount.id}
            canReconnect={canReconnect}
          />
        )}
      <WidgetRelationsHeader />
      <StyledChatThreadBody>
        <StyledWidgetScrollContainer ref={scrollContainerRef}>
          <StyledChatThreadScrollContent ref={scrollContentRef}>
            <CustomResolverFetchMoreLoader
              loading={loading}
              onLastRowVisible={onFetchMoreMessages}
            />
            <ChatThreadMessages messages={messages} />
          </StyledChatThreadScrollContent>
        </StyledWidgetScrollContainer>
        {hasSendPermission &&
          canChannelSend &&
          isNonEmptyString(composerChannelName) && (
            <ChatThreadComposer
              key={messageThreadId}
              channelName={composerChannelName}
              allowAttachments={!isLinkedInChannel}
              recipientName={
                isDefined(soleCounterpart)
                  ? getDisplayNameFromParticipant({
                      participant: soleCounterpart,
                    })
                  : null
              }
              isDisconnected={isDisconnected}
              draftKey={
                isDefined(currentWorkspaceMember)
                  ? `${currentWorkspaceMember.id}:${messageThreadId}`
                  : undefined
              }
              onSendMessage={(pendingMessage) =>
                sendPendingChatMessage({
                  messageChannelId: messageChannel.id,
                  messageThreadId,
                  pendingMessage,
                }).catch((error) => {
                  apolloClient
                    .refetchQueries({ include: [MyConnectedAccountsDocument] })
                    .catch(() => undefined);

                  throw error;
                })
              }
              onMessageSent={onMessageSent}
            />
          )}
      </StyledChatThreadBody>
    </StyledWidgetContentContainer>
  );
};
