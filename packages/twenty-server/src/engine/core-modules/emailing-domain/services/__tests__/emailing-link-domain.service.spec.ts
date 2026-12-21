import { BadRequestException, ConflictException } from '@nestjs/common';

import { type Repository } from 'typeorm';

import { UnsubscribeHostnameStatus } from 'src/engine/core-modules/emailing-domain/drivers/types/unsubscribe-hostname-status.type';
import { type EmailingDomainEntity } from 'src/engine/core-modules/emailing-domain/emailing-domain.entity';
import { EmailingLinkDomainService } from 'src/engine/core-modules/emailing-domain/services/emailing-link-domain.service';
import { type TwentyConfigService } from 'src/engine/core-modules/twenty-config/twenty-config.service';
import { type ConnectedAccountEntity } from 'src/engine/metadata-modules/connected-account/entities/connected-account.entity';

describe('EmailingLinkDomainService', () => {
  const findDomains = jest.fn();
  const findOneDomain = jest.fn();
  const saveDomain = jest.fn();
  const createDomain = jest.fn((data) => data);
  const existsDomain = jest.fn();
  const findAccounts = jest.fn();
  const getConfig = jest.fn();

  const service = new EmailingLinkDomainService(
    {
      find: findDomains,
      findOne: findOneDomain,
      save: saveDomain,
      create: createDomain,
      exists: existsDomain,
    } as unknown as Repository<EmailingDomainEntity>,
    { find: findAccounts } as unknown as Repository<ConnectedAccountEntity>,
    { get: getConfig } as unknown as TwentyConfigService,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    getConfig.mockReturnValue('https://crm.main.app');
    findAccounts.mockResolvedValue([
      { id: '1', handle: 'alice@brand-a.com', provider: 'email_group' },
      { id: '2', handle: 'bob@brand-a.com', provider: 'email_group' },
      { id: '3', handle: 'carol@brand-b.com', provider: 'email_group' },
    ]);
    findDomains.mockResolvedValue([]);
    findOneDomain.mockResolvedValue(null);
    saveDomain.mockImplementation(async (row) => row);
    existsDomain.mockResolvedValue(false);
  });

  it('merges connected account domains with stored emailingDomain rows and defaults to links.<domain>', async () => {
    findDomains.mockResolvedValue([
      {
        workspaceId: 'ws-1',
        domain: 'brand-a.com',
        unsubscribeHostname: 'track.brand-a.com',
        unsubscribeHostnameStatus: UnsubscribeHostnameStatus.ACTIVE,
        verifiedAt: new Date('2026-12-20T00:00:00.000Z'),
      },
    ]);

    const result = await service.listLinkDomains('ws-1');

    expect(result).toEqual([
      {
        domain: 'brand-a.com',
        linkHostname: 'track.brand-a.com',
        status: UnsubscribeHostnameStatus.ACTIVE,
        dnsTargetHost: 'crm.main.app',
        verifiedAt: '2026-12-20T00:00:00.000Z',
        mailboxCount: 2,
      },
      {
        domain: 'brand-b.com',
        linkHostname: 'links.brand-b.com',
        status: UnsubscribeHostnameStatus.PENDING,
        dnsTargetHost: 'crm.main.app',
        verifiedAt: null,
        mailboxCount: 1,
      },
    ]);
  });

  it('resolves active sender link hostnames and falls back to SERVER_URL otherwise', async () => {
    findOneDomain.mockResolvedValueOnce({
      unsubscribeHostname: 'links.brand-a.com',
      unsubscribeHostnameStatus: UnsubscribeHostnameStatus.ACTIVE,
    });

    await expect(
      service.resolveRecipientLinksBaseUrl({
        workspaceId: 'ws-1',
        senderDomain: 'brand-a.com',
      }),
    ).resolves.toBe('https://links.brand-a.com');

    findOneDomain.mockResolvedValueOnce({
      unsubscribeHostname: 'links.brand-b.com',
      unsubscribeHostnameStatus: UnsubscribeHostnameStatus.PENDING,
    });

    await expect(
      service.resolveRecipientLinksBaseUrl({
        workspaceId: 'ws-1',
        senderDomain: 'brand-b.com',
      }),
    ).resolves.toBe('https://crm.main.app');
  });

  it('rejects hostnames that are not subdomains of the sender domain', async () => {
    await expect(
      service.updateLinkDomain({
        workspaceId: 'ws-1',
        domain: 'brand-a.com',
        linkHostname: 'links.other.com',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects updating a domain owned by another workspace', async () => {
    findOneDomain.mockResolvedValueOnce({
      workspaceId: 'ws-other',
      domain: 'brand-a.com',
    });

    await expect(
      service.updateLinkDomain({
        workspaceId: 'ws-1',
        domain: 'brand-a.com',
        linkHostname: 'links.brand-a.com',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('resets status to PENDING when the link hostname changes', async () => {
    findOneDomain
      .mockResolvedValueOnce({
        workspaceId: 'ws-1',
        domain: 'brand-a.com',
        unsubscribeHostname: 'links.brand-a.com',
        unsubscribeHostnameStatus: UnsubscribeHostnameStatus.ACTIVE,
        verifiedAt: new Date('2026-12-20T00:00:00.000Z'),
      })
      .mockResolvedValueOnce(null);

    const updated = await service.updateLinkDomain({
      workspaceId: 'ws-1',
      domain: 'brand-a.com',
      linkHostname: 'track.brand-a.com',
    });

    expect(updated.status).toBe(UnsubscribeHostnameStatus.PENDING);
    expect(updated.verifiedAt).toBeNull();
    expect(updated.linkHostname).toBe('track.brand-a.com');
  });

  it('rejects updating a domain with no connected mailbox in the workspace', async () => {
    await expect(
      service.updateLinkDomain({
        workspaceId: 'ws-1',
        domain: 'unowned.com',
        linkHostname: 'links.unowned.com',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(saveDomain).not.toHaveBeenCalled();
  });

  it('rejects verifying a domain with no connected mailbox in the workspace', async () => {
    await expect(
      service.verifyLinkDomain({
        workspaceId: 'ws-1',
        domain: 'unowned.com',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(saveDomain).not.toHaveBeenCalled();
  });

  it('checks only PENDING and ACTIVE statuses in isKnownLinkHostname', async () => {
    existsDomain.mockResolvedValueOnce(true);

    await expect(
      service.isKnownLinkHostname('links.brand-a.com'),
    ).resolves.toBe(true);

    const where = existsDomain.mock.calls[0][0].where;

    expect(where.unsubscribeHostname).toBe('links.brand-a.com');
    expect(where.unsubscribeHostnameStatus.value).toEqual([
      UnsubscribeHostnameStatus.PENDING,
      UnsubscribeHostnameStatus.ACTIVE,
    ]);
  });
});
