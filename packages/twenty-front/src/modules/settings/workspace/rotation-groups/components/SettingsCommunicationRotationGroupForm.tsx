import { styled } from '@linaria/react';
import { useLingui } from '@lingui/react/macro';
import { useMemo, useState } from 'react';
import {
  CommunicationChannelKind,
  CommunicationRotationStickyScope,
  CommunicationRotationStrategy,
  ConnectedAccountProvider,
  MessageChannelType,
} from 'twenty-shared/types';
import { isDefined } from 'twenty-shared/utils';
import { Section } from 'twenty-ui/components/layout';
import {
  IconChevronDown,
  IconChevronUp,
  IconPlus,
  IconTrash,
} from 'twenty-ui/icon';
import { Status } from 'twenty-ui/primitives/data-display';
import { Button, Switch, type SelectOption } from 'twenty-ui/primitives/input';
import { Card } from 'twenty-ui/primitives/surfaces';
import { Text } from 'twenty-ui/primitives/typography';
import { themeCssVariables } from 'twenty-ui/theme';

import { type MessageChannel } from '@/accounts/types/MessageChannel';
import { useMyMessageChannels } from '@/settings/accounts/hooks/useMyMessageChannels';
import { type CommunicationRotationGroupMember } from '@/settings/workspace/rotation-groups/types/CommunicationRotationGroup';
import { Select } from '@/ui/input/components/Select';
import { SettingsTextInput } from '@/ui/input/components/SettingsTextInput';
import { GenericDropdownContentWidth } from '@/ui/layout/dropdown/constants/GenericDropdownContentWidth';

export type RotationGroupMemberDraft = {
  messageChannelId: string;
  dailySendCapOverride: number | null;
  warmupEnabled: boolean;
  warmupStartCap: number | null;
  warmupIncrement: number | null;
  warmupIntervalDays: number | null;
  isEnabled: boolean;
};

export type RotationGroupFormState = {
  name: string;
  description: string;
  strategy: CommunicationRotationStrategy;
  stickyPerRecipient: boolean;
  stickyScope: CommunicationRotationStickyScope;
  espMatchingEnabled: boolean;
  bounceRateQuarantineThreshold: number | null;
  quarantineMinSampleSize: number;
  failoverEnabled: boolean;
  autoAddNewChannels: boolean;
  isActive: boolean;
  members: RotationGroupMemberDraft[];
};

const StyledFieldGroup = styled.div`
  display: flex;
  flex-direction: column;
  gap: ${themeCssVariables.spacing[3]};
`;

const StyledSwitchRow = styled.div`
  align-items: center;
  border-bottom: 1px solid ${themeCssVariables.border.color.light};
  display: flex;
  gap: ${themeCssVariables.spacing[3]};
  justify-content: space-between;
  padding: ${themeCssVariables.spacing[3]} ${themeCssVariables.spacing[4]};

  &:last-child {
    border-bottom: none;
  }
`;

const StyledSwitchText = styled.div`
  display: flex;
  flex-direction: column;
  gap: ${themeCssVariables.spacing[1]};
`;

const StyledMemberContainer = styled.div`
  border-bottom: 1px solid ${themeCssVariables.border.color.light};
  display: flex;
  flex-direction: column;
  gap: ${themeCssVariables.spacing[2]};
  padding: ${themeCssVariables.spacing[2]} ${themeCssVariables.spacing[3]};

  &:last-child {
    border-bottom: none;
  }
`;

const StyledMemberRow = styled.div`
  align-items: center;
  display: flex;
  gap: ${themeCssVariables.spacing[2]};
  justify-content: space-between;
`;

const StyledMemberInfo = styled.div`
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: ${themeCssVariables.spacing[0.5]};
  min-width: 0;
`;

const StyledMemberTitleRow = styled.div`
  align-items: center;
  display: flex;
  flex-wrap: wrap;
  gap: ${themeCssVariables.spacing[2]};
`;

const StyledMemberActions = styled.div`
  align-items: center;
  display: flex;
  gap: ${themeCssVariables.spacing[1.5]};
`;

const StyledWarmupRow = styled.div`
  align-items: center;
  background-color: ${themeCssVariables.background.secondary};
  border-radius: ${themeCssVariables.border.radius.sm};
  display: flex;
  flex-wrap: wrap;
  gap: ${themeCssVariables.spacing[2]};
  padding: ${themeCssVariables.spacing[2]};
`;

const StyledSmallInputWrapper = styled.div`
  width: 88px;
`;

const StyledAddMemberRow = styled.div`
  align-items: flex-end;
  display: flex;
  gap: ${themeCssVariables.spacing[2]};
  margin-top: ${themeCssVariables.spacing[3]};
`;

const StyledEmptyState = styled.div`
  padding: ${themeCssVariables.spacing[4]};
`;

const isCompatibleChannel = (
  channel: MessageChannel,
  channelKind: CommunicationChannelKind,
): boolean => {
  if (channelKind === CommunicationChannelKind.EMAIL) {
    return (
      channel.type === MessageChannelType.EMAIL_GROUP ||
      channel.type === MessageChannelType.EMAIL
    );
  }

  if (channelKind === CommunicationChannelKind.LINKEDIN) {
    return (
      channel.type === MessageChannelType.APP &&
      channel.connectedAccount?.provider === ConnectedAccountProvider.LINKEDIN
    );
  }

  return false;
};

const parsePositiveIntOrNull = (raw: string): number | null => {
  const trimmed = raw.trim();
  const parsed = Number.parseInt(trimmed, 10);

  return trimmed.length > 0 && Number.isInteger(parsed) && parsed > 0
    ? parsed
    : null;
};

const DEFAULT_WARMUP_START_CAP = 10;
const DEFAULT_WARMUP_INCREMENT = 5;
const DEFAULT_WARMUP_INTERVAL_DAYS = 2;
const DEFAULT_BOUNCE_THRESHOLD = 5;
const DEFAULT_QUARANTINE_MIN_SAMPLE_SIZE = 20;

type SettingsCommunicationRotationGroupFormProps = {
  channelKind: CommunicationChannelKind;
  value: RotationGroupFormState;
  onChange: (next: RotationGroupFormState) => void;
  existingMembersByChannelId?: Record<string, CommunicationRotationGroupMember>;
  onClearQuarantine?: (memberId: string) => void;
  disabled?: boolean;
};

export const SettingsCommunicationRotationGroupForm = ({
  channelKind,
  value,
  onChange,
  existingMembersByChannelId,
  onClearQuarantine,
  disabled = false,
}: SettingsCommunicationRotationGroupFormProps) => {
  const { t } = useLingui();
  const { channels } = useMyMessageChannels();
  const [showAdvanced, setShowAdvanced] = useState(false);
  const isEmail = channelKind === CommunicationChannelKind.EMAIL;
  const isRoundRobin =
    value.strategy === CommunicationRotationStrategy.ROUND_ROBIN;

  const compatibleChannels = useMemo(
    () =>
      channels.filter((channel) => isCompatibleChannel(channel, channelKind)),
    [channels, channelKind],
  );

  const channelById = useMemo(
    () => new Map(compatibleChannels.map((channel) => [channel.id, channel])),
    [compatibleChannels],
  );

  const selectedIds = useMemo(
    () => new Set(value.members.map((member) => member.messageChannelId)),
    [value.members],
  );

  const remainingChannels = useMemo(
    () => compatibleChannels.filter((channel) => !selectedIds.has(channel.id)),
    [compatibleChannels, selectedIds],
  );

  const availableOptions: SelectOption<string>[] = useMemo(() => {
    const remaining = remainingChannels.map((channel) => {
      const handle = channel.connectedAccount?.handle ?? channel.handle;
      const typeSuffix = isEmail
        ? channel.type === MessageChannelType.EMAIL_GROUP
          ? t`Shared SMTP`
          : t`Personal`
        : t`LinkedIn`;
      const label = `${channel.displayName ? `${channel.displayName} (${handle})` : handle} · ${typeSuffix}`;

      return {
        label,
        value: channel.id,
      };
    });

    return [
      {
        label:
          remaining.length > 0
            ? t`Add an account to this group...`
            : t`All compatible accounts added`,
        value: '',
      },
      ...remaining,
    ];
  }, [remainingChannels, isEmail, t]);

  const strategyOptions: SelectOption<CommunicationRotationStrategy>[] = [
    {
      label: t`Round robin`,
      value: CommunicationRotationStrategy.ROUND_ROBIN,
    },
    {
      label: t`Least used today`,
      value: CommunicationRotationStrategy.LEAST_USED_TODAY,
    },
  ];

  const stickyScopeOptions: SelectOption<CommunicationRotationStickyScope>[] = [
    {
      label: t`Per recipient`,
      value: CommunicationRotationStickyScope.RECIPIENT,
    },
    {
      label: t`Per company domain`,
      value: CommunicationRotationStickyScope.COMPANY_DOMAIN,
    },
  ];

  const buildMemberDraft = (
    messageChannelId: string,
  ): RotationGroupMemberDraft => ({
    messageChannelId,
    dailySendCapOverride: null,
    warmupEnabled: false,
    warmupStartCap: DEFAULT_WARMUP_START_CAP,
    warmupIncrement: DEFAULT_WARMUP_INCREMENT,
    warmupIntervalDays: DEFAULT_WARMUP_INTERVAL_DAYS,
    isEnabled: true,
  });

  const handleAddMember = (messageChannelId: string) => {
    if (!messageChannelId || selectedIds.has(messageChannelId)) {
      return;
    }

    onChange({
      ...value,
      members: [...value.members, buildMemberDraft(messageChannelId)],
    });
  };

  const handleAddAllRemaining = () => {
    if (remainingChannels.length === 0) {
      return;
    }

    onChange({
      ...value,
      members: [
        ...value.members,
        ...remainingChannels.map((channel) => buildMemberDraft(channel.id)),
      ],
    });
  };

  const handleRemoveMember = (messageChannelId: string) => {
    onChange({
      ...value,
      members: value.members.filter(
        (member) => member.messageChannelId !== messageChannelId,
      ),
    });
  };

  const handleMoveMember = (index: number, direction: -1 | 1) => {
    const targetIndex = index + direction;

    if (targetIndex < 0 || targetIndex >= value.members.length) {
      return;
    }

    const reordered = [...value.members];
    const [moved] = reordered.splice(index, 1);

    reordered.splice(targetIndex, 0, moved);
    onChange({ ...value, members: reordered });
  };

  const handleUpdateMember = (
    messageChannelId: string,
    patch: Partial<RotationGroupMemberDraft>,
  ) => {
    onChange({
      ...value,
      members: value.members.map((member) =>
        member.messageChannelId === messageChannelId
          ? { ...member, ...patch }
          : member,
      ),
    });
  };

  return (
    <>
      <Section.Root>
        <Section.Header
          title={t`General`}
          description={t`Name and rotation strategy for this account pool`}
        />
        <StyledFieldGroup>
          <SettingsTextInput
            instanceId="rotation-group-name"
            label={t`Group name`}
            placeholder={
              isEmail
                ? t`e.g. Outbound Sales Inboxes`
                : t`e.g. SDR LinkedIn Accounts`
            }
            value={value.name}
            onChange={(name) => onChange({ ...value, name })}
            disabled={disabled}
            fullWidth
          />
          <Select
            dropdownId="rotation-group-strategy"
            label={t`Rotation strategy`}
            value={value.strategy}
            options={strategyOptions}
            onChange={(strategy) => onChange({ ...value, strategy })}
            disabled={disabled}
            fullWidth
            dropdownWidth={GenericDropdownContentWidth.ExtraLarge}
          />
        </StyledFieldGroup>
      </Section.Root>

      <Section.Root>
        <Section.Header
          title={t`Accounts in rotation`}
          description={
            isEmail
              ? isRoundRobin
                ? t`Shared and personal accounts. Order sets the round-robin sequence.`
                : t`Shared and personal accounts picked by lowest usage today.`
              : t`Daily limits come from each account's own settings.`
          }
        />
        <Card.Root>
          {value.members.length === 0 ? (
            <StyledEmptyState>
              <Text color="secondary">
                {t`No accounts added yet. Select an account below to add it to this rotation group.`}
              </Text>
            </StyledEmptyState>
          ) : (
            value.members.map((member, index) => {
              const channel = channelById.get(member.messageChannelId);
              const existingStats =
                existingMembersByChannelId?.[member.messageChannelId];
              const handle =
                existingStats?.handle ??
                channel?.connectedAccount?.handle ??
                channel?.handle ??
                member.messageChannelId;
              const displayName =
                existingStats?.displayName ?? channel?.displayName ?? null;
              const channelType = existingStats?.channelType ?? channel?.type;
              const typeLabel = isEmail
                ? channelType === MessageChannelType.EMAIL_GROUP
                  ? t`Shared SMTP`
                  : t`Personal`
                : t`LinkedIn`;
              const isQuarantined =
                isDefined(existingStats?.quarantinedUntil) &&
                new Date(existingStats.quarantinedUntil).getTime() > Date.now();

              return (
                <StyledMemberContainer key={member.messageChannelId}>
                  <StyledMemberRow>
                    <StyledMemberInfo>
                      <StyledMemberTitleRow>
                        <Text weight="medium">
                          {displayName ? `${displayName} (${handle})` : handle}
                        </Text>
                        <Status color="gray">{typeLabel}</Status>
                        {existingStats?.isWarmingUp && (
                          <Status color="orange">{t`Warming up`}</Status>
                        )}
                        {isQuarantined && (
                          <Status color="red">{t`Quarantined`}</Status>
                        )}
                        {isDefined(existingStats) &&
                          !existingStats.isHealthy &&
                          !isQuarantined && (
                            <Status color="red">
                              {existingStats.healthReason ?? t`Unhealthy`}
                            </Status>
                          )}
                      </StyledMemberTitleRow>
                      {isDefined(existingStats) && (
                        <Text size="sm" color="tertiary">
                          {isDefined(existingStats.effectiveDailyCap)
                            ? t`${existingStats.sentToday} / ${existingStats.effectiveDailyCap} sent today`
                            : t`${existingStats.sentToday} sent today`}
                          {existingStats.quarantineReason
                            ? ` · ${existingStats.quarantineReason}`
                            : ''}
                        </Text>
                      )}
                    </StyledMemberInfo>
                    <StyledMemberActions>
                      {isQuarantined &&
                        isDefined(existingStats?.id) &&
                        isDefined(onClearQuarantine) && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => onClearQuarantine(existingStats.id)}
                          >
                            {t`Unquarantine`}
                          </Button>
                        )}
                      {!isEmail && isDefined(member.dailySendCapOverride) && (
                        <>
                          <Text size="sm" color="tertiary">
                            {t`Group limit: ${member.dailySendCapOverride}/day`}
                          </Text>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={disabled}
                            onClick={() =>
                              handleUpdateMember(member.messageChannelId, {
                                dailySendCapOverride: null,
                              })
                            }
                          >
                            {t`Use account limit`}
                          </Button>
                        </>
                      )}
                      {isEmail && (
                        <StyledSmallInputWrapper>
                          <SettingsTextInput
                            instanceId={`rotation-cap-${member.messageChannelId}`}
                            placeholder={t`Daily cap`}
                            value={
                              isDefined(member.dailySendCapOverride)
                                ? String(member.dailySendCapOverride)
                                : ''
                            }
                            onChange={(raw) =>
                              handleUpdateMember(member.messageChannelId, {
                                dailySendCapOverride:
                                  parsePositiveIntOrNull(raw),
                              })
                            }
                            disabled={disabled}
                            fullWidth
                          />
                        </StyledSmallInputWrapper>
                      )}
                      <Switch
                        checked={member.isEnabled}
                        onCheckedChange={(isEnabled) =>
                          handleUpdateMember(member.messageChannelId, {
                            isEnabled,
                          })
                        }
                        disabled={disabled}
                      />
                      {isRoundRobin && (
                        <>
                          <Button
                            startIcon={<IconChevronUp />}
                            size="sm"
                            variant="ghost"
                            aria-label={t`Move up`}
                            disabled={disabled || index === 0}
                            onClick={() => handleMoveMember(index, -1)}
                          />
                          <Button
                            startIcon={<IconChevronDown />}
                            size="sm"
                            variant="ghost"
                            aria-label={t`Move down`}
                            disabled={
                              disabled || index === value.members.length - 1
                            }
                            onClick={() => handleMoveMember(index, 1)}
                          />
                        </>
                      )}
                      <Button
                        startIcon={<IconTrash />}
                        size="sm"
                        variant="ghost"
                        aria-label={t`Remove account`}
                        disabled={disabled}
                        onClick={() =>
                          handleRemoveMember(member.messageChannelId)
                        }
                      />
                    </StyledMemberActions>
                  </StyledMemberRow>
                  {isEmail && (
                    <StyledWarmupRow>
                      <Switch
                        checked={member.warmupEnabled}
                        onCheckedChange={(warmupEnabled) =>
                          handleUpdateMember(member.messageChannelId, {
                            warmupEnabled,
                            warmupStartCap:
                              member.warmupStartCap ?? DEFAULT_WARMUP_START_CAP,
                            warmupIncrement:
                              member.warmupIncrement ??
                              DEFAULT_WARMUP_INCREMENT,
                            warmupIntervalDays:
                              member.warmupIntervalDays ??
                              DEFAULT_WARMUP_INTERVAL_DAYS,
                          })
                        }
                        disabled={disabled}
                      />
                      <Text size="sm" color="secondary">
                        {member.warmupEnabled && !showAdvanced
                          ? t`Warm-up (${member.warmupStartCap ?? DEFAULT_WARMUP_START_CAP} +${member.warmupIncrement ?? DEFAULT_WARMUP_INCREMENT} every ${member.warmupIntervalDays ?? DEFAULT_WARMUP_INTERVAL_DAYS}d)`
                          : t`Warm-up ramp`}
                      </Text>
                      {member.warmupEnabled && showAdvanced && (
                        <>
                          <StyledSmallInputWrapper>
                            <SettingsTextInput
                              instanceId={`warmup-start-${member.messageChannelId}`}
                              placeholder={t`Start (10)`}
                              value={
                                isDefined(member.warmupStartCap)
                                  ? String(member.warmupStartCap)
                                  : ''
                              }
                              onChange={(raw) =>
                                handleUpdateMember(member.messageChannelId, {
                                  warmupStartCap: parsePositiveIntOrNull(raw),
                                })
                              }
                              disabled={disabled}
                              fullWidth
                            />
                          </StyledSmallInputWrapper>
                          <Text size="sm" color="tertiary">
                            {t`+`}
                          </Text>
                          <StyledSmallInputWrapper>
                            <SettingsTextInput
                              instanceId={`warmup-inc-${member.messageChannelId}`}
                              placeholder={t`Step (+5)`}
                              value={
                                isDefined(member.warmupIncrement)
                                  ? String(member.warmupIncrement)
                                  : ''
                              }
                              onChange={(raw) =>
                                handleUpdateMember(member.messageChannelId, {
                                  warmupIncrement: parsePositiveIntOrNull(raw),
                                })
                              }
                              disabled={disabled}
                              fullWidth
                            />
                          </StyledSmallInputWrapper>
                          <Text size="sm" color="tertiary">
                            {t`every`}
                          </Text>
                          <StyledSmallInputWrapper>
                            <SettingsTextInput
                              instanceId={`warmup-days-${member.messageChannelId}`}
                              placeholder={t`Days (2)`}
                              value={
                                isDefined(member.warmupIntervalDays)
                                  ? String(member.warmupIntervalDays)
                                  : ''
                              }
                              onChange={(raw) =>
                                handleUpdateMember(member.messageChannelId, {
                                  warmupIntervalDays:
                                    parsePositiveIntOrNull(raw),
                                })
                              }
                              disabled={disabled}
                              fullWidth
                            />
                          </StyledSmallInputWrapper>
                          <Text size="sm" color="tertiary">
                            {t`days`}
                          </Text>
                        </>
                      )}
                    </StyledWarmupRow>
                  )}
                </StyledMemberContainer>
              );
            })
          )}
        </Card.Root>

        <StyledAddMemberRow>
          <Select
            dropdownId="rotation-group-add-member"
            value=""
            options={availableOptions}
            onChange={handleAddMember}
            disabled={disabled || availableOptions.length <= 1}
            fullWidth
            dropdownWidth={GenericDropdownContentWidth.ExtraLarge}
          />
          <Button
            startIcon={<IconPlus />}
            variant="outline"
            size="sm"
            disabled={disabled || remainingChannels.length === 0}
            onClick={handleAddAllRemaining}
          >
            {t`Add all (${remainingChannels.length})`}
          </Button>
        </StyledAddMemberRow>
      </Section.Root>

      <Section.Root>
        <Button
          size="sm"
          variant="ghost"
          startIcon={showAdvanced ? <IconChevronUp /> : <IconChevronDown />}
          onClick={() => setShowAdvanced((previous) => !previous)}
        >
          {showAdvanced ? t`Hide advanced settings` : t`Advanced settings`}
        </Button>
        {showAdvanced && (
          <StyledFieldGroup>
            <SettingsTextInput
              instanceId="rotation-group-description"
              label={t`Description (optional)`}
              placeholder={t`Internal notes about when to use this rotation group`}
              value={value.description}
              onChange={(description) => onChange({ ...value, description })}
              disabled={disabled}
              fullWidth
            />
            <Card.Root>
              <StyledSwitchRow>
                <StyledSwitchText>
                  <Text weight="medium">{t`Sticky sender assignment`}</Text>
                  <Text size="sm" color="secondary">
                    {t`Send follow-ups from the same account`}
                  </Text>
                </StyledSwitchText>
                <Switch
                  checked={value.stickyPerRecipient}
                  onCheckedChange={(stickyPerRecipient) =>
                    onChange({ ...value, stickyPerRecipient })
                  }
                  disabled={disabled}
                />
              </StyledSwitchRow>
              {value.stickyPerRecipient && isEmail && (
                <StyledSwitchRow>
                  <StyledSwitchText>
                    <Text weight="medium">{t`Stickiness scope`}</Text>
                    <Text size="sm" color="secondary">
                      {t`Pin a sender per person or per company domain`}
                    </Text>
                  </StyledSwitchText>
                  <Select
                    dropdownId="rotation-group-sticky-scope"
                    value={value.stickyScope}
                    options={stickyScopeOptions}
                    onChange={(stickyScope) =>
                      onChange({ ...value, stickyScope })
                    }
                    disabled={disabled}
                    dropdownWidth={GenericDropdownContentWidth.Large}
                  />
                </StyledSwitchRow>
              )}
              {isEmail && (
                <StyledSwitchRow>
                  <StyledSwitchText>
                    <Text weight="medium">{t`Auto-pause on high bounces`}</Text>
                    <Text size="sm" color="secondary">
                      {t`Pause an inbox if bounces exceed 5% over 20+ daily sends`}
                    </Text>
                  </StyledSwitchText>
                  <Switch
                    checked={isDefined(value.bounceRateQuarantineThreshold)}
                    onCheckedChange={(enabled) =>
                      onChange({
                        ...value,
                        bounceRateQuarantineThreshold: enabled
                          ? DEFAULT_BOUNCE_THRESHOLD
                          : null,
                        quarantineMinSampleSize:
                          DEFAULT_QUARANTINE_MIN_SAMPLE_SIZE,
                      })
                    }
                    disabled={disabled}
                  />
                </StyledSwitchRow>
              )}
              <StyledSwitchRow>
                <StyledSwitchText>
                  <Text weight="medium">{t`Auto-add newly connected accounts`}</Text>
                  <Text size="sm" color="secondary">
                    {isEmail
                      ? t`Add new workspace email channels to this group`
                      : t`Add new LinkedIn accounts to this group`}
                  </Text>
                </StyledSwitchText>
                <Switch
                  checked={value.autoAddNewChannels}
                  onCheckedChange={(autoAddNewChannels) =>
                    onChange({ ...value, autoAddNewChannels })
                  }
                  disabled={disabled}
                />
              </StyledSwitchRow>
            </Card.Root>
          </StyledFieldGroup>
        )}
      </Section.Root>
    </>
  );
};
