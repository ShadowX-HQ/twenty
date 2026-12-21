import { styled } from '@linaria/react';
import { useLingui } from '@lingui/react/macro';
import { useState } from 'react';
import { doNotTranslate } from 'twenty-shared/i18n';
import { isDefined } from 'twenty-shared/utils';
import { useToast } from 'twenty-ui/components/feedback';
import { Section } from 'twenty-ui/components/layout';
import { IconCopy } from 'twenty-ui/icon';
import { Status } from 'twenty-ui/primitives/data-display';
import { Button } from 'twenty-ui/primitives/input';
import { Card } from 'twenty-ui/primitives/surfaces';
import {
  OverflowingTextWithTooltip,
  Text,
} from 'twenty-ui/primitives/typography';
import { themeCssVariables } from 'twenty-ui/theme';

import {
  CoreObjectTableBody,
  CoreObjectTableRow,
} from '@/object-core/components/CoreObjectTableRow';
import {
  type EmailingLinkDomain,
  type EmailingLinkDomainStatus,
  useEmailingLinkDomainMutations,
  useEmailingLinkDomains,
} from '@/settings/workspace/hooks/useEmailingLinkDomains';
import { SettingsTextInput } from '@/ui/input/components/SettingsTextInput';
import { Table } from '@/ui/layout/table/components/Table';
import { TableCell } from '@/ui/layout/table/components/TableCell';
import { TableHeader } from '@/ui/layout/table/components/TableHeader';
import { TableHeaderText } from '@/ui/layout/table/components/TableHeaderText';
import { TableRow } from '@/ui/layout/table/components/TableRow';
import { useCopyToClipboard } from '~/hooks/useCopyToClipboard';

const GRID_TEMPLATE_COLUMNS =
  'minmax(0, 1.5fr) minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1fr)';

const StyledSetupCard = styled.div`
  display: flex;
  flex-direction: column;
  gap: ${themeCssVariables.spacing[3]};
  padding: ${themeCssVariables.spacing[4]};
`;

const StyledDnsGrid = styled.div`
  align-items: center;
  display: grid;
  gap: ${themeCssVariables.spacing[2]};
  grid-template-columns: auto minmax(0, 1fr) auto;
`;

const StyledActionsRow = styled.div`
  display: flex;
  gap: ${themeCssVariables.spacing[2]};
  justify-content: flex-end;
`;

const StyledEmptyRow = styled.div`
  color: ${themeCssVariables.font.color.tertiary};
  padding: ${themeCssVariables.spacing[3]} ${themeCssVariables.spacing[2]};
`;

const getStatusColor = (
  status: EmailingLinkDomainStatus,
): 'green' | 'orange' | 'red' => {
  switch (status) {
    case 'ACTIVE':
      return 'green';
    case 'FAILED':
      return 'red';
    default:
      return 'orange';
  }
};

const getRecordName = (linkHostname: string, domain: string): string => {
  const suffix = `.${domain}`;

  return linkHostname.endsWith(suffix)
    ? linkHostname.slice(0, -suffix.length)
    : linkHostname;
};

export const SettingsWorkspaceLinkDomainsSection = () => {
  const { t } = useLingui();
  const { enqueueToast } = useToast();
  const { copyToClipboard } = useCopyToClipboard();
  const { linkDomains, loading } = useEmailingLinkDomains();
  const { updateLinkDomain, verifyLinkDomain, updating, verifying } =
    useEmailingLinkDomainMutations();

  const [selectedDomainName, setSelectedDomainName] = useState<string | null>(
    null,
  );
  const [hostnameDraft, setHostnameDraft] = useState('');

  const selectedDomain: EmailingLinkDomain | null =
    linkDomains.find((item) => item.domain === selectedDomainName) ?? null;

  const statusLabels: Record<EmailingLinkDomainStatus, string> = {
    ACTIVE: t`Active`,
    PENDING: t`Pending`,
    FAILED: t`Failed`,
  };

  const handleToggleRow = (item: EmailingLinkDomain) => {
    if (selectedDomainName === item.domain) {
      setSelectedDomainName(null);
      return;
    }

    setSelectedDomainName(item.domain);
    setHostnameDraft(item.linkHostname);
  };

  const handleSave = async () => {
    if (!isDefined(selectedDomain)) {
      return;
    }

    try {
      const result = await updateLinkDomain({
        domain: selectedDomain.domain,
        linkHostname: hostnameDraft,
      });

      if (isDefined(result.data?.updateEmailingLinkDomain)) {
        setHostnameDraft(result.data.updateEmailingLinkDomain.linkHostname);
        enqueueToast({
          status: 'success',
          children: t`Link domain saved`,
        });
      }
    } catch (error) {
      enqueueToast({
        status: 'error',
        children:
          error instanceof Error
            ? error.message
            : t`Could not save link domain`,
      });
    }
  };

  const handleVerify = async () => {
    if (!isDefined(selectedDomain)) {
      return;
    }

    try {
      const trimmedDraft = hostnameDraft.trim().toLowerCase();

      if (
        trimmedDraft.length > 0 &&
        trimmedDraft !== selectedDomain.linkHostname.toLowerCase()
      ) {
        await updateLinkDomain({
          domain: selectedDomain.domain,
          linkHostname: trimmedDraft,
        });
      }

      const result = await verifyLinkDomain(selectedDomain.domain);
      const verification = result.data?.verifyEmailingLinkDomain;

      if (isDefined(verification)) {
        enqueueToast({
          status: verification.isVerified ? 'success' : 'error',
          children: verification.message,
        });
      }
    } catch (error) {
      enqueueToast({
        status: 'error',
        children:
          error instanceof Error
            ? error.message
            : t`Could not verify link domain`,
      });
    }
  };

  return (
    <Section.Root>
      <Section.Header
        title={t`Link domains`}
        description={t`Use each sending domain for unsubscribe and tracking links`}
      />
      <Table>
        <TableRow gridTemplateColumns={GRID_TEMPLATE_COLUMNS}>
          {[t`Domain`, t`Link domain`, t`Status`, t`Action`].map((title) => (
            <TableHeader key={title}>
              <TableHeaderText>{title}</TableHeaderText>
            </TableHeader>
          ))}
        </TableRow>
        <CoreObjectTableBody>
          {!loading && linkDomains.length === 0 && (
            <StyledEmptyRow>
              <Text size="sm" color="tertiary">
                {t`Connect a sending email address to configure its link domain.`}
              </Text>
            </StyledEmptyRow>
          )}
          {linkDomains.map((item) => {
            const isSelected = selectedDomainName === item.domain;

            return (
              <CoreObjectTableRow
                key={item.domain}
                gridTemplateColumns={GRID_TEMPLATE_COLUMNS}
                onClick={() => handleToggleRow(item)}
              >
                <TableCell overflow="hidden">
                  <OverflowingTextWithTooltip text={item.domain} />
                </TableCell>
                <TableCell
                  overflow="hidden"
                  color={themeCssVariables.font.color.secondary}
                >
                  <OverflowingTextWithTooltip text={item.linkHostname} />
                </TableCell>
                <TableCell>
                  <Status color={getStatusColor(item.status)}>
                    {statusLabels[item.status]}
                  </Status>
                </TableCell>
                <TableCell>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={(event) => {
                      event.stopPropagation();
                      handleToggleRow(item);
                    }}
                  >
                    {isSelected ? t`Close` : t`Configure`}
                  </Button>
                </TableCell>
              </CoreObjectTableRow>
            );
          })}
        </CoreObjectTableBody>
      </Table>

      {isDefined(selectedDomain) && (
        <Card.Root>
          <StyledSetupCard>
            <SettingsTextInput
              instanceId={`link-domain-hostname-${selectedDomain.domain}`}
              label={t`Link hostname`}
              value={hostnameDraft}
              onChange={setHostnameDraft}
              placeholder={doNotTranslate(`links.${selectedDomain.domain}`)}
              fullWidth
            />
            {isDefined(selectedDomain.dnsTargetHost) && (
              <StyledDnsGrid>
                <Text size="sm" color="tertiary">
                  {t`CNAME`}
                </Text>
                <Text size="sm">
                  {getRecordName(
                    hostnameDraft || selectedDomain.linkHostname,
                    selectedDomain.domain,
                  )}{' '}
                  → {selectedDomain.dnsTargetHost}
                </Text>
                <Button
                  size="sm"
                  variant="outline"
                  startIcon={<IconCopy />}
                  onClick={() =>
                    copyToClipboard(
                      selectedDomain.dnsTargetHost ?? '',
                      t`DNS target copied`,
                    )
                  }
                >
                  {t`Copy`}
                </Button>
              </StyledDnsGrid>
            )}
            <StyledActionsRow>
              <Button
                size="sm"
                variant="outline"
                disabled={updating || verifying}
                onClick={handleSave}
              >
                {t`Save`}
              </Button>
              <Button
                size="sm"
                color="accent"
                variant="solid"
                disabled={updating || verifying}
                onClick={handleVerify}
              >
                {t`Verify DNS`}
              </Button>
            </StyledActionsRow>
          </StyledSetupCard>
        </Card.Root>
      )}
    </Section.Root>
  );
};
