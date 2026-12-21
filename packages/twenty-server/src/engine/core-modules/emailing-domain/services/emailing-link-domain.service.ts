import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';

import { promises as dns } from 'node:dns';

import { isNonEmptyString } from '@sniptt/guards';
import { getDomainFromEmail, isDefined } from 'twenty-shared/utils';
import { In, Repository } from 'typeorm';

import { TRACKING_HOSTNAME_PREFIX } from 'src/engine/core-modules/emailing-domain/constants/tracking-hostname-prefix.constant';
import { UNSUBSCRIBE_HOSTNAME_PREFIX } from 'src/engine/core-modules/emailing-domain/constants/unsubscribe-hostname-prefix.constant';
import {
  type EmailingLinkDomainDTO,
  type VerifyEmailingLinkDomainResultDTO,
} from 'src/engine/core-modules/emailing-domain/dtos/emailing-link-domain.dto';
import { UnsubscribeHostnameStatus } from 'src/engine/core-modules/emailing-domain/drivers/types/unsubscribe-hostname-status.type';
import { EmailingDomainEntity } from 'src/engine/core-modules/emailing-domain/emailing-domain.entity';
import { TwentyConfigService } from 'src/engine/core-modules/twenty-config/twenty-config.service';
import { ConnectedAccountEntity } from 'src/engine/metadata-modules/connected-account/entities/connected-account.entity';

const HOSTNAME_PATTERN = /^(?=.{1,253}$)(?!-)[a-z0-9-]+(?:\.[a-z0-9-]+)+$/;

const normalizeHost = (value: string): string =>
  value.trim().toLowerCase().replace(/\.+$/, '');

const extractBaseDomain = (hostname: string): string | null => {
  for (const prefix of [
    TRACKING_HOSTNAME_PREFIX,
    UNSUBSCRIBE_HOSTNAME_PREFIX,
  ]) {
    const label = `${prefix}.`;

    if (hostname.startsWith(label)) {
      const baseDomain = hostname.slice(label.length);

      return HOSTNAME_PATTERN.test(baseDomain) ? baseDomain : null;
    }
  }

  return null;
};

@Injectable()
export class EmailingLinkDomainService {
  constructor(
    // eslint-disable-next-line twenty/prefer-workspace-scoped-repository -- domain and unsubscribeHostname are globally unique, and Caddy's ask check is workspace-agnostic
    @InjectRepository(EmailingDomainEntity)
    private readonly emailingDomainRepository: Repository<EmailingDomainEntity>,
    @InjectRepository(ConnectedAccountEntity)
    private readonly connectedAccountRepository: Repository<ConnectedAccountEntity>,
    private readonly twentyConfigService: TwentyConfigService,
  ) {}

  async listLinkDomains(workspaceId: string): Promise<EmailingLinkDomainDTO[]> {
    const [domainRows, connectedAccounts] = await Promise.all([
      this.emailingDomainRepository.find({
        where: { workspaceId },
        order: { domain: 'ASC' },
      }),
      this.connectedAccountRepository.find({
        where: { workspaceId },
        select: { id: true, handle: true, provider: true },
      }),
    ]);

    const mailboxCountByDomain = new Map<string, number>();

    for (const account of connectedAccounts) {
      if (!isNonEmptyString(account.handle) || !account.handle.includes('@')) {
        continue;
      }

      const domain = getDomainFromEmail(account.handle)?.toLowerCase();

      if (!isNonEmptyString(domain)) {
        continue;
      }

      mailboxCountByDomain.set(
        domain,
        (mailboxCountByDomain.get(domain) ?? 0) + 1,
      );
    }

    const rowByDomain = new Map<string, EmailingDomainEntity>(
      domainRows.map((row) => [normalizeHost(row.domain), row]),
    );
    const allDomains = [
      ...new Set([...rowByDomain.keys(), ...mailboxCountByDomain.keys()]),
    ].sort((first, second) => first.localeCompare(second));
    const dnsTargetHost = this.getServerHostnameOrNull();

    return allDomains.map((domain) =>
      this.toDto({
        domain,
        row: rowByDomain.get(domain),
        mailboxCount: mailboxCountByDomain.get(domain) ?? 0,
        dnsTargetHost,
      }),
    );
  }

  async verifyLinkDomain({
    workspaceId,
    domain,
  }: {
    workspaceId: string;
    domain: string;
  }): Promise<VerifyEmailingLinkDomainResultDTO> {
    const normalizedDomain = normalizeHost(domain);
    const dnsTargetHost = this.getServerHostnameOrNull();

    if (!HOSTNAME_PATTERN.test(normalizedDomain)) {
      throw new BadRequestException(`Invalid domain ${normalizedDomain}`);
    }

    if (!isNonEmptyString(dnsTargetHost)) {
      throw new BadRequestException(
        'SERVER_URL must be configured before verifying a link domain',
      );
    }

    let row = await this.emailingDomainRepository.findOne({
      where: { domain: normalizedDomain },
    });

    if (isDefined(row) && row.workspaceId !== workspaceId) {
      throw new ConflictException(
        `Domain ${normalizedDomain} belongs to another workspace`,
      );
    }

    const mailboxCount = await this.countMailboxesForDomain(
      workspaceId,
      normalizedDomain,
    );

    if (!isDefined(row) && mailboxCount === 0) {
      throw new BadRequestException(
        `No connected mailbox uses domain ${normalizedDomain}`,
      );
    }

    const trackingHostname = `${TRACKING_HOSTNAME_PREFIX}.${normalizedDomain}`;
    const unsubscribeHostname = `${UNSUBSCRIBE_HOSTNAME_PREFIX}.${normalizedDomain}`;

    if (!isDefined(row)) {
      row = await this.emailingDomainRepository.save(
        this.emailingDomainRepository.create({
          workspaceId,
          domain: normalizedDomain,
          unsubscribeHostname,
          unsubscribeHostnameStatus: UnsubscribeHostnameStatus.PENDING,
        }),
      );
    }

    const [trackingCheck, unsubscribeCheck] = await Promise.all([
      this.checkDnsPointsToTarget({
        hostname: trackingHostname,
        targetHost: dnsTargetHost,
      }),
      this.checkDnsPointsToTarget({
        hostname: unsubscribeHostname,
        targetHost: dnsTargetHost,
      }),
    ]);

    const isVerified = trackingCheck.isVerified && unsubscribeCheck.isVerified;
    const message = isVerified
      ? `Verified ${trackingHostname} and ${unsubscribeHostname} -> ${dnsTargetHost}`
      : [
          ...(trackingCheck.isVerified ? [] : [trackingCheck.message]),
          ...(unsubscribeCheck.isVerified ? [] : [unsubscribeCheck.message]),
        ].join(' ');

    const saved = await this.emailingDomainRepository.save({
      ...row,
      unsubscribeHostname,
      unsubscribeHostnameStatus: isVerified
        ? UnsubscribeHostnameStatus.ACTIVE
        : UnsubscribeHostnameStatus.FAILED,
      verifiedAt: isVerified ? new Date() : null,
    });

    return {
      linkDomain: this.toDto({
        domain: normalizedDomain,
        row: saved,
        mailboxCount,
        dnsTargetHost,
      }),
      isVerified,
      message,
    };
  }

  async resolveTrackingBaseUrl({
    workspaceId,
    senderDomain,
  }: {
    workspaceId: string;
    senderDomain?: string | null;
  }): Promise<string | null> {
    return this.resolveHostBaseUrl({
      workspaceId,
      senderDomain,
      prefix: TRACKING_HOSTNAME_PREFIX,
    });
  }

  async resolveUnsubscribeBaseUrl({
    workspaceId,
    senderDomain,
  }: {
    workspaceId: string;
    senderDomain?: string | null;
  }): Promise<string | null> {
    return this.resolveHostBaseUrl({
      workspaceId,
      senderDomain,
      prefix: UNSUBSCRIBE_HOSTNAME_PREFIX,
    });
  }

  async isKnownLinkHostname(hostname: string): Promise<boolean> {
    const normalized = normalizeHost(hostname);

    if (!HOSTNAME_PATTERN.test(normalized)) {
      return false;
    }

    const baseDomain = extractBaseDomain(normalized);

    if (!isNonEmptyString(baseDomain)) {
      return false;
    }

    return this.emailingDomainRepository.exists({
      where: {
        domain: baseDomain,
        unsubscribeHostnameStatus: In([
          UnsubscribeHostnameStatus.PENDING,
          UnsubscribeHostnameStatus.ACTIVE,
        ]),
      },
    });
  }

  private async resolveHostBaseUrl({
    workspaceId,
    senderDomain,
    prefix,
  }: {
    workspaceId: string;
    senderDomain?: string | null;
    prefix: string;
  }): Promise<string | null> {
    if (isNonEmptyString(senderDomain)) {
      const normalizedDomain = normalizeHost(senderDomain);
      const isActive = await this.emailingDomainRepository.exists({
        where: {
          workspaceId,
          domain: normalizedDomain,
          unsubscribeHostnameStatus: UnsubscribeHostnameStatus.ACTIVE,
        },
      });

      if (isActive) {
        return `https://${prefix}.${normalizedDomain}`;
      }
    }

    return this.getServerOriginOrNull();
  }

  private async checkDnsPointsToTarget({
    hostname,
    targetHost,
  }: {
    hostname: string;
    targetHost: string;
  }): Promise<{ isVerified: boolean; message: string }> {
    const normalizedTarget = normalizeHost(targetHost);

    try {
      const cnames = await dns
        .resolveCname(hostname)
        .then((records) => records.map(normalizeHost))
        .catch(() => [] as string[]);

      if (cnames.includes(normalizedTarget)) {
        return {
          isVerified: true,
          message: `Verified CNAME ${hostname} -> ${normalizedTarget}`,
        };
      }

      const [linkIps, targetIps] = await Promise.all([
        this.resolveAllIps(hostname),
        this.resolveAllIps(normalizedTarget),
      ]);

      if (
        linkIps.length > 0 &&
        targetIps.length > 0 &&
        linkIps.some((ip) => targetIps.includes(ip))
      ) {
        return {
          isVerified: true,
          message: `Verified ${hostname} resolves to ${normalizedTarget}`,
        };
      }

      if (cnames.length === 0 && linkIps.length === 0) {
        return {
          isVerified: false,
          message: `No DNS record found for ${hostname}. Add a CNAME pointing to ${normalizedTarget}.`,
        };
      }

      const found = [...cnames, ...linkIps].join(', ');

      return {
        isVerified: false,
        message: `${hostname} currently points to ${found}, expected ${normalizedTarget}.`,
      };
    } catch {
      return {
        isVerified: false,
        message: `Could not verify DNS for ${hostname}. Add a CNAME pointing to ${normalizedTarget}.`,
      };
    }
  }

  private async resolveAllIps(hostname: string): Promise<string[]> {
    const [ipv4, ipv6] = await Promise.all([
      dns.resolve4(hostname).catch(() => [] as string[]),
      dns.resolve6(hostname).catch(() => [] as string[]),
    ]);

    return [...ipv4, ...ipv6];
  }

  private async countMailboxesForDomain(
    workspaceId: string,
    domain: string,
  ): Promise<number> {
    const accounts = await this.connectedAccountRepository.find({
      where: { workspaceId },
      select: { handle: true },
    });

    return accounts.filter(
      (account) =>
        isNonEmptyString(account.handle) &&
        getDomainFromEmail(account.handle)?.toLowerCase() === domain,
    ).length;
  }

  private toDto({
    domain,
    row,
    mailboxCount,
    dnsTargetHost,
  }: {
    domain: string;
    row?: EmailingDomainEntity;
    mailboxCount: number;
    dnsTargetHost: string | null;
  }): EmailingLinkDomainDTO {
    return {
      domain,
      trackingHostname: `${TRACKING_HOSTNAME_PREFIX}.${domain}`,
      unsubscribeHostname: `${UNSUBSCRIBE_HOSTNAME_PREFIX}.${domain}`,
      status:
        row?.unsubscribeHostnameStatus ?? UnsubscribeHostnameStatus.PENDING,
      dnsTargetHost,
      verifiedAt: row?.verifiedAt ? row.verifiedAt.toISOString() : null,
      mailboxCount,
    };
  }

  private getServerOriginOrNull(): string | null {
    const serverUrl = this.twentyConfigService.get('SERVER_URL');

    if (!isNonEmptyString(serverUrl)) {
      return null;
    }

    try {
      return new URL(serverUrl).origin;
    } catch {
      return null;
    }
  }

  private getServerHostnameOrNull(): string | null {
    const origin = this.getServerOriginOrNull();

    if (!isNonEmptyString(origin)) {
      return null;
    }

    try {
      return normalizeHost(new URL(origin).hostname);
    } catch {
      return null;
    }
  }
}
