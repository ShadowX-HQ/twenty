import {
  EmailingDomainDriverException,
  EmailingDomainDriverExceptionCode,
} from 'src/engine/core-modules/emailing-domain/drivers/exceptions/emailing-domain-driver.exception';
import { WorkspaceSmtpEmailingDomainDriver } from 'src/engine/core-modules/emailing-domain/drivers/smtp/services/workspace-smtp-emailing-domain-driver.service';
import { type EmailingLinkDomainService } from 'src/engine/core-modules/emailing-domain/services/emailing-link-domain.service';
import { type UnsubscribeContentService } from 'src/engine/core-modules/emailing-domain/services/unsubscribe-content.service';
import { type SmtpClientProvider } from 'src/modules/messaging/message-import-manager/drivers/smtp/providers/smtp-client.provider';

describe('WorkspaceSmtpEmailingDomainDriver', () => {
  const sendMail = jest.fn();
  const close = jest.fn();
  const getClient = jest.fn();
  const addTo = jest.fn((email) => email);
  const addToBatch = jest.fn((batch) => batch);
  const resolveUnsubscribeBaseUrl = jest.fn();

  const driver = new WorkspaceSmtpEmailingDomainDriver(
    { getClient } as unknown as SmtpClientProvider,
    { addTo, addToBatch } as unknown as UnsubscribeContentService,
    { resolveUnsubscribeBaseUrl } as unknown as EmailingLinkDomainService,
  );

  beforeEach(() => {
    jest.useRealTimers();
    jest.clearAllMocks();
    resolveUnsubscribeBaseUrl.mockResolvedValue(
      'https://unsubscribe.example.com',
    );
    getClient.mockResolvedValue({ sendMail, close });
    sendMail.mockResolvedValue({ messageId: '<smtp-msg-1@example.com>' });
  });

  describe('sendEmail', () => {
    it('sends an email using the workspace channel SMTP client and closes the transporter', async () => {
      const result = await driver.sendEmail({
        workspaceId: 'ws-1',
        domain: 'example.com',
        connectedAccountId: 'acc-1',
        sendKind: 'MARKETING',
        from: 'Support <support@example.com>',
        to: ['alice@customer.com'],
        replyTo: ['support@example.com'],
        subject: 'Hello',
        text: 'Plain body',
        html: '<p>HTML body</p>',
      });

      expect(resolveUnsubscribeBaseUrl).toHaveBeenCalledWith({
        workspaceId: 'ws-1',
        senderDomain: 'example.com',
      });
      expect(addTo).toHaveBeenCalledWith(
        expect.objectContaining({ connectedAccountId: 'acc-1' }),
        'https://unsubscribe.example.com',
      );
      expect(getClient).toHaveBeenCalledWith('acc-1');
      expect(sendMail).toHaveBeenCalledWith(
        expect.objectContaining({
          from: 'Support <support@example.com>',
          to: ['alice@customer.com'],
          raw: expect.any(Buffer),
        }),
      );
      expect(close).toHaveBeenCalledTimes(1);
      expect(result.deliveredRecipients).toEqual({
        to: ['alice@customer.com'],
        cc: [],
        bcc: [],
      });
      expect(result.headerMessageId).toBeTruthy();
    });

    it('asks the server for delivery reports tagged with the envelope id when one is given', async () => {
      const result = await driver.sendEmail({
        workspaceId: 'ws-1',
        domain: 'example.com',
        connectedAccountId: 'acc-1',
        sendKind: 'MARKETING',
        from: 'support@example.com',
        to: ['alice@customer.com'],
        subject: 'Hello',
        text: 'Body',
        deliveryReportEnvelopeId: 'delivery-1',
      });
      expect(result.headerMessageId).toMatch(
        /^<dsn\.[a-f0-9-]+@example\.com>$/,
      );

      expect(sendMail).toHaveBeenCalledWith(
        expect.objectContaining({
          dsn: {
            id: 'delivery-1',
            return: 'headers',
            notify: ['SUCCESS', 'FAILURE', 'DELAY'],
          },
        }),
      );
    });

    it('requests no delivery reports without an envelope id', async () => {
      await driver.sendEmail({
        workspaceId: 'ws-1',
        domain: 'example.com',
        connectedAccountId: 'acc-1',
        sendKind: 'TRANSACTIONAL',
        from: 'support@example.com',
        to: ['alice@customer.com'],
        subject: 'Hello',
        text: 'Body',
      });

      expect(sendMail).toHaveBeenCalledWith(
        expect.objectContaining({ dsn: undefined }),
      );
    });

    it('maps SMTP auth failures to CONFIGURATION_ERROR and still closes transporter', async () => {
      sendMail.mockRejectedValueOnce(
        Object.assign(new Error('Invalid login'), {
          code: 'EAUTH',
          responseCode: 535,
        }),
      );

      await expect(
        driver.sendEmail({
          workspaceId: 'ws-1',
          domain: 'example.com',
          connectedAccountId: 'acc-1',
          sendKind: 'TRANSACTIONAL',
          from: 'support@example.com',
          to: ['alice@customer.com'],
          subject: 'Hi',
          text: 'Body',
        }),
      ).rejects.toMatchObject({
        code: EmailingDomainDriverExceptionCode.CONFIGURATION_ERROR,
      });

      expect(close).toHaveBeenCalledTimes(1);
    });

    it('maps SMTP 4xx / connection errors to TEMPORARY_ERROR', async () => {
      sendMail.mockRejectedValueOnce(
        Object.assign(new Error('Try again later'), {
          responseCode: 421,
        }),
      );

      await expect(
        driver.sendEmail({
          workspaceId: 'ws-1',
          domain: 'example.com',
          connectedAccountId: 'acc-1',
          sendKind: 'TRANSACTIONAL',
          from: 'support@example.com',
          to: ['alice@customer.com'],
          subject: 'Hi',
          text: 'Body',
        }),
      ).rejects.toMatchObject({
        code: EmailingDomainDriverExceptionCode.TEMPORARY_ERROR,
      });
    });

    it('throws CONFIGURATION_ERROR when SMTP client cannot be initialized', async () => {
      getClient.mockRejectedValueOnce(new Error('Missing SMTP credentials'));

      await expect(
        driver.sendEmail({
          workspaceId: 'ws-1',
          domain: 'example.com',
          connectedAccountId: 'acc-1',
          sendKind: 'TRANSACTIONAL',
          from: 'support@example.com',
          to: ['alice@customer.com'],
          subject: 'Hi',
          text: 'Body',
        }),
      ).rejects.toBeInstanceOf(EmailingDomainDriverException);
    });
  });

  describe('sendEmailBatch', () => {
    it('renders per-recipient replacements and isolates per-recipient SMTP errors', async () => {
      sendMail
        .mockResolvedValueOnce({ messageId: '<ok-1@example.com>' })
        .mockRejectedValueOnce(new Error('550 Mailbox unavailable'));

      const result = await driver.sendEmailBatch({
        workspaceId: 'ws-1',
        domain: 'example.com',
        connectedAccountId: 'acc-1',
        sendKind: 'MARKETING',
        from: 'Team <team@example.com>',
        replyTo: ['team@example.com'],
        template: {
          subject: 'Hello {{firstName}}',
          text: 'Hi {{firstName}}',
          html: '<p>Hi {{firstName}}</p>',
        },
        recipients: [
          {
            email: 'ok@customer.com',
            replacements: { firstName: 'Alice' },
          },
          {
            email: 'bad@customer.com',
            replacements: { firstName: 'Bob' },
          },
        ],
      });

      expect(getClient).toHaveBeenCalledTimes(1);
      expect(sendMail).toHaveBeenCalledTimes(2);
      expect(close).toHaveBeenCalledTimes(1);

      expect(result.entries).toHaveLength(2);
      expect(result.entries[0]).toMatchObject({
        recipientIndex: 0,
        errorMessage: null,
      });
      expect(result.entries[0].messageId).toBeTruthy();
      expect(result.entries[1]).toEqual({
        recipientIndex: 1,
        messageId: null,
        headerMessageId: null,
        errorMessage: '550 Mailbox unavailable',
      });
    });
  });
});
