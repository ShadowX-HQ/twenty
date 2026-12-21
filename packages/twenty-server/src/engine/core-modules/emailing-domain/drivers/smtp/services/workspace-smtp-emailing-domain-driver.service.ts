import { Injectable, Logger } from '@nestjs/common';

import { isNonEmptyString } from '@sniptt/guards';
import MailComposer from 'nodemailer/lib/mail-composer';
import { isDefined } from 'twenty-shared/utils';

import {
  EmailingDomainDriverException,
  EmailingDomainDriverExceptionCode,
} from 'src/engine/core-modules/emailing-domain/drivers/exceptions/emailing-domain-driver.exception';
import { type EmailingDomainDriverInterface } from 'src/engine/core-modules/emailing-domain/drivers/interfaces/emailing-domain-driver.interface';
import { type EmailingDomainHeader } from 'src/engine/core-modules/emailing-domain/drivers/types/emailing-domain-header.type';
import { type EmailingDomainSendEmailBatchRequest } from 'src/engine/core-modules/emailing-domain/drivers/types/emailing-domain-send-email-batch-request.type';
import { type EmailingDomainSendEmailBatchResult } from 'src/engine/core-modules/emailing-domain/drivers/types/emailing-domain-send-email-batch-result.type';
import { type EmailingDomainSendEmailRequest } from 'src/engine/core-modules/emailing-domain/drivers/types/emailing-domain-send-email-input.type';
import { type EmailingDomainSendEmailResult } from 'src/engine/core-modules/emailing-domain/drivers/types/emailing-domain-send-email-result.type';
import { EmailingLinkDomainService } from 'src/engine/core-modules/emailing-domain/services/emailing-link-domain.service';
import { UnsubscribeContentService } from 'src/engine/core-modules/emailing-domain/services/unsubscribe-content.service';
import { applyReplacementTags } from 'src/engine/core-modules/emailing-domain/utils/apply-replacement-tags.util';
import { SmtpClientProvider } from 'src/modules/messaging/message-import-manager/drivers/smtp/providers/smtp-client.provider';
import { buildDeliveryReportRequest } from 'src/engine/core-modules/emailing-domain/drivers/smtp/utils/build-delivery-report-request.util';
import { extractMessageIdFromBuffer } from 'src/modules/messaging/message-outbound-manager/utils/extract-message-id-from-buffer.util';

@Injectable()
export class WorkspaceSmtpEmailingDomainDriver implements EmailingDomainDriverInterface {
  private readonly logger = new Logger(WorkspaceSmtpEmailingDomainDriver.name);

  constructor(
    private readonly smtpClientProvider: SmtpClientProvider,
    private readonly unsubscribeContentService: UnsubscribeContentService,
    private readonly emailingLinkDomainService: EmailingLinkDomainService,
  ) {}

  async sendEmail(
    input: EmailingDomainSendEmailRequest,
  ): Promise<EmailingDomainSendEmailResult> {
    const unsubscribeBaseUrl =
      await this.emailingLinkDomainService.resolveRecipientLinksBaseUrl({
        workspaceId: input.workspaceId,
        senderDomain: input.domain,
      });
    const emailToSend = this.unsubscribeContentService.addTo(
      input,
      unsubscribeBaseUrl,
    );

    const transporter = await this.getSmtpClientOrThrow(
      input.connectedAccountId,
    );

    try {
      const reportRequest = buildDeliveryReportRequest(
        input.deliveryReportEnvelopeId,
        input.domain,
      );
      const rawMessage = await this.compileRawMessage({
        messageId: reportRequest.messageId,
        from: emailToSend.from,
        to: emailToSend.to,
        cc: emailToSend.cc,
        bcc: emailToSend.bcc,
        replyTo: emailToSend.replyTo,
        subject: emailToSend.subject,
        text: emailToSend.text,
        html: emailToSend.html,
        attachments: emailToSend.attachments,
        headers: emailToSend.headers,
      });

      const info = await transporter.sendMail({
        from: emailToSend.from,
        to: emailToSend.to,
        cc: emailToSend.cc,
        bcc: emailToSend.bcc,
        raw: rawMessage,
        dsn: reportRequest.dsn,
      });

      const extractedMessageId = extractMessageIdFromBuffer(rawMessage);
      const headerMessageId = isNonEmptyString(extractedMessageId)
        ? extractedMessageId
        : isNonEmptyString(info?.messageId)
          ? info.messageId
          : null;
      const messageId = headerMessageId ?? info?.messageId ?? '';

      return {
        messageId,
        headerMessageId,
        deliveredRecipients: {
          to: emailToSend.to,
          cc: emailToSend.cc ?? [],
          bcc: emailToSend.bcc ?? [],
        },
      };
    } catch (error) {
      throw this.mapSmtpError(error, input.connectedAccountId);
    } finally {
      transporter.close();
    }
  }

  async sendEmailBatch(
    input: EmailingDomainSendEmailBatchRequest,
  ): Promise<EmailingDomainSendEmailBatchResult> {
    const unsubscribeBaseUrl =
      await this.emailingLinkDomainService.resolveRecipientLinksBaseUrl({
        workspaceId: input.workspaceId,
        senderDomain: input.domain,
      });
    const batchToSend = this.unsubscribeContentService.addToBatch(
      input,
      unsubscribeBaseUrl,
    );

    const transporter = await this.getSmtpClientOrThrow(
      input.connectedAccountId,
    );

    const entries: EmailingDomainSendEmailBatchResult['entries'] = [];

    try {
      for (let index = 0; index < batchToSend.recipients.length; index++) {
        const recipient = batchToSend.recipients[index];

        try {
          const subject = applyReplacementTags(
            batchToSend.template.subject,
            recipient.replacements,
          );
          const text = applyReplacementTags(
            batchToSend.template.text,
            recipient.replacements,
          );
          const html = isNonEmptyString(batchToSend.template.html)
            ? applyReplacementTags(
                batchToSend.template.html,
                recipient.replacements,
              )
            : undefined;

          const rawMessage = await this.compileRawMessage({
            from: batchToSend.from,
            to: [recipient.email],
            replyTo: batchToSend.replyTo,
            subject,
            text,
            html,
            headers: recipient.headers,
          });

          const info = await transporter.sendMail({
            from: batchToSend.from,
            to: [recipient.email],
            raw: rawMessage,
          });

          const extractedMessageId = extractMessageIdFromBuffer(rawMessage);
          const headerMessageId = isNonEmptyString(extractedMessageId)
            ? extractedMessageId
            : isNonEmptyString(info?.messageId)
              ? info.messageId
              : null;
          const messageId = headerMessageId ?? info?.messageId ?? null;

          entries.push({
            recipientIndex: index,
            messageId,
            headerMessageId,
            errorMessage: null,
          });
        } catch (error) {
          const mappedError = this.mapSmtpError(
            error,
            input.connectedAccountId,
          );
          const hasAnySucceeded = entries.some((entry) =>
            isNonEmptyString(entry.messageId),
          );

          // If a transient SMTP/connection error strikes before any message in the batch succeeded,
          // rethrow so the campaign worker requeues the whole batch instead of permanently failing recipients.
          if (
            !hasAnySucceeded &&
            mappedError.code ===
              EmailingDomainDriverExceptionCode.TEMPORARY_ERROR
          ) {
            throw mappedError;
          }

          const errorMessage =
            error instanceof Error ? error.message : String(error);

          this.logger.warn(
            `Workspace SMTP batch send failed for recipient index ${index} on connected account ${input.connectedAccountId}: ${errorMessage}`,
          );

          entries.push({
            recipientIndex: index,
            messageId: null,
            headerMessageId: null,
            errorMessage,
          });
        }
      }
    } finally {
      transporter.close();
    }

    return { entries };
  }

  private async getSmtpClientOrThrow(connectedAccountId: string) {
    try {
      return await this.smtpClientProvider.getClient(connectedAccountId);
    } catch (error) {
      const err = error as { code?: string; message?: string };
      const isTransientDnsOrNetwork =
        err?.code === 'EAI_AGAIN' ||
        err?.code === 'ETIMEDOUT' ||
        err?.code === 'ECONNRESET' ||
        err?.code === 'ECONNECTION' ||
        err?.code === 'ESOCKET';

      throw new EmailingDomainDriverException(
        `Unable to initialize workspace SMTP client for connected account ${connectedAccountId}: ${error instanceof Error ? error.message : String(error)}`,
        isTransientDnsOrNetwork
          ? EmailingDomainDriverExceptionCode.TEMPORARY_ERROR
          : EmailingDomainDriverExceptionCode.CONFIGURATION_ERROR,
      );
    }
  }

  private mapSmtpError(
    error: unknown,
    connectedAccountId: string,
  ): EmailingDomainDriverException {
    if (error instanceof EmailingDomainDriverException) {
      return error;
    }

    const err = error as {
      code?: string;
      responseCode?: number;
      message?: string;
    };
    const message = err?.message ?? String(error);

    if (
      err?.code === 'EAUTH' ||
      err?.responseCode === 535 ||
      err?.responseCode === 534
    ) {
      return new EmailingDomainDriverException(
        `SMTP authentication failed for connected account ${connectedAccountId}: ${message}`,
        EmailingDomainDriverExceptionCode.CONFIGURATION_ERROR,
      );
    }

    if (
      err?.code === 'ETIMEDOUT' ||
      err?.code === 'ECONNECTION' ||
      err?.code === 'ESOCKET' ||
      (isDefined(err?.responseCode) &&
        err.responseCode >= 400 &&
        err.responseCode < 500)
    ) {
      return new EmailingDomainDriverException(
        `Temporary SMTP error for connected account ${connectedAccountId}: ${message}`,
        EmailingDomainDriverExceptionCode.TEMPORARY_ERROR,
      );
    }

    return new EmailingDomainDriverException(
      `SMTP send failed for connected account ${connectedAccountId}: ${message}`,
      EmailingDomainDriverExceptionCode.UNKNOWN,
    );
  }

  private async compileRawMessage({
    messageId,
    from,
    to,
    cc,
    bcc,
    replyTo,
    subject,
    text,
    html,
    attachments,
    headers,
  }: {
    messageId?: string;
    from: string;
    to: string[];
    cc?: string[];
    bcc?: string[];
    replyTo?: string[];
    subject: string;
    text: string;
    html?: string;
    attachments?: EmailingDomainSendEmailRequest['attachments'];
    headers?: EmailingDomainHeader[];
  }): Promise<Buffer> {
    const mailHeaders: Record<string, string> = {};

    if (isDefined(headers)) {
      for (const header of headers) {
        mailHeaders[header.name] = header.value;
      }
    }

    const composer = new MailComposer({
      messageId,
      from,
      to,
      ...(cc && cc.length > 0 ? { cc } : {}),
      ...(bcc && bcc.length > 0 ? { bcc } : {}),
      ...(replyTo && replyTo.length > 0 ? { replyTo } : {}),
      subject,
      text,
      ...(isNonEmptyString(html) ? { html } : {}),
      ...(attachments && attachments.length > 0
        ? {
            attachments: attachments.map((attachment) => ({
              filename: attachment.filename,
              content: attachment.content,
              contentType: attachment.contentType,
            })),
          }
        : {}),
      ...(Object.keys(mailHeaders).length > 0 ? { headers: mailHeaders } : {}),
    });

    return composer.compile().build();
  }
}
