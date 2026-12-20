import { CampaignVariablePicker } from '@/activities/emails/components/CampaignVariablePicker';
import { useUnsubscribeTopics } from '@/activities/emails/hooks/useUnsubscribeTopics';
import { CampaignEmailStepTestSend } from '@/activities/emails/sequence/components/CampaignEmailStepTestSend';
import { useCampaignIdForCurrentWorkflow } from '@/activities/emails/sequence/hooks/useCampaignIdForCurrentWorkflow';
import { type ConnectedAccount } from '@/accounts/types/ConnectedAccount';
import { buildConnectedAccountSenderOptions } from '@/accounts/utils/buildConnectedAccountSenderOptions';
import { filterConnectedAccountsAbleToSendEmail } from '@/accounts/utils/filterConnectedAccountsAbleToSendEmail';
import { getMissingDraftEmailScopes } from '@/accounts/utils/hasMissingDraftEmailScopes';
import { EmailBodyEditor } from '@/activities/emails/editor/components/EmailBodyEditor';
import { useApolloCoreClient } from '@/object-metadata/hooks/useApolloCoreClient';
import { FormMultiTextFieldInput } from '@/object-record/record-field/ui/form-types/components/FormMultiTextFieldInput';
import { FormSelectFieldInput } from '@/object-record/record-field/ui/form-types/components/FormSelectFieldInput';
import { FormTextFieldInput } from '@/object-record/record-field/ui/form-types/components/FormTextFieldInput';
import { useMyConnectedAccounts } from '@/settings/accounts/hooks/useMyConnectedAccounts';
import { useMyMessageChannels } from '@/settings/accounts/hooks/useMyMessageChannels';
import { useCommunicationRotationGroups } from '@/settings/workspace/rotation-groups/hooks/useCommunicationRotationGroups';
import { CampaignStepDelaySection } from '@/side-panel/pages/campaign-sequence/components/CampaignStepDelaySection';
import { Select } from '@/ui/input/components/Select';
import { useTriggerApisOAuth } from '@/settings/accounts/hooks/useTriggerApiOAuth';
import { useTriggerProviderReconnect } from '@/settings/accounts/hooks/useTriggerProviderReconnect';
import { isConnectedAccountEligibleForProviderReconnect } from '@/settings/accounts/utils/isConnectedAccountEligibleForProviderReconnect';
import { useHasPermissionFlag } from '@/settings/roles/hooks/useHasPermissionFlag';
import { useSidePanelMenu } from '@/side-panel/hooks/useSidePanelMenu';
import { DropdownRoot } from '@/ui/layout/dropdown/components/DropdownRoot';
import { DropdownContent } from '@/ui/layout/dropdown/components/DropdownContent';
import { GenericDropdownContentWidth } from '@/ui/layout/dropdown/constants/GenericDropdownContentWidth';
import { useAtomComponentStateValue } from '@/ui/utilities/state/jotai/hooks/useAtomComponentStateValue';
import { WORKFLOW_STEP_CONNECTED_ACCOUNT_HANDLE } from '@/workflow/graphql/queries/workflowStepConnectedAccountHandle';
import { useWorkflowWithCurrentVersion } from '@/workflow/hooks/useWorkflowWithCurrentVersion';
import { getPreviousSteps } from '@/workflow/workflow-steps/utils/getWorkflowPreviousSteps';
import { workflowVisualizerWorkflowIdComponentState } from '@/workflow/states/workflowVisualizerWorkflowIdComponentState';
import { type WorkflowEmailAction } from '@/workflow/types/WorkflowEmailAction';
import { getWorkflowStepDisplayName } from '@/workflow/utils/getWorkflowStepDisplayName';
import { WorkflowStepBody } from '@/workflow/workflow-steps/components/WorkflowStepBody';
import { WorkflowStepFooter } from '@/workflow/workflow-steps/components/WorkflowStepFooter';
import { WorkflowFilesInput } from '@/workflow/workflow-steps/workflow-actions/components/WorkflowFilesInput';
import { CAMPAIGN_WORKFLOW_EMAIL_BODY_EDITOR_PROFILE } from '@/workflow/workflow-steps/workflow-actions/constants/CampaignWorkflowEmailBodyEditorProfile';
import { WORKFLOW_EMAIL_BODY_EDITOR_PROFILE } from '@/workflow/workflow-steps/workflow-actions/constants/WorkflowEmailBodyEditorProfile';
import { useEmailForm } from '@/workflow/workflow-steps/workflow-actions/hooks/useEmailForm';
import { WorkflowVariablePicker } from '@/workflow/workflow-variables/components/WorkflowVariablePicker';
import { useQuery } from '@apollo/client/react';
import { isNonEmptyString } from '@sniptt/guards';
import { styled } from '@linaria/react';
import { doNotTranslate } from 'twenty-shared/i18n';
import { useEffect, useState } from 'react';
import {
  CommunicationChannelKind,
  ConnectedAccountProvider,
  MessageChannelType,
  SettingsPath,
} from 'twenty-shared/types';
import { getSendableEmailHandles, isDefined } from 'twenty-shared/utils';
import { isStandaloneVariableString } from 'twenty-shared/workflow';
import { Callout } from 'twenty-ui/components/feedback';
import { Dropdown } from 'twenty-ui/components/navigation';
import { IconMail, IconPlus, IconRefresh } from 'twenty-ui/icon';
import {
  Button,
  Checkbox,
  type SelectOption,
} from 'twenty-ui/primitives/input';
import { Text } from 'twenty-ui/primitives/typography';
import { themeCssVariables } from 'twenty-ui/theme';
import { PermissionFlagType } from '~/generated-metadata/graphql';
import { useNavigateSettings } from '~/hooks/useNavigateSettings';
import { useLingui } from '@lingui/react/macro';

const EMAIL_GROUP_SENDER_PREFIX = doNotTranslate('EMAIL_GROUP:');
const CONNECTED_ACCOUNT_SENDER_PREFIX = doNotTranslate('CONNECTED_ACCOUNT:');
const ROTATION_GROUP_SENDER_PREFIX = doNotTranslate('ROTATION_GROUP:');

const StyledCampaignCheckboxRow = styled.label`
  align-items: center;
  cursor: pointer;
  display: flex;
  gap: ${themeCssVariables.spacing[2]};
`;

type WorkflowEditActionEmailBaseProps = {
  action: WorkflowEmailAction;
  actionOptions:
    | {
        readonly: true;
      }
    | {
        readonly?: false;
        onActionUpdate: (action: WorkflowEmailAction) => void;
      };
};

export const WorkflowEditActionEmailBase = ({
  action,
  actionOptions,
}: WorkflowEditActionEmailBaseProps) => {
  const { t } = useLingui();
  const campaignWorkflow = useCampaignIdForCurrentWorkflow();
  // Draft Email inside a campaign stays a plain workflow action.
  const isCampaignWorkflow =
    campaignWorkflow.isCampaignWorkflow && action.type === 'SEND_EMAIL';
  const { channels: myMessageChannels } = useMyMessageChannels();
  const { rotationGroups: emailRotationGroups } =
    useCommunicationRotationGroups(CommunicationChannelKind.EMAIL);
  const { unsubscribeTopics } = useUnsubscribeTopics();
  const { triggerApisOAuth } = useTriggerApisOAuth();
  const { triggerProviderReconnect } = useTriggerProviderReconnect();
  const hasConnectedAccountsPermission = useHasPermissionFlag(
    PermissionFlagType.CONNECTED_ACCOUNTS,
  );

  const workflowVisualizerWorkflowId = useAtomComponentStateValue(
    workflowVisualizerWorkflowIdComponentState,
  );

  const workflow = useWorkflowWithCurrentVersion(workflowVisualizerWorkflowId);

  const redirectUrl = `/object/workflow/${workflowVisualizerWorkflowId}`;

  const { formData, handleFieldChange, handleFieldsChange, saveAction } =
    useEmailForm({
      action,
      onActionUpdate: actionOptions.readonly
        ? undefined
        : actionOptions.onActionUpdate,
      readonly: actionOptions.readonly ?? false,
    });

  const [visibleAdvancedFields, setVisibleAdvancedFields] = useState<{
    cc: boolean;
    bcc: boolean;
    inReplyTo: boolean;
  }>(() => {
    const inputRecipients = action.settings.input.recipients;

    return {
      cc: isNonEmptyString(inputRecipients?.cc),
      bcc: isNonEmptyString(inputRecipients?.bcc),
      inReplyTo: isNonEmptyString(action.settings.input.inReplyTo),
    };
  });

  const advancedOptionsDropdownId = `${action.id}-email-advanced-options`;

  const hasAvailableAdvancedOptions =
    !visibleAdvancedFields.cc ||
    !visibleAdvancedFields.bcc ||
    !visibleAdvancedFields.inReplyTo;

  const handleReauthorize = async () => {
    if (!isDefined(missingScopes)) {
      return;
    }

    await triggerApisOAuth(missingScopes.provider, {
      redirectLocation: redirectUrl,
      loginHint: missingScopes.loginHint,
    });
  };

  const apolloCoreClient = useApolloCoreClient();

  const navigate = useNavigateSettings();

  const { closeSidePanelMenu } = useSidePanelMenu();

  const { accounts: myAccounts, loading: myAccountsLoading } =
    useMyConnectedAccounts();

  const configuredAccountId = formData.connectedAccountId;
  const isSenderVariable = isStandaloneVariableString(configuredAccountId);
  const isConfiguredAccountMine = myAccounts.some(
    (account) => account.id === configuredAccountId,
  );

  const { data: otherAccountData, loading: otherAccountLoading } = useQuery<{
    workflowStepConnectedAccountHandle: Pick<
      ConnectedAccount,
      'id' | 'handle' | 'provider' | 'handleAliases'
    > | null;
  }>(WORKFLOW_STEP_CONNECTED_ACCOUNT_HANDLE, {
    client: apolloCoreClient,
    variables: { connectedAccountId: configuredAccountId },
    skip:
      !isDefined(configuredAccountId) ||
      configuredAccountId === '' ||
      isSenderVariable ||
      isConfiguredAccountMine,
  });

  const loading = myAccountsLoading || otherAccountLoading;

  const otherAccount =
    otherAccountData?.workflowStepConnectedAccountHandle ?? null;

  const ownAccount = myAccounts.find(
    (account) => account.id === configuredAccountId,
  );

  const isOwnAccountDisconnected =
    isDefined(ownAccount) && isDefined(ownAccount.archivedAt);

  const canReconnectOwnAccount =
    isDefined(ownAccount) &&
    isOwnAccountDisconnected &&
    hasConnectedAccountsPermission &&
    isConnectedAccountEligibleForProviderReconnect(ownAccount);

  const handleReconnect = async () => {
    if (!isDefined(ownAccount)) {
      return;
    }

    await triggerProviderReconnect(ownAccount.provider, ownAccount.id, {
      redirectLocation: redirectUrl,
      loginHint: ownAccount.handle,
    });
  };

  const missingDraftScopes =
    action.type === 'DRAFT_EMAIL' && isDefined(ownAccount)
      ? getMissingDraftEmailScopes(ownAccount)
      : [];

  const missingScopes =
    isDefined(ownAccount) &&
    !isOwnAccountDisconnected &&
    ownAccount.provider !== ConnectedAccountProvider.IMAP_SMTP_CALDAV &&
    missingDraftScopes.length > 0
      ? {
          provider: ownAccount.provider,
          loginHint: ownAccount.handle,
        }
      : null;

  const sendableAccounts = [
    ...filterConnectedAccountsAbleToSendEmail(myAccounts),
    ...(isDefined(otherAccount) ? [otherAccount] : []),
  ];

  const rotationGroupSenderOptions: SelectOption<string>[] =
    emailRotationGroups.map((group) => ({
      label: `${group.name} (${t`Rotation`} · ${group.activeMemberCount}/${group.totalMemberCount})`,
      value: `${ROTATION_GROUP_SENDER_PREFIX}${group.id}`,
      Icon: IconRefresh,
    }));

  const senderOptions = [
    ...(action.type === 'SEND_EMAIL' ? rotationGroupSenderOptions : []),
    ...buildConnectedAccountSenderOptions(sendableAccounts),
  ];

  const configuredAccount = ownAccount ?? otherAccount;

  const configuredSenderHandle = isNonEmptyString(formData.fromHandle)
    ? formData.fromHandle
    : configuredAccount?.handle;

  const selectedSenderValue = isNonEmptyString(formData.rotationGroupId)
    ? `${ROTATION_GROUP_SENDER_PREFIX}${formData.rotationGroupId}`
    : isSenderVariable
      ? configuredAccountId
      : configuredSenderHandle;

  const handleSenderChange = (senderValue: string | null) => {
    if (!isNonEmptyString(senderValue)) {
      handleFieldsChange({
        connectedAccountId: '',
        rotationGroupId: null,
        fromHandle: '',
      });

      return;
    }

    if (senderValue.startsWith(ROTATION_GROUP_SENDER_PREFIX)) {
      const rotationGroupId = senderValue.slice(
        ROTATION_GROUP_SENDER_PREFIX.length,
      );

      handleFieldsChange({
        connectedAccountId: '',
        rotationGroupId,
        fromHandle: '',
      });

      return;
    }

    if (isStandaloneVariableString(senderValue)) {
      handleFieldsChange({
        connectedAccountId: senderValue,
        rotationGroupId: null,
        fromHandle: '',
      });

      return;
    }

    const senderAccount = sendableAccounts.find((account) =>
      getSendableEmailHandles(account).includes(senderValue),
    );

    if (!isDefined(senderAccount)) {
      return;
    }

    handleFieldsChange({
      connectedAccountId: senderAccount.id,
      rotationGroupId: null,
      fromHandle: senderValue,
    });
  };

  const variablePicker = isCampaignWorkflow
    ? CampaignVariablePicker
    : WorkflowVariablePicker;

  const currentCampaignSenderValue =
    formData.senderType === 'ROTATION_GROUP' &&
    isNonEmptyString(formData.rotationGroupId)
      ? `${ROTATION_GROUP_SENDER_PREFIX}${formData.rotationGroupId}`
      : formData.senderType === 'CONNECTED_ACCOUNT' &&
          isNonEmptyString(formData.connectedAccountId)
        ? `${CONNECTED_ACCOUNT_SENDER_PREFIX}${formData.connectedAccountId}`
        : isNonEmptyString(formData.fromAddress)
          ? `${EMAIL_GROUP_SENDER_PREFIX}${formData.fromAddress}`
          : isNonEmptyString(formData.connectedAccountId)
            ? `${CONNECTED_ACCOUNT_SENDER_PREFIX}${formData.connectedAccountId}`
            : '';

  const baseCampaignSenderOptions: SelectOption<string>[] = isCampaignWorkflow
    ? [
        ...rotationGroupSenderOptions,
        ...myMessageChannels
          .filter(
            (channel) =>
              channel.type === MessageChannelType.EMAIL_GROUP &&
              isDefined(channel.connectedAccount?.handle),
          )
          .map((channel) => ({
            label: `${channel.connectedAccount!.handle} (${t`Domain`})`,
            value: `${EMAIL_GROUP_SENDER_PREFIX}${channel.connectedAccount!.handle}`,
            Icon: IconMail,
          })),
        ...sendableAccounts.map((account) => ({
          label: `${account.handle} (${t`Mailbox`})`,
          value: `${CONNECTED_ACCOUNT_SENDER_PREFIX}${account.id}`,
          Icon: IconMail,
        })),
      ]
    : [];

  const campaignSenderOptions: SelectOption<string>[] =
    isCampaignWorkflow &&
    isNonEmptyString(currentCampaignSenderValue) &&
    !baseCampaignSenderOptions.some(
      (option) => option.value === currentCampaignSenderValue,
    )
      ? [
          ...baseCampaignSenderOptions,
          {
            label: currentCampaignSenderValue.startsWith(
              EMAIL_GROUP_SENDER_PREFIX,
            )
              ? `${currentCampaignSenderValue.slice(EMAIL_GROUP_SENDER_PREFIX.length)} (${t`Domain`})`
              : `${formData.fromHandle || currentCampaignSenderValue.slice(CONNECTED_ACCOUNT_SENDER_PREFIX.length)} (${t`Mailbox`})`,
            value: currentCampaignSenderValue,
            Icon: IconMail,
          },
        ]
      : baseCampaignSenderOptions;

  const previousEmailStepOptions: SelectOption<string>[] = isCampaignWorkflow
    ? [
        { label: t`Start new thread`, value: '' },
        ...getPreviousSteps({
          steps: workflow?.currentVersion?.steps ?? [],
          currentStep: action,
        })
          .filter((step) => step.type === 'SEND_EMAIL')
          .map((step) => ({
            label: step.name || t`Send Email`,
            value: step.id,
          })),
      ]
    : [];

  const unsubscribeTopicOptions: SelectOption<string>[] = isCampaignWorkflow
    ? [
        { label: t`None`, value: '' },
        ...unsubscribeTopics.map((topic) => ({
          label: topic.name ?? t`Untitled topic`,
          value: topic.id,
        })),
      ]
    : [];

  useEffect(() => {
    return () => {
      saveAction.flush();
    };
  }, [saveAction]);

  return (
    !loading && (
      <>
        <WorkflowStepBody>
          {isCampaignWorkflow && (
            <CampaignStepDelaySection
              delayBefore={action.settings.delayBefore ?? { mode: 'IMMEDIATE' }}
              readonly={actionOptions.readonly ?? false}
              onChange={(delayBefore) => {
                if (actionOptions.readonly) {
                  return;
                }

                actionOptions.onActionUpdate({
                  ...action,
                  settings: {
                    ...action.settings,
                    delayBefore,
                  },
                });
              }}
            />
          )}

          {isCampaignWorkflow ? (
            <Select
              dropdownId={`campaign-email-sender-${action.id}`}
              label={t`From`}
              fullWidth
              disabled={actionOptions.readonly}
              value={currentCampaignSenderValue}
              options={campaignSenderOptions}
              emptyOption={{ label: t`Select sender`, value: '' }}
              callToActionButton={{
                onClick: () => {
                  closeSidePanelMenu();
                  navigate(SettingsPath.NewCommunicationRotationGroup, {
                    channelKind: CommunicationChannelKind.EMAIL,
                  });
                },
                Icon: IconRefresh,
                text: t`New rotation group`,
              }}
              onChange={(encoded) => {
                if (!encoded) {
                  handleFieldsChange({
                    senderType: 'EMAIL_GROUP',
                    fromAddress: null,
                    connectedAccountId: '',
                    rotationGroupId: null,
                    fromHandle: '',
                  });

                  return;
                }

                if (encoded.startsWith(ROTATION_GROUP_SENDER_PREFIX)) {
                  const rotationGroupId = encoded.slice(
                    ROTATION_GROUP_SENDER_PREFIX.length,
                  );

                  handleFieldsChange({
                    senderType: 'ROTATION_GROUP',
                    rotationGroupId,
                    connectedAccountId: '',
                    fromHandle: '',
                    fromAddress: null,
                  });

                  return;
                }

                if (encoded.startsWith(CONNECTED_ACCOUNT_SENDER_PREFIX)) {
                  const accountId = encoded.slice(
                    CONNECTED_ACCOUNT_SENDER_PREFIX.length,
                  );
                  const account = sendableAccounts.find(
                    (item) => item.id === accountId,
                  );

                  handleFieldsChange({
                    senderType: 'CONNECTED_ACCOUNT',
                    connectedAccountId: accountId,
                    rotationGroupId: null,
                    fromHandle: account?.handle ?? '',
                    fromAddress: null,
                  });

                  return;
                }

                const address = encoded.startsWith(EMAIL_GROUP_SENDER_PREFIX)
                  ? encoded.slice(EMAIL_GROUP_SENDER_PREFIX.length)
                  : encoded;

                handleFieldsChange({
                  senderType: 'EMAIL_GROUP',
                  fromAddress: address,
                  fromHandle: address,
                  connectedAccountId: '',
                  rotationGroupId: null,
                });
              }}
            />
          ) : (
            <FormSelectFieldInput
              key={`sender-${selectedSenderValue ?? 'none'}`}
              label={t`From`}
              hint={t`Pick an address to send from or set a workspace member as variable`}
              defaultValue={selectedSenderValue}
              options={senderOptions}
              onChange={handleSenderChange}
              VariablePicker={WorkflowVariablePicker}
              readonly={actionOptions.readonly}
              callToActionButton={
                hasConnectedAccountsPermission
                  ? {
                      onClick: () => {
                        closeSidePanelMenu();
                        navigate(SettingsPath.AppPreferencesNewAccount);
                      },
                      Icon: IconPlus,
                      text: t`Add account`,
                    }
                  : undefined
              }
            />
          )}
          {isDefined(missingScopes) && (
            <>
              <Callout
                status={'error'}
                title={t`Missing email draft permission.`}
                description={
                  hasConnectedAccountsPermission
                    ? t`This account is connected, but we don't have permission to draft emails on your behalf yet. You'll be redirected to approve this access.`
                    : t`Ask a workspace admin for the User Apps permission to reconnect this account.`
                }
                action={
                  hasConnectedAccountsPermission ? (
                    <Callout.Action
                      type="button"
                      onClick={handleReauthorize}
                    >{t`Reauthorize`}</Callout.Action>
                  ) : undefined
                }
              />
            </>
          )}
          {isOwnAccountDisconnected && (
            <Callout
              status={'error'}
              title={t`This account is disconnected.`}
              description={
                hasConnectedAccountsPermission
                  ? t`Emails can't be sent from this address until the account is reconnected. Pick another address or reconnect it.`
                  : t`Pick another address, or ask a workspace admin for the User Apps permission to reconnect this account.`
              }
              action={
                canReconnectOwnAccount ? (
                  <Callout.Action
                    type="button"
                    onClick={handleReconnect}
                  >{t`Reconnect`}</Callout.Action>
                ) : undefined
              }
            />
          )}
          {!isCampaignWorkflow && (
            <>
              <FormMultiTextFieldInput
                label={t`To`}
                placeholder={t`Enter emails, comma-separated`}
                readonly={actionOptions.readonly}
                defaultValue={formData.recipients.to}
                onChange={(value) => {
                  handleFieldChange('recipients', {
                    ...formData.recipients,
                    to: value,
                  });
                }}
                VariablePicker={WorkflowVariablePicker}
              />
              {visibleAdvancedFields.cc && (
                <FormMultiTextFieldInput
                  label={t`CC`}
                  placeholder={t`Enter CC emails, comma-separated`}
                  readonly={actionOptions.readonly}
                  defaultValue={formData.recipients.cc}
                  onChange={(value) => {
                    handleFieldChange('recipients', {
                      ...formData.recipients,
                      cc: value,
                    });
                  }}
                  VariablePicker={WorkflowVariablePicker}
                />
              )}
              {visibleAdvancedFields.bcc && (
                <FormMultiTextFieldInput
                  label={t`BCC`}
                  placeholder={t`Enter BCC emails, comma-separated`}
                  readonly={actionOptions.readonly}
                  defaultValue={formData.recipients.bcc}
                  onChange={(value) => {
                    handleFieldChange('recipients', {
                      ...formData.recipients,
                      bcc: value,
                    });
                  }}
                  VariablePicker={WorkflowVariablePicker}
                />
              )}
              {visibleAdvancedFields.inReplyTo && (
                <FormTextFieldInput
                  label={t`In-Reply-To`}
                  placeholder={t`Enter Message-ID to reply to`}
                  readonly={actionOptions.readonly}
                  defaultValue={formData.inReplyTo}
                  onChange={(value) => {
                    handleFieldChange('inReplyTo', value);
                  }}
                  VariablePicker={WorkflowVariablePicker}
                />
              )}
              {!actionOptions.readonly && hasAvailableAdvancedOptions && (
                <DropdownRoot
                  dropdownId={advancedOptionsDropdownId}
                  type="menu"
                >
                  <Dropdown.Trigger
                    render={<Button size="sm" variant="outline" />}
                  >
                    {t`Advanced options`}
                  </Dropdown.Trigger>
                  <DropdownContent
                    width={GenericDropdownContentWidth.Medium}
                    align="start"
                  >
                    <Dropdown.Section>
                      {!visibleAdvancedFields.cc && (
                        <Dropdown.ActionItem
                          onClick={() => {
                            setVisibleAdvancedFields((previousFields) => ({
                              ...previousFields,
                              cc: true,
                            }));
                          }}
                        >{t`Add CC`}</Dropdown.ActionItem>
                      )}
                      {!visibleAdvancedFields.bcc && (
                        <Dropdown.ActionItem
                          onClick={() => {
                            setVisibleAdvancedFields((previousFields) => ({
                              ...previousFields,
                              bcc: true,
                            }));
                          }}
                        >{t`Add BCC`}</Dropdown.ActionItem>
                      )}
                      {!visibleAdvancedFields.inReplyTo && (
                        <Dropdown.ActionItem
                          onClick={() => {
                            setVisibleAdvancedFields((previousFields) => ({
                              ...previousFields,
                              inReplyTo: true,
                            }));
                          }}
                        >{t`Add In-Reply-To`}</Dropdown.ActionItem>
                      )}
                    </Dropdown.Section>
                  </DropdownContent>
                </DropdownRoot>
              )}
            </>
          )}
          {isCampaignWorkflow && previousEmailStepOptions.length > 1 && (
            <Select
              dropdownId={`campaign-email-reply-to-${action.id}`}
              label={t`Thread reply`}
              fullWidth
              disabled={actionOptions.readonly}
              value={formData.replyToPreviousStepId ?? ''}
              options={previousEmailStepOptions}
              onChange={(value) =>
                handleFieldChange('replyToPreviousStepId', value || null)
              }
            />
          )}
          <FormTextFieldInput
            label={t`Subject`}
            placeholder={t`Enter email subject`}
            readonly={actionOptions.readonly}
            defaultValue={formData.subject}
            onChange={(subject) => {
              handleFieldChange('subject', subject);
            }}
            VariablePicker={variablePicker}
            enableTemplateVariableFallback={isCampaignWorkflow}
          />
          <EmailBodyEditor
            label={t`Body`}
            readonly={actionOptions.readonly}
            defaultValue={formData.body}
            onChange={(body: string) => {
              handleFieldChange('body', body);
            }}
            VariablePicker={variablePicker}
            enableFullScreen={true}
            fullScreenBreadcrumbs={[
              {
                children: workflow?.name?.trim() || t`Untitled Workflow`,
                href: '#',
              },
              {
                children: isDefined(action.name)
                  ? getWorkflowStepDisplayName({
                      name: action.name,
                      type: action.type,
                    })
                  : t`Email`,
                href: '#',
              },
              {
                children: t`Email Editor`,
              },
            ]}
            profile={
              isCampaignWorkflow
                ? CAMPAIGN_WORKFLOW_EMAIL_BODY_EDITOR_PROFILE
                : WORKFLOW_EMAIL_BODY_EDITOR_PROFILE
            }
          />
          {isCampaignWorkflow && unsubscribeTopicOptions.length > 1 && (
            <Select
              dropdownId={`campaign-email-unsubscribe-topic-${action.id}`}
              label={t`Unsubscribe topic`}
              fullWidth
              disabled={actionOptions.readonly}
              value={formData.unsubscribeTopicId ?? ''}
              options={unsubscribeTopicOptions}
              onChange={(value) =>
                handleFieldChange('unsubscribeTopicId', value || null)
              }
            />
          )}
          {isCampaignWorkflow && (
            <>
              <StyledCampaignCheckboxRow>
                <Checkbox
                  checked={formData.trackOpens ?? true}
                  disabled={actionOptions.readonly}
                  onCheckedChange={(checked: boolean) =>
                    handleFieldChange('trackOpens', checked)
                  }
                />
                <Text size="sm" color="secondary">
                  {t`Track email opens`}
                </Text>
              </StyledCampaignCheckboxRow>
              <StyledCampaignCheckboxRow>
                <Checkbox
                  checked={formData.trackClicks ?? true}
                  disabled={actionOptions.readonly}
                  onCheckedChange={(checked: boolean) =>
                    handleFieldChange('trackClicks', checked)
                  }
                />
                <Text size="sm" color="secondary">
                  {t`Track link clicks`}
                </Text>
              </StyledCampaignCheckboxRow>
            </>
          )}
          {!isCampaignWorkflow && (
            <WorkflowFilesInput
              label={t`Attachments`}
              files={formData.files}
              readonly={actionOptions.readonly}
              onChange={(files) => {
                handleFieldChange('files', files);
              }}
              VariablePicker={WorkflowVariablePicker}
            />
          )}
          {isCampaignWorkflow && isDefined(campaignWorkflow.campaignId) && (
            <CampaignEmailStepTestSend
              campaignId={campaignWorkflow.campaignId}
              stepId={action.id}
              subject={formData.subject}
              body={formData.body}
            />
          )}
        </WorkflowStepBody>
        {!actionOptions.readonly && <WorkflowStepFooter stepId={action.id} />}
      </>
    )
  );
};
