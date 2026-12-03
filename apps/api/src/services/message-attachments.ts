import type { FileRecord, Prisma } from '@prisma/client';
import {
  MESSAGE_ATTACHMENTS_TOTAL_MAX_BYTES,
  MESSAGE_MAX_ATTACHMENTS,
  type MessageAttachmentDto,
} from '@tsm/shared';
import { AppError } from '../lib/errors';
import { logger } from '../lib/logger';
import { prisma } from '../lib/prisma';
import { downloadObject, objectPath, removeObject, signedUrl, sniffMimeType, uploadObject } from './storage';

/**
 * Files sent with a Communication message. Each is uploaded while the message is being
 * written and kept as a file record with no owner yet; sending the message claims it.
 * Uploads that were never sent are removed by the daily clean-up.
 */

export const MESSAGE_ATTACHMENT_CATEGORY = 'message-attachment';
const OWNER_TYPE = 'message';
const DAY_MS = 24 * 60 * 60_000;

const OFFICE_TYPES: Record<string, { zip: boolean; mime: string }> = {
  docx: { zip: true, mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
  xlsx: { zip: true, mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
  pptx: { zip: true, mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' },
  doc: { zip: false, mime: 'application/msword' },
  xls: { zip: false, mime: 'application/vnd.ms-excel' },
  ppt: { zip: false, mime: 'application/vnd.ms-powerpoint' },
};
const ZIP = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
const OLE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);

const UNSUPPORTED = 'Attach a PDF, an image (PNG, JPEG or WebP), or a Word, Excel or PowerPoint file.';

/**
 * The file's type, read from its contents rather than trusted from its name: a PDF or
 * image by its signature, an Office file by its container format and its extension.
 */
export function attachmentType(buf: Buffer, filename: string): string | null {
  const sniffed = sniffMimeType(buf);
  if (sniffed) return sniffed;
  const office = OFFICE_TYPES[filename.split('.').pop()?.toLowerCase() ?? ''];
  if (!office) return null;
  const signature = office.zip ? ZIP : OLE;
  return buf.length >= signature.length && buf.subarray(0, signature.length).equals(signature) ? office.mime : null;
}

export function toAttachmentDto(row: FileRecord, url: string | null = null): MessageAttachmentDto {
  return { id: row.id, name: row.originalName, mimeType: row.mimeType, sizeBytes: row.sizeBytes, url };
}

/** Stores one uploaded file as an unsent attachment of the person writing the message. */
export async function storeDraftAttachment(uploadedById: string, file: { originalname: string; buffer: Buffer; size: number }) {
  const mimeType = attachmentType(file.buffer, file.originalname);
  if (!mimeType) throw new AppError('VALIDATION_FAILED', UNSUPPORTED, { file: UNSUPPORTED });
  const stored = await uploadObject(objectPath('message-attachments', mimeType), file.buffer, mimeType);
  return prisma.fileRecord.create({
    data: {
      bucket: stored.bucket,
      path: stored.path,
      originalName: file.originalname.replace(/[\r\n"]/g, ' ').slice(0, 200),
      mimeType,
      sizeBytes: file.size,
      category: MESSAGE_ATTACHMENT_CATEGORY,
      ownerType: OWNER_TYPE,
      ownerId: null,
      uploadedById,
    },
  });
}

/** Removes an unsent attachment. Only its uploader can, and only before it is sent. */
export async function removeDraftAttachment(id: string, uploadedById: string) {
  const row = await prisma.fileRecord.findFirst({
    where: { id, category: MESSAGE_ATTACHMENT_CATEGORY, ownerId: null, uploadedById, deletedAt: null },
  });
  if (!row) return false;
  await prisma.fileRecord.update({ where: { id }, data: { deletedAt: new Date() } });
  await removeObject(row.bucket, row.path);
  return true;
}

/**
 * Links the chosen uploads to a new message, inside its transaction. Every file must be
 * the sender's own and not already sent with another message.
 */
export async function claimAttachments(
  tx: Prisma.TransactionClient,
  ids: string[],
  uploadedById: string,
  messageId: string,
): Promise<FileRecord[]> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  if (unique.length > MESSAGE_MAX_ATTACHMENTS) {
    const message = `Attach up to ${MESSAGE_MAX_ATTACHMENTS} files.`;
    throw new AppError('VALIDATION_FAILED', message, { attachmentIds: message });
  }
  const rows = await tx.fileRecord.findMany({
    where: { id: { in: unique }, category: MESSAGE_ATTACHMENT_CATEGORY, ownerId: null, uploadedById, deletedAt: null },
  });
  if (rows.length !== unique.length) {
    const message = 'One of the attached files is no longer available. Remove it and attach it again.';
    throw new AppError('VALIDATION_FAILED', message, { attachmentIds: message });
  }
  const total = rows.reduce((sum, r) => sum + r.sizeBytes, 0);
  if (total > MESSAGE_ATTACHMENTS_TOTAL_MAX_BYTES) {
    const message = `The attached files come to more than ${MESSAGE_ATTACHMENTS_TOTAL_MAX_BYTES / 1024 / 1024} MB. Remove one or send it separately.`;
    throw new AppError('VALIDATION_FAILED', message, { attachmentIds: message });
  }
  await tx.fileRecord.updateMany({ where: { id: { in: unique } }, data: { ownerId: messageId } });
  const order = new Map(unique.map((id, i) => [id, i]));
  return rows.sort((a, b) => order.get(a.id)! - order.get(b.id)!);
}

/** A message's files, oldest first. */
export function attachmentsOf(messageId: string) {
  return prisma.fileRecord.findMany({
    where: { ownerType: OWNER_TYPE, ownerId: messageId, category: MESSAGE_ATTACHMENT_CATEGORY, deletedAt: null },
    orderBy: { createdAt: 'asc' },
  });
}

/** Files of several messages at once, for the message list. */
export async function attachmentsByMessage(messageIds: string[]) {
  const map = new Map<string, MessageAttachmentDto[]>();
  if (messageIds.length === 0) return map;
  const rows = await prisma.fileRecord.findMany({
    where: { ownerType: OWNER_TYPE, ownerId: { in: messageIds }, category: MESSAGE_ATTACHMENT_CATEGORY, deletedAt: null },
    orderBy: { createdAt: 'asc' },
  });
  for (const row of rows) {
    const list = map.get(row.ownerId!) ?? [];
    list.push(toAttachmentDto(row));
    map.set(row.ownerId!, list);
  }
  return map;
}

/** A message's files with download links, for the message detail. */
export async function attachmentDtosWithLinks(messageId: string) {
  const rows = await attachmentsOf(messageId);
  return Promise.all(rows.map(async (r) => toAttachmentDto(r, await signedUrl(r.bucket, r.path, 600))));
}

/**
 * The bytes of a message's files, read once per send run. Throws when one can't be read,
 * so no recipient receives the message without the files it should carry.
 */
export async function attachmentContents(messageId: string) {
  const rows = await attachmentsOf(messageId);
  return Promise.all(
    rows.map(async (r) => {
      const content = await downloadObject(r.bucket, r.path);
      if (!content) {
        throw new AppError('SERVICE_UNAVAILABLE', `The attached file "${r.originalName}" could not be read from storage. Try again shortly.`);
      }
      return { filename: r.originalName, content, contentType: r.mimeType };
    }),
  );
}

/** Daily clean-up: uploads that were never sent with a message, after a day. */
export async function purgeAbandonedAttachments(today: Date) {
  const rows = await prisma.fileRecord.findMany({
    where: {
      category: MESSAGE_ATTACHMENT_CATEGORY,
      ownerId: null,
      deletedAt: null,
      createdAt: { lt: new Date(today.getTime() - DAY_MS) },
    },
    take: 500,
  });
  for (const row of rows) {
    await prisma.fileRecord.update({ where: { id: row.id }, data: { deletedAt: new Date() } });
    if (!(await removeObject(row.bucket, row.path))) logger.warn({ id: row.id }, 'abandoned attachment left in storage');
  }
  return rows.length;
}
