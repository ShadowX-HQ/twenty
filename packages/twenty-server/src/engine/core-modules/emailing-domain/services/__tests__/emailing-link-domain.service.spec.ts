import { promises as dns } from 'node:dns';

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

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('merges connected account domains with stored rows using fixed track and unsubscribe hostnames', async () => {
    findDomains.mockResolvedValue([
      {
        workspaceId: 'ws-1',
        domain: 'brand-a.com',
        unsubscribeHostname: 'legacy.brand-a.com',
        unsubscribeHostnameStatus: UnsubscribeHostnameStatus.ACTIVE,
        verifiedAt: new Date('2026-12-20T00:00:00.000Z'),
      },
    ]);

    const result = await service.listLinkDomains('ws-1');

    expect(result).toEqual([
      {
        domain: 'brand-a.com',
        trackingHostname: 'track.brand-a.com',
        unsubscribeHostname: 'unsubscribe.brand-a.com',
        status: UnsubscribeHostnameStatus.ACTIVE,
        dnsTargetHost: 'crm.main.app',
        verifiedAt: '2026-12-20T00:00:00.000Z',
        mailboxCount: 2,
      },
      {
        domain: 'brand-b.com',
        trackingHostname: 'track.brand-b.com',
        unsubscribeHostname: 'unsubscribe.brand-b.com',
        status: UnsubscribeHostnameStatus.PENDING,
        dnsTargetHost: 'crm.main.app',
        verifiedAt: null,
        mailboxCount: 1,
      },
    ]);
  });

  it('resolves separate tracking and unsubscribe base URLs when active and falls back to SERVER_URL otherwise', async () => {
    existsDomain.mockResolvedValueOnce(true);

    await expect(
      service.resolveTrackingBaseUrl({
        workspaceId: 'ws-1',
        senderDomain: 'brand-a.com',
      }),
    ).resolves.toBe('https://track.brand-a.com');

    existsDomain.mockResolvedValueOnce(true);

    await expect(
      service.resolveUnsubscribeBaseUrl({
        workspaceId: 'ws-1',
        senderDomain: 'brand-a.com',
      }),
    ).resolves.toBe('https://unsubscribe.brand-a.com');

    existsDomain.mockResolvedValueOnce(false);

    await expect(
      service.resolveTrackingBaseUrl({
        workspaceId: 'ws-1',
        senderDomain: 'brand-b.com',
      }),
    ).resolves.toBe('https://crm.main.app');

    existsDomain.mockResolvedValueOnce(false);

    await expect(
      service.resolveUnsubscribeBaseUrl({
        workspaceId: 'ws-1',
        senderDomain: 'brand-b.com',
      }),
    ).resolves.toBe('https://crm.main.app');
  });

  it('rejects verifying a domain owned by another workspace', async () => {
    findOneDomain.mockResolvedValueOnce({
      workspaceId: 'ws-other',
      domain: 'brand-a.com',
    });

    await expect(
      service.verifyLinkDomain({
        workspaceId: 'ws-1',
        domain: 'brand-a.com',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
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

  it('marks domain ACTIVE only when both track and unsubscribe hostnames verify', async () => {
    jest.spyOn(dns, 'resolveCname').mockResolvedValue(['crm.main.app']);

    const verified = await service.verifyLinkDomain({
      workspaceId: 'ws-1',
      domain: 'brand-a.com',
    });

    expect(verified.isVerified).toBe(true);
    expect(verified.linkDomain.status).toBe(UnsubscribeHostnameStatus.ACTIVE);
    expect(verified.linkDomain.trackingHostname).toBe('track.brand-a.com');
    expect(verified.linkDomain.unsubscribeHostname).toBe(
      'unsubscribe.brand-a.com',
    );
    expect(verified.message).toBe(
      'Verified track.brand-a.com and unsubscribe.brand-a.com -> crm.main.app',
    );
  });

  it('marks domain FAILED when either track or unsubscribe DNS check fails', async () => {
    jest.spyOn(dns, 'resolveCname').mockImplementation(async (hostname) => {
      if (hostname === 'track.brand-a.com') {
        return ['crm.main.app'];
      }

      return [];
    });
    jest.spyOn(dns, 'resolve4').mockResolvedValue([]);
    jest.spyOn(dns, 'resolve6').mockResolvedValue([]);

    const result = await service.verifyLinkDomain({
      workspaceId: 'ws-1',
      domain: 'brand-a.com',
    });

    expect(result.isVerified).toBe(false);
    expect(result.linkDomain.status).toBe(UnsubscribeHostnameStatus.FAILED);
    expect(result.message).toContain('unsubscribe.brand-a.com');
  });

  it('checks only track.<domain> and unsubscribe.<domain> in PENDING or ACTIVE status', async () => {
    existsDomain.mockResolvedValueOnce(true);

    await expect(
      service.isKnownLinkHostname('track.brand-a.com'),
    ).resolves.toBe(true);

    expect(existsDomain.mock.calls[0][0].where.domain).toBe('brand-a.com');
    expect(
      existsDomain.mock.calls[0][0].where.unsubscribeHostnameStatus.value,
    ).toEqual([
      UnsubscribeHostnameStatus.PENDING,
      UnsubscribeHostnameStatus.ACTIVE,
    ]);

    existsDomain.mockResolvedValueOnce(true);

    await expect(
      service.isKnownLinkHostname('unsubscribe.brand-a.com'),
    ).resolves.toBe(true);

    await expect(
      service.isKnownLinkHostname('links.brand-a.com'),
    ).resolves.toBe(false);
    await expect(service.isKnownLinkHostname('brand-a.com')).resolves.toBe(
      false,
    );
    expect(existsDomain).toHaveBeenCalledTimes(2);
  });
});
