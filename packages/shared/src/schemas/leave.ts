import { z } from 'zod';
import { isoDate, listQuerySchema, optionalText, requiredText } from './common';

/**
 * Leave requests. Any signed-in member of staff can ask for leave and withdraw a request
 * that is still pending; only holders of `leave.approve` (administrators) decide on them.
 */
export const LEAVE_TYPES = ['annual', 'sick', 'maternity', 'paternity', 'compassionate', 'study', 'unpaid', 'other'] as const;
export type LeaveType = (typeof LEAVE_TYPES)[number];
export const LEAVE_TYPE_LABELS: Record<LeaveType, string> = {
  annual: 'Annual leave',
  sick: 'Sick leave',
  maternity: 'Maternity leave',
  paternity: 'Paternity leave',
  compassionate: 'Compassionate leave',
  study: 'Study leave',
  unpaid: 'Unpaid leave',
  other: 'Other',
};

export const LEAVE_STATUSES = ['pending', 'approved', 'rejected', 'cancelled'] as const;
export type LeaveStatus = (typeof LEAVE_STATUSES)[number];
export const LEAVE_STATUS_LABELS: Record<LeaveStatus, string> = {
  pending: 'Pending',
  approved: 'Approved',
  rejected: 'Rejected',
  cancelled: 'Withdrawn',
};

/** Longest single request, in calendar days. */
export const LEAVE_MAX_DAYS = 180;

/** Calendar days from start to end, both included. */
export function leaveDays(startDate: string, endDate: string) {
  const day = 24 * 60 * 60 * 1000;
  return Math.round((Date.parse(endDate) - Date.parse(startDate)) / day) + 1;
}

export const leaveRequestInputSchema = z
  .object({
    type: z.enum(LEAVE_TYPES, { required_error: 'Choose a type of leave.' }),
    startDate: isoDate,
    endDate: isoDate,
    reason: requiredText('Reason', 1000),
  })
  .refine((v) => v.endDate >= v.startDate, { message: 'The last day can’t be before the first day.', path: ['endDate'] })
  .refine((v) => leaveDays(v.startDate, v.endDate) <= LEAVE_MAX_DAYS, {
    message: `Request at most ${LEAVE_MAX_DAYS} days at a time.`,
    path: ['endDate'],
  });
export type LeaveRequestInput = z.input<typeof leaveRequestInputSchema>;

export const leaveDecisionSchema = z
  .object({ status: z.enum(['approved', 'rejected']), note: optionalText(500) })
  .refine((v) => v.status === 'approved' || Boolean(v.note), { message: 'Say why it was rejected.', path: ['note'] });
export type LeaveDecisionInput = z.input<typeof leaveDecisionSchema>;

export const leaveListQuerySchema = listQuerySchema.extend({
  /** `mine` (default) or `all`; `all` needs leave.approve. */
  scope: z.enum(['mine', 'all']).default('mine'),
  status: z.enum(LEAVE_STATUSES).optional(),
});

export interface LeaveRequestDto {
  id: string;
  type: LeaveType;
  startDate: string;
  endDate: string;
  days: number;
  reason: string;
  status: LeaveStatus;
  requestedBy: { id: string; fullName: string; email: string };
  decidedBy: { id: string; fullName: string } | null;
  decidedAt: string | null;
  decisionNote: string | null;
  createdAt: string;
}
