import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';

import { promises as dns } from 'node:dns';

import { isNonEmptyString } from '@sniptt/guards';
import { getDomainFromEmail, isDefined } from 'twenty-shared/utils';
import { In, Not, Repository } from 'typeorm';

import { RECIPIENT_LINKS_HOSTNAME_PREFIX } from 'src/engine/core-modules/emailing-domain/constants/recipient-links-hostname-prefix.constant';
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

  async updateLinkDomain({
    workspaceId,
    domain,
    linkHostname,
  }: {
    workspaceId: string;
    domain: string;
    linkHostname: string;
  }): Promise<EmailingLinkDomainDTO> {
    const normalizedDomain = normalizeHost(domain);
    const normalizedLinkHostname = normalizeHost(linkHostname);

    if (
      !HOSTNAME_PATTERN.test(normalizedDomain) ||
      !HOSTNAME_PATTERN.test(normalizedLinkHostname) ||
      !normalizedLinkHostname.endsWith(`.${normalizedDomain}`)
    ) {
      throw new BadRequestException(
        `Link hostname must be a valid subdomain of ${normalizedDomain}`,
      );
    }

    const existing = await this.emailingDomainRepository.findOne({
      where: { domain: normalizedDomain },
    });

    if (isDefined(existing) && existing.workspaceId !== workspaceId) {
      throw new ConflictException(
        `Domain ${normalizedDomain} belongs to another workspace`,
      );
    }

    const conflictingHostname = await this.emailingDomainRepository.findOne({
      where: {
        unsubscribeHostname: normalizedLinkHostname,
        domain: Not(normalizedDomain),
      },
    });

    if (isDefined(conflictingHostname)) {
      throw new ConflictException(
        `Link hostname ${normalizedLinkHostname} is already in use`,
      );
    }

    const mailboxCount = await this.countMailboxesForDomain(
      workspaceId,
      normalizedDomain,
    );

    if (!isDefined(existing) && mailboxCount === 0) {
      throw new BadRequestException(
        `No connected mailbox uses domain ${normalizedDomain}`,
      );
    }

    const hostnameChanged =
      !isDefined(existing) ||
      normalizeHost(existing.unsubscribeHostname ?? '') !==
        normalizedLinkHostname;

    const saved = isDefined(existing)
      ? await this.emailingDomainRepository.save({
          ...existing,
          unsubscribeHostname: normalizedLinkHostname,
          unsubscribeHostnameStatus: hostnameChanged
            ? UnsubscribeHostnameStatus.PENDING
            : (existing.unsubscribeHostnameStatus ??
              UnsubscribeHostnameStatus.PENDING),
          verifiedAt: hostnameChanged ? null : existing.verifiedAt,
        })
      : await this.emailingDomainRepository.save(
          this.emailingDomainRepository.create({
            workspaceId,
            domain: normalizedDomain,
            unsubscribeHostname: normalizedLinkHostname,
            unsubscribeHostnameStatus: UnsubscribeHostnameStatus.PENDING,
          }),
        );

    return this.toDto({
      domain: normalizedDomain,
      row: saved,
      mailboxCount,
      dnsTargetHost: this.getServerHostnameOrNull(),
    });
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

    const linkHostname = normalizeHost(
      row?.unsubscribeHostname ??
        `${RECIPIENT_LINKS_HOSTNAME_PREFIX}.${normalizedDomain}`,
    );

    if (!isDefined(row)) {
      row = await this.emailingDomainRepository.save(
        this.emailingDomainRepository.create({
          workspaceId,
          domain: normalizedDomain,
          unsubscribeHostname: linkHostname,
          unsubscribeHostnameStatus: UnsubscribeHostnameStatus.PENDING,
        }),
      );
    }

    const check = await this.checkDnsPointsToTarget({
      linkHostname,
      targetHost: dnsTargetHost,
    });

    const saved = await this.emailingDomainRepository.save({
      ...row,
      unsubscribeHostname: linkHostname,
      unsubscribeHostnameStatus: check.isVerified
        ? UnsubscribeHostnameStatus.ACTIVE
        : UnsubscribeHostnameStatus.FAILED,
      verifiedAt: check.isVerified ? new Date() : null,
    });

    return {
      linkDomain: this.toDto({
        domain: normalizedDomain,
        row: saved,
        mailboxCount,
        dnsTargetHost,
      }),
      isVerified: check.isVerified,
      message: check.message,
    };
  }

  async resolveRecipientLinksBaseUrl({
    workspaceId,
    senderDomain,
  }: {
    workspaceId: string;
    senderDomain?: string | null;
  }): Promise<string | null> {
    if (isNonEmptyString(senderDomain)) {
      const normalizedDomain = normalizeHost(senderDomain);
      const row = await this.emailingDomainRepository.findOne({
        where: { workspaceId, domain: normalizedDomain },
        select: {
          unsubscribeHostname: true,
          unsubscribeHostnameStatus: true,
        },
      });

      if (
        isDefined(row) &&
        row.unsubscribeHostnameStatus === UnsubscribeHostnameStatus.ACTIVE &&
        isNonEmptyString(row.unsubscribeHostname)
      ) {
        return `https://${normalizeHost(row.unsubscribeHostname)}`;
      }
    }

    return this.getServerOriginOrNull();
  }

  async isKnownLinkHostname(hostname: string): Promise<boolean> {
    const normalized = normalizeHost(hostname);

    if (!HOSTNAME_PATTERN.test(normalized)) {
      return false;
    }

    return this.emailingDomainRepository.exists({
      where: {
        unsubscribeHostname: normalized,
        unsubscribeHostnameStatus: In([
          UnsubscribeHostnameStatus.PENDING,
          UnsubscribeHostnameStatus.ACTIVE,
        ]),
      },
    });
  }

  private async checkDnsPointsToTarget({
    linkHostname,
    targetHost,
  }: {
    linkHostname: string;
    targetHost: string;
  }): Promise<{ isVerified: boolean; message: string }> {
    const normalizedTarget = normalizeHost(targetHost);

    try {
      const cnames = await dns
        .resolveCname(linkHostname)
        .then((records) => records.map(normalizeHost))
        .catch(() => [] as string[]);

      if (cnames.includes(normalizedTarget)) {
        return {
          isVerified: true,
          message: `Verified CNAME ${linkHostname} -> ${normalizedTarget}`,
        };
      }

      const [linkIps, targetIps] = await Promise.all([
        this.resolveAllIps(linkHostname),
        this.resolveAllIps(normalizedTarget),
      ]);

      if (
        linkIps.length > 0 &&
        targetIps.length > 0 &&
        linkIps.some((ip) => targetIps.includes(ip))
      ) {
        return {
          isVerified: true,
          message: `Verified ${linkHostname} resolves to ${normalizedTarget}`,
        };
      }

      if (cnames.length === 0 && linkIps.length === 0) {
        return {
          isVerified: false,
          message: `No DNS record found for ${linkHostname}. Add a CNAME pointing to ${normalizedTarget}.`,
        };
      }

      const found = [...cnames, ...linkIps].join(', ');

      return {
        isVerified: false,
        message: `${linkHostname} currently points to ${found}, expected ${normalizedTarget}.`,
      };
    } catch {
      return {
        isVerified: false,
        message: `Could not verify DNS for ${linkHostname}. Add a CNAME pointing to ${normalizedTarget}.`,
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
      linkHostname:
        row?.unsubscribeHostname ??
        `${RECIPIENT_LINKS_HOSTNAME_PREFIX}.${domain}`,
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
