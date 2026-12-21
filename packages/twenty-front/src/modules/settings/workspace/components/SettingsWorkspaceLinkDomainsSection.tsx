import { styled } from '@linaria/react';
import { useLingui } from '@lingui/react/macro';
import { useState } from 'react';
import { isDefined } from 'twenty-shared/utils';
import { useToast } from 'twenty-ui/components/feedback';
import { Section } from 'twenty-ui/components/layout';
import { Status } from 'twenty-ui/primitives/data-display';
import { Button } from 'twenty-ui/primitives/input';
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
  type EmailingLinkDomainStatus,
  useEmailingLinkDomainMutations,
  useEmailingLinkDomains,
} from '@/settings/workspace/hooks/useEmailingLinkDomains';
import { Table } from '@/ui/layout/table/components/Table';
import { TableCell } from '@/ui/layout/table/components/TableCell';
import { TableHeader } from '@/ui/layout/table/components/TableHeader';
import { TableHeaderText } from '@/ui/layout/table/components/TableHeaderText';
import { TableRow } from '@/ui/layout/table/components/TableRow';

const GRID_TEMPLATE_COLUMNS =
  'minmax(0, 1.2fr) minmax(0, 1.5fr) minmax(0, 1.7fr) minmax(0, 0.9fr) auto';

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

export const SettingsWorkspaceLinkDomainsSection = () => {
  const { t } = useLingui();
  const { enqueueToast } = useToast();
  const { linkDomains, loading } = useEmailingLinkDomains();
  const { verifyLinkDomain, verifying } = useEmailingLinkDomainMutations();
  const [verifyingDomain, setVerifyingDomain] = useState<string | null>(null);

  const dnsTargetHost = linkDomains.find((item) =>
    isDefined(item.dnsTargetHost),
  )?.dnsTargetHost;

  const statusLabels: Record<EmailingLinkDomainStatus, string> = {
    ACTIVE: t`Active`,
    PENDING: t`Pending`,
    FAILED: t`Failed`,
  };

  const handleVerify = async (domain: string) => {
    setVerifyingDomain(domain);

    try {
      const result = await verifyLinkDomain(domain);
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
    } finally {
      setVerifyingDomain(null);
    }
  };

  return (
    <Section.Root>
      <Section.Header
        title={t`Link domains`}
        description={
          isDefined(dnsTargetHost)
            ? t`Point CNAME records for track and unsubscribe to ${dnsTargetHost}`
            : t`Set SERVER_URL to display the CNAME target`
        }
      />
      <Table>
        <TableRow gridTemplateColumns={GRID_TEMPLATE_COLUMNS}>
          {[t`Domain`, t`Tracking`, t`Unsubscribe`, t`Status`, ''].map(
            (title, index) => (
              <TableHeader key={index}>
                <TableHeaderText>{title}</TableHeaderText>
              </TableHeader>
            ),
          )}
        </TableRow>
        <CoreObjectTableBody>
          {!loading && linkDomains.length === 0 && (
            <StyledEmptyRow>
              <Text size="sm" color="tertiary">
                {t`Connect a sending email address to view its DNS records.`}
              </Text>
            </StyledEmptyRow>
          )}
          {linkDomains.map((item) => (
            <CoreObjectTableRow
              key={item.domain}
              gridTemplateColumns={GRID_TEMPLATE_COLUMNS}
            >
              <TableCell overflow="hidden">
                <OverflowingTextWithTooltip text={item.domain} />
              </TableCell>
              <TableCell
                overflow="hidden"
                color={themeCssVariables.font.color.secondary}
              >
                <OverflowingTextWithTooltip text={item.trackingHostname} />
              </TableCell>
              <TableCell
                overflow="hidden"
                color={themeCssVariables.font.color.secondary}
              >
                <OverflowingTextWithTooltip text={item.unsubscribeHostname} />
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
                  loading={verifyingDomain === item.domain}
                  disabled={verifying || !isDefined(item.dnsTargetHost)}
                  onClick={() => {
                    void handleVerify(item.domain);
                  }}
                >
                  {t`Verify`}
                </Button>
              </TableCell>
            </CoreObjectTableRow>
          ))}
        </CoreObjectTableBody>
      </Table>
    </Section.Root>
  );
};
