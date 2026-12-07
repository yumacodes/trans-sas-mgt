import { z } from 'zod';
import { isoDate, listQuerySchema, optionalPhone, optionalText, requiredText } from './common';

/**
 * Stock transfers between branches, as a transfer order with four hand-offs:
 *
 *   requested ──approve──▶ approved ──dispatch──▶ in transit ──receive──▶ received
 *       │                      │
 *       └─reject / cancel──────┴─cancel
 *
 * - A requester (help desk and other chosen roles) asks for items to move from one branch
 *   to another, with a reason.
 * - An administrator approves (possibly fewer than asked) or rejects. Approval reserves the
 *   stock at the source so it isn't promised twice.
 * - Logistics dispatches: what is loaded leaves the source branch's stock and is "in transit".
 * - A representative of the receiving branch counts what arrived. Only that enters the
 *   destination's stock; any shortfall is recorded as a discrepancy with a note.
 *
 * Every step records who did it and when, and the transfer note PDF carries all four names.
 */

export const TRANSFER_STATUSES = ['requested', 'approved', 'in_transit', 'received', 'rejected', 'cancelled'] as const;
export type TransferStatus = (typeof TRANSFER_STATUSES)[number];
export const TRANSFER_STATUS_LABELS: Record<TransferStatus, string> = {
  requested: 'Awaiting approval',
  approved: 'Approved',
  in_transit: 'In transit',
  received: 'Received',
  rejected: 'Rejected',
  cancelled: 'Cancelled',
};
/** Still moving through the workflow. */
export const TRANSFER_OPEN_STATUSES: readonly TransferStatus[] = ['requested', 'approved', 'in_transit'];

export const TRANSFER_PRIORITIES = ['normal', 'urgent'] as const;
export type TransferPriority = (typeof TRANSFER_PRIORITIES)[number];
export const TRANSFER_PRIORITY_LABELS: Record<TransferPriority, string> = { normal: 'Normal', urgent: 'Urgent' };

/** Work waiting on the signed-in user. */
export const TRANSFER_QUEUES = ['approve', 'dispatch', 'receive', 'mine'] as const;
export type TransferQueue = (typeof TRANSFER_QUEUES)[number];
export const TRANSFER_QUEUE_LABELS: Record<TransferQueue, string> = {
  approve: 'To approve',
  dispatch: 'To dispatch',
  receive: 'To receive',
  mine: 'My requests',
};

export const TRANSFER_MAX_LINES = 100;

/**
 * Separation of duties: whoever approves transfers (administrators) only reviews them. They
 * see every transfer and approve or reject, but never request, dispatch or receive, even
 * though the Administrator role holds every permission.
 */
export type TransferAction = 'request' | 'dispatch' | 'receive';
export function canDoTransferStep(permissions: { has(key: string): boolean }, action: TransferAction) {
  return permissions.has(`transfers.${action}`) && !permissions.has('transfers.approve');
}

/** A quantity greater than zero, up to three decimals. */
const positiveQuantity = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .refine((v) => /^\d{1,12}(\.\d{1,3})?$/.test(v) && Number(v) > 0, 'Enter a quantity greater than zero.');

/** Zero or more, for a line that is approved, sent or received short (or not at all). */
const countedQuantity = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .refine((v) => /^\d{1,12}(\.\d{1,3})?$/.test(v), 'Enter 0 or a quantity.');

const anyAboveZero = (lines: { quantity: string }[]) => lines.some((l) => Number(l.quantity) > 0);

export const transferRequestSchema = z
  .object({
    fromBranchId: z.string().uuid('Choose the branch the stock comes from.'),
    toBranchId: z.string().uuid('Choose the branch that needs the stock.'),
    priority: z.enum(TRANSFER_PRIORITIES).default('normal'),
    neededBy: isoDate.nullish().or(z.literal('').transform(() => null)),
    reason: requiredText('Reason', 1000),
    items: z
      .array(z.object({ stockItemId: z.string().uuid('Choose an item.'), quantity: positiveQuantity }))
      .min(1, 'Add at least one item.')
      .max(TRANSFER_MAX_LINES, `Request up to ${TRANSFER_MAX_LINES} items at a time.`),
  })
  .superRefine((v, ctx) => {
    if (v.fromBranchId && v.fromBranchId === v.toBranchId) {
      ctx.addIssue({ code: 'custom', path: ['toBranchId'], message: 'Choose a different branch from the one the stock comes from.' });
    }
    const seen = new Set<string>();
    v.items.forEach((line, index) => {
      if (!line.stockItemId) return;
      if (seen.has(line.stockItemId)) {
        ctx.addIssue({ code: 'custom', path: ['items', index, 'stockItemId'], message: 'This item is already on the request.' });
      }
      seen.add(line.stockItemId);
    });
  });
export type TransferRequestInput = z.input<typeof transferRequestSchema>;

/** Quantities per line, by line id, for approve, dispatch and receive. */
const lineQuantities = z
  .array(z.object({ lineId: z.string().uuid(), quantity: countedQuantity }))
  .min(1)
  .max(TRANSFER_MAX_LINES);

export const transferApproveSchema = z
  .object({ items: lineQuantities, note: optionalText(500) })
  .refine((v) => anyAboveZero(v.items), { message: 'Approve at least one item, or reject the request instead.', path: ['items'] });
export type TransferApproveInput = z.input<typeof transferApproveSchema>;

/** Rejecting or cancelling needs a reason. */
export const transferReasonSchema = z.object({ reason: requiredText('Reason', 500) });
export type TransferReasonInput = z.input<typeof transferReasonSchema>;

export const transferDispatchSchema = z
  .object({
    items: lineQuantities,
    carrier: optionalText(120),
    vehicleNumber: optionalText(40),
    driverName: optionalText(120),
    driverPhone: optionalPhone,
    expectedArrival: isoDate.nullish().or(z.literal('').transform(() => null)),
    note: optionalText(500),
  })
  .refine((v) => anyAboveZero(v.items), { message: 'Load at least one item, or cancel the transfer instead.', path: ['items'] });
export type TransferDispatchInput = z.input<typeof transferDispatchSchema>;

export const transferReceiveSchema = z.object({
  items: lineQuantities,
  /** Required by the server when anything arrived short. */
  note: optionalText(1000),
});
export type TransferReceiveInput = z.input<typeof transferReceiveSchema>;

export const transferListQuerySchema = listQuerySchema.extend({
  status: z.enum(TRANSFER_STATUSES).optional(),
  queue: z.enum(TRANSFER_QUEUES).optional(),
  branchId: z.string().uuid().optional(),
  /** With branchId: transfers leaving it (`out`) or arriving at it (`in`). */
  direction: z.enum(['in', 'out']).optional(),
});

/** Stock at the source branch for the request form; any active branch may be asked. */
export const transferAvailabilityQuerySchema = z.object({
  branchId: z.string().uuid(),
  itemIds: z
    .union([z.string(), z.array(z.string())])
    .transform((v) => (Array.isArray(v) ? v : v.split(',')).filter(Boolean))
    .pipe(z.array(z.string().uuid()).max(TRANSFER_MAX_LINES)),
});

export interface TransferPersonDto {
  id: string;
  fullName: string;
}

export interface TransferLineDto {
  id: string;
  stockItemId: string;
  sku: string;
  name: string;
  unit: string;
  requestedQuantity: string;
  approvedQuantity: string | null;
  dispatchedQuantity: string | null;
  receivedQuantity: string | null;
}

export interface TransferDto {
  id: string;
  number: string;
  status: TransferStatus;
  priority: TransferPriority;
  fromBranch: { id: string; code: string; name: string };
  toBranch: { id: string; code: string; name: string };
  neededBy: string | null;
  reason: string;
  itemCount: number;
  items: TransferLineDto[];
  requestedBy: TransferPersonDto;
  requestedAt: string;
  decidedBy: TransferPersonDto | null;
  decidedAt: string | null;
  decisionNote: string | null;
  dispatchedBy: TransferPersonDto | null;
  dispatchedAt: string | null;
  carrier: string | null;
  vehicleNumber: string | null;
  driverName: string | null;
  driverPhone: string | null;
  expectedArrival: string | null;
  dispatchNote: string | null;
  receivedBy: TransferPersonDto | null;
  receivedAt: string | null;
  receiptNote: string | null;
  /** Something arrived short of what was dispatched. */
  hasDiscrepancy: boolean;
  cancelledBy: TransferPersonDto | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  /** What the signed-in user may do next. */
  can: { edit: boolean; approve: boolean; dispatch: boolean; receive: boolean; cancel: boolean };
  updatedAt: string;
}

export interface TransferBranchOptionDto {
  id: string;
  code: string;
  name: string;
  /** The signed-in user works in this branch. */
  mine: boolean;
}

export interface TransferAvailabilityDto {
  stockItemId: string;
  onHand: string;
  reserved: string;
  available: string;
}

export interface TransferQueueCountsDto {
  approve: number;
  dispatch: number;
  receive: number;
}
