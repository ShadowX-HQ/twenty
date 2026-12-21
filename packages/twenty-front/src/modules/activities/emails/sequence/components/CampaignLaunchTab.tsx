import { useQuery } from '@apollo/client/react';
import { styled } from '@linaria/react';
import { useLingui } from '@lingui/react/macro';
import { doNotTranslate } from 'twenty-shared/i18n';
import { useState } from 'react';
import {
  type CampaignLaunchCheck,
  MessageCampaignStatus,
  StandardObjectNameSingular,
} from 'twenty-shared/types';
import { isDefined } from 'twenty-shared/utils';
import { Callout } from 'twenty-ui/components/feedback';
import { SegmentedControl } from 'twenty-ui/components/input';
import { Section } from 'twenty-ui/components/layout';
import {
  IconClock,
  IconHourglassHigh,
  IconPlayerStop,
  IconSend,
  IconSitemap,
  IconUserPlus,
  IconUsersGroup,
} from 'twenty-ui/icon';
import { Button } from 'twenty-ui/primitives/input';
import { Card } from 'twenty-ui/primitives/surfaces';
import { themeCssVariables } from 'twenty-ui/theme';

import { GET_MESSAGE_CAMPAIGN_LAUNCH_CHECK } from '@/activities/emails/sequence/graphql/campaignSequenceOperations';
import { useCampaignSequenceActions } from '@/activities/emails/sequence/hooks/useCampaignSequenceActions';
import { useOpenCampaignSequenceSidePanels } from '@/activities/emails/sequence/hooks/useOpenCampaignSequenceSidePanels';
import { formatCampaignWeekday } from '@/activities/emails/sequence/utils/formatCampaignWeekday';
import { resolveCampaignSchedule } from '@/activities/emails/sequence/utils/resolveCampaignSchedule';
import { type MessageCampaign } from '@/activities/emails/types/MessageCampaign';
import { useNumberFormat } from '@/localization/hooks/useNumberFormat';
import { useFindOneRecord } from '@/object-record/hooks/useFindOneRecord';
import { FormDateTimeFieldInput } from '@/object-record/record-field/ui/form-types/components/FormDateTimeFieldInput';
import { FieldDateDisplayFormat } from '@/object-record/record-field/ui/types/FieldMetadata';
import { SettingsListItemCardContent } from '@/settings/components/SettingsListItemCardContent';
import { SettingsOptionCardContentSwitch } from '@/settings/components/SettingsOptions/SettingsOptionCardContentSwitch';
import { DateTimeDisplay } from '@/ui/field/display/components/DateTimeDisplay';

const StyledContainer = styled.div`
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: ${themeCssVariables.spacing[8]};
  margin: 0 auto;
  max-width: 600px;
  padding: ${themeCssVariables.spacing[4]};
  width: 100%;
`;

const StyledWhen = styled.div`
  align-items: flex-start;
  display: flex;
  flex-direction: column;
  gap: ${themeCssVariables.spacing[4]};
`;

const StyledDateInput = styled.div`
  width: 100%;
`;

const StyledHelperText = styled.span`
  color: ${themeCssVariables.font.color.tertiary};
  font-size: ${themeCssVariables.font.size.sm};
`;

const StyledValue = styled.span`
  color: ${themeCssVariables.font.color.tertiary};
  font-weight: ${themeCssVariables.font.weight.regular};
`;

type CampaignLaunchTabProps = {
  campaign: MessageCampaign;
  isWorkflowReady: boolean;
  onOpenSequence: () => void;
};

export const CampaignLaunchTab = ({
  campaign,
  isWorkflowReady,
  onOpenSequence,
}: CampaignLaunchTabProps) => {
  const { t, i18n } = useLingui();
  const { formatNumber } = useNumberFormat();
  const { openScheduleSettings } = useOpenCampaignSequenceSidePanels();
  const {
    launchSequence,
    isLaunching,
    setEnrollmentMode,
    isSettingEnrollmentMode,
  } = useCampaignSequenceActions();
  const [launchTime, setLaunchTime] = useState<'now' | 'later'>('now');
  const [scheduledAt, setScheduledAt] = useState<string | null>(null);

  const isDraft = campaign.status === MessageCampaignStatus.DRAFT;
  const isScheduled = campaign.status === MessageCampaignStatus.SCHEDULED;
  const isRunning =
    campaign.status === MessageCampaignStatus.ACTIVE ||
    campaign.status === MessageCampaignStatus.PAUSED;
  const isContinuous = campaign.enrollmentMode === 'CONTINUOUS';

  const { data } = useQuery<{
    messageCampaignLaunchCheck: CampaignLaunchCheck;
  }>(GET_MESSAGE_CAMPAIGN_LAUNCH_CHECK, {
    variables: { campaignId: campaign.id },
    skip: !isWorkflowReady,
    fetchPolicy: 'cache-and-network',
  });
  const launchCheck = data?.messageCampaignLaunchCheck;
  const issues = isDraft ? (launchCheck?.issues ?? []) : [];

  const { record: list } = useFindOneRecord({
    objectNameSingular: StandardObjectNameSingular.MessageList,
    objectRecordId: campaign.listId ?? '',
    skip: !isDefined(campaign.listId),
  });

  const schedule = resolveCampaignSchedule(campaign);
  const { pacing, exitConditions } = schedule;
  const sendingWindow = schedule.windows[0];

  const scheduleSummary = isDefined(sendingWindow)
    ? [
        [...sendingWindow.daysOfWeek]
          .sort((first, second) => (first || 7) - (second || 7))
          .map((day) =>
            formatCampaignWeekday({
              day,
              locale: i18n.locale,
              weekday: doNotTranslate('short'),
            }),
          )
          .join(', '),
        `${sendingWindow.startTime} - ${sendingWindow.endTime}`,
        schedule.timezone,
      ].join(' · ')
    : schedule.timezone;

  const minimum = formatNumber(pacing.minIntervalSeconds);
  const maximum = formatNumber(pacing.maxIntervalSeconds);
  const intervalSummary =
    minimum === maximum
      ? t`Every ${minimum} seconds`
      : t`Every ${minimum} to ${maximum} seconds`;
  const paceSummary =
    pacing.mode === 'INTERVAL' ? intervalSummary : t`All at once`;

  const stopRules = [
    exitConditions.stopOnEmailReply ? t`Email reply` : null,
    exitConditions.stopOnLinkedInReply ? t`LinkedIn reply` : null,
    exitConditions.stopOnHardBounce ? t`Hard bounce` : null,
  ]
    .filter(isDefined)
    .join(', ');

  const recipientCount = formatNumber(launchCheck?.recipientCount ?? 0);
  const stepCount = launchCheck?.stepCount ?? 0;

  const openSettings = () => openScheduleSettings(campaign.id);

  const reviewRows = [
    {
      Icon: IconUsersGroup,
      label: t`Audience`,
      value:
        isDefined(list) && isDefined(launchCheck)
          ? t`${list.name} · ${recipientCount} recipients`
          : (list?.name ?? ''),
      onClick: openSettings,
    },
    {
      Icon: IconSitemap,
      label: t`Sequence`,
      value: stepCount > 0 ? t`Steps: ${stepCount}` : '',
      onClick: onOpenSequence,
    },
    {
      Icon: IconClock,
      label: t`Schedule`,
      value: scheduleSummary,
      onClick: openSettings,
    },
    {
      Icon: IconHourglassHigh,
      label: t`Sending pace`,
      value: paceSummary,
      onClick: openSettings,
    },
    {
      Icon: IconPlayerStop,
      label: t`Exit contact on`,
      value: stopRules,
      onClick: openSettings,
    },
  ];

  const isLater = launchTime === 'later';
  const canLaunch =
    isDefined(launchCheck) &&
    issues.length === 0 &&
    !isLaunching &&
    (!isLater || isDefined(scheduledAt));

  const timestamp = isScheduled ? campaign.scheduledAt : campaign.sentAt;

  return (
    <StyledContainer>
      {issues.length > 0 && (
        <Callout
          status="warning"
          title={t`Fix these before launching`}
          description={issues.map((issue) => (
            <div key={issue}>{issue}</div>
          ))}
          fullWidth
        />
      )}

      <Section.Root>
        <Section.Header title={t`Review`} />
        <Card.Root fullWidth>
          {reviewRows.map(({ Icon, label, value, onClick }, index) => (
            <SettingsListItemCardContent
              key={label}
              LeftIcon={Icon}
              label={label}
              onClick={onClick}
              rightComponent={<StyledValue>{value}</StyledValue>}
              divider={index < reviewRows.length - 1}
            />
          ))}
        </Card.Root>
        <StyledHelperText>
          {t`Exit contact on stops the sequence for that contact only; the campaign keeps running.`}
        </StyledHelperText>
      </Section.Root>

      {(isDraft || isScheduled || isRunning) && (
        <Section.Root>
          <Section.Header title={t`Enrollment`} />
          <Card.Root fullWidth>
            <SettingsOptionCardContentSwitch
              Icon={IconUserPlus}
              title={t`Enroll people added later`}
              description={t`New list members join the sequence after launch.`}
              checked={isContinuous}
              disabled={isSettingEnrollmentMode}
              onChange={(checked) => {
                void setEnrollmentMode({
                  campaignId: campaign.id,
                  enrollmentMode: checked ? 'CONTINUOUS' : 'AT_LAUNCH',
                });
              }}
            />
          </Card.Root>
        </Section.Root>
      )}

      {isDraft && (
        <Section.Root>
          <Section.Header title={t`When`} />
          <StyledWhen>
            <SegmentedControl
              aria-label={t`When`}
              value={launchTime}
              onValueChange={(value: string) =>
                setLaunchTime(value === 'later' ? 'later' : 'now')
              }
              options={[
                { value: 'now', label: t`Now` },
                { value: 'later', label: t`Later` },
              ]}
            />
            {isLater && (
              <StyledDateInput>
                <FormDateTimeFieldInput
                  label={t`Start date`}
                  defaultValue={scheduledAt ?? undefined}
                  onChange={setScheduledAt}
                />
              </StyledDateInput>
            )}
            <Button
              size="sm"
              variant="solid"
              color="accent"
              startIcon={<IconSend size={14} />}
              loading={isLaunching}
              disabled={!canLaunch}
              onClick={() => {
                void launchSequence({
                  campaignId: campaign.id,
                  scheduledAt: isLater ? (scheduledAt ?? undefined) : undefined,
                });
              }}
            >
              {isLater ? t`Schedule campaign` : t`Launch campaign`}
            </Button>
          </StyledWhen>
        </Section.Root>
      )}

      {!isDraft && isDefined(timestamp) && (
        <Section.Root>
          <Section.Header title={isScheduled ? t`Starts` : t`Finished`} />
          <DateTimeDisplay
            value={timestamp}
            dateFieldSettings={{
              displayFormat: FieldDateDisplayFormat.USER_SETTINGS,
            }}
          />
        </Section.Root>
      )}
    </StyledContainer>
  );
};
