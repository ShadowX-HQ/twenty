import { isNonEmptyString } from '@sniptt/guards';
import { type Email as ParsedEmail } from 'postal-mime';
import { isDefined } from 'twenty-shared/utils';

import {
  type DeliveryStatusReport,
  type DeliveryStatusReportRecipient,
} from 'src/modules/messaging/message-import-manager/types/delivery-status-report.type';

const DELIVERY_STATUS_MIME_TYPES = [
  'message/delivery-status',
  'message/global-delivery-status',
];

const ORIGINAL_HEADERS_MIME_TYPES = [
  'text/rfc822-headers',
  'message/rfc822',
  'message/global',
  'message/global-headers',
];

type ParsedAttachment = ParsedEmail['attachments'][number];

const readAttachmentText = (attachment: ParsedAttachment): string =>
  typeof attachment.content === 'string'
    ? attachment.content
    : new TextDecoder().decode(attachment.content);

const findAttachmentText = (
  parsedEmail: ParsedEmail,
  mimeTypes: string[],
): string | null => {
  const attachment = parsedEmail.attachments.find((candidate) =>
    mimeTypes.includes(candidate.mimeType.toLowerCase()),
  );

  return isDefined(attachment) ? readAttachmentText(attachment) : null;
};

const parseFieldBlock = (block: string): Map<string, string> => {
  const fields = new Map<string, string>();
  let currentName: string | null = null;

  for (const line of block.split('\n')) {
    if (/^[ \t]/.test(line) && isDefined(currentName)) {
      fields.set(currentName, `${fields.get(currentName)} ${line.trim()}`);
      continue;
    }

    const separatorIndex = line.indexOf(':');

    if (separatorIndex <= 0) {
      currentName = null;
      continue;
    }

    const name = line.slice(0, separatorIndex).trim().toLowerCase();

    currentName = fields.has(name) ? null : name;

    if (isDefined(currentName)) {
      fields.set(currentName, line.slice(separatorIndex + 1).trim());
    }
  }

  return fields;
};

const splitFieldBlocks = (text: string): Map<string, string>[] =>
  text
    .replace(/\r\n?/g, '\n')
    .split(/\n[ \t]*\n/)
    .filter((block) => block.trim().length > 0)
    .map(parseFieldBlock);

// Address and diagnostic fields are "type; value", for example "rfc822; a@b.c".
const stripTypePrefix = (value: string): string => {
  const separatorIndex = value.indexOf(';');

  return separatorIndex === -1
    ? value.trim()
    : value.slice(separatorIndex + 1).trim();
};

const decodeXText = (value: string): string =>
  value.replace(/\+([0-9A-Fa-f]{2})/g, (_, hex: string) =>
    String.fromCharCode(parseInt(hex, 16)),
  );

const extractOriginalMessageId = (
  headersText: string | null,
): string | null => {
  if (!isNonEmptyString(headersText)) {
    return null;
  }

  const headerSection = headersText.replace(/\r\n?/g, '\n').split(/\n\n/)[0];
  const messageId = parseFieldBlock(headerSection).get('message-id');
  const match = messageId?.match(/<[^<>\s]+>/);

  return match?.[0] ?? null;
};

const toRecipient = (
  fields: Map<string, string>,
): DeliveryStatusReportRecipient | null => {
  const finalRecipient = fields.get('final-recipient');
  const action = fields.get('action');
  const status = fields.get('status')?.split(/\s+/)[0];

  if (
    !isNonEmptyString(finalRecipient) ||
    !isNonEmptyString(action) ||
    !isNonEmptyString(status)
  ) {
    return null;
  }

  const diagnosticCode = fields.get('diagnostic-code');

  return {
    finalRecipient: stripTypePrefix(finalRecipient).toLowerCase(),
    action: action.toLowerCase(),
    status,
    diagnosticCode: isNonEmptyString(diagnosticCode)
      ? stripTypePrefix(diagnosticCode)
      : null,
  };
};

export const parseDeliveryStatusReport: (
  parsedEmail: ParsedEmail,
) => DeliveryStatusReport | null = (parsedEmail) => {
  const contentType = parsedEmail.headers.find(
    ({ key }) => key === 'content-type',
  )?.value;

  // An ordinary message can contain a forwarded report as an attachment.
  if (!contentType || !/^multipart\/report\s*;/i.test(contentType)) {
    return null;
  }

  const returnPath = parsedEmail.headers.find(
    ({ key }) => key === 'return-path',
  )?.value;

  // A DSN uses a null reverse path to prevent bounce loops.
  if (isNonEmptyString(returnPath) && returnPath.trim() !== '<>') {
    return null;
  }

  const statusText = findAttachmentText(
    parsedEmail,
    DELIVERY_STATUS_MIME_TYPES,
  );

  if (!isNonEmptyString(statusText)) {
    return null;
  }

  const [messageFields, ...recipientBlocks] = splitFieldBlocks(statusText);

  if (!isDefined(messageFields)) {
    return null;
  }

  const recipients = recipientBlocks.map(toRecipient).filter(isDefined);

  if (recipients.length === 0) {
    return null;
  }

  const originalEnvelopeId = messageFields.get('original-envelope-id');

  return {
    originalEnvelopeId: isNonEmptyString(originalEnvelopeId)
      ? decodeXText(originalEnvelopeId)
      : null,
    originalMessageId: extractOriginalMessageId(
      findAttachmentText(parsedEmail, ORIGINAL_HEADERS_MIME_TYPES),
    ),
    recipients,
  };
};
