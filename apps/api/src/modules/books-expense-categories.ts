import { Router } from 'express';
import { Prisma } from '@prisma/client';
import { expenseCategoryInputSchema, uuid, type ExpenseKind } from '@tsm/shared';
import { AppError, invalidState, notFound } from '../lib/errors';
import { prisma, type Tx } from '../lib/prisma';
import { created, ok } from '../lib/respond';
import { parse } from '../lib/validate';
import { actorFrom, recordAudit } from '../services/audit';
import { expenseCategoryDto } from './expenses';

/**
 * The expense categories the expense form offers: which account each posts to, what extra
 * details it asks for, and whether it is expected monthly or paid in advance. Mounted inside
 * the ledger router (Account Officer only).
 */
export const booksExpenseCategoriesRouter = Router();

const accountSelect = { account: { select: { id: true, code: true, name: true } } } as const;

/** Money out posts to an expense or asset account; money in to income or an asset. */
async function checkAccount(tx: Tx, accountId: string, kinds: ExpenseKind[]) {
  const account = await tx.ledgerAccount.findUnique({ where: { id: accountId } });
  const message = 'Choose an active account that takes entries.';
  if (!account || !account.isActive || !account.isPosting) throw new AppError('VALIDATION_FAILED', message, { accountId: message });
  const allowed = new Set<string>(['asset']);
  if (kinds.some((k) => k !== 'tender_in')) ['expense', 'cost_of_sales'].forEach((t) => allowed.add(t));
  if (kinds.includes('tender_in')) ['income', 'expense'].forEach((t) => allowed.add(t));
  if (!allowed.has(account.type) || account.systemKey) {
    const m = 'Choose an expense, income or asset account that the system doesn’t post to itself.';
    throw new AppError('VALIDATION_FAILED', m, { accountId: m });
  }
}

const duplicateName = (e: unknown) => {
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
    return new AppError('VALIDATION_FAILED', 'A category with this name already exists.', { name: 'A category with this name already exists.' });
  }
  return e;
};

booksExpenseCategoriesRouter.get('/expense-categories', async (_req, res) => {
  const [rows, counts] = await Promise.all([
    prisma.expenseCategory.findMany({ include: accountSelect, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
    prisma.expense.groupBy({ by: ['categoryId'], where: { categoryId: { not: null } }, _count: true }),
  ]);
  const used = new Map(counts.map((c) => [c.categoryId!, c._count]));
  ok(res, rows.map((c) => expenseCategoryDto(c, used.get(c.id) ?? 0)));
});

booksExpenseCategoriesRouter.post('/expense-categories', async (req, res) => {
  const input = parse(expenseCategoryInputSchema, req.body);
  const row = await prisma
    .$transaction(async (tx) => {
      await checkAccount(tx, input.accountId, input.kinds);
      const c = await tx.expenseCategory.create({ data: { ...input, fields: input.fields as unknown as Prisma.InputJsonValue }, include: accountSelect });
      await recordAudit(tx, actorFrom(req), { action: 'expense_category.created', entityType: 'expense_category', entityId: c.id, summary: `Expense category ${c.name} added, posting to ${c.account.code} ${c.account.name}` });
      return c;
    })
    .catch((e) => {
      throw duplicateName(e);
    });
  created(res, expenseCategoryDto(row));
});

booksExpenseCategoriesRouter.put('/expense-categories/:id', async (req, res) => {
  const id = parse(uuid, req.params.id);
  const input = parse(expenseCategoryInputSchema, req.body);
  const row = await prisma
    .$transaction(async (tx) => {
      const before = await tx.expenseCategory.findUnique({ where: { id }, include: accountSelect });
      if (!before) throw notFound('The category');
      await checkAccount(tx, input.accountId, input.kinds);
      // Records already approved keep the account they were posted to; only new approvals use the new one.
      const c = await tx.expenseCategory.update({ where: { id }, data: { ...input, fields: input.fields as unknown as Prisma.InputJsonValue }, include: accountSelect });
      if (before.name !== c.name) await tx.expense.updateMany({ where: { categoryId: id, status: 'pending' }, data: { category: c.name } });
      const changes = [
        before.name !== c.name && `renamed from ${before.name}`,
        before.accountId !== c.accountId && `account ${before.account.code} → ${c.account.code}`,
        before.isActive !== c.isActive && (c.isActive ? 'shown again' : 'hidden'),
      ].filter(Boolean);
      await recordAudit(tx, actorFrom(req), { action: 'expense_category.updated', entityType: 'expense_category', entityId: id, summary: `Expense category ${c.name} updated${changes.length ? `: ${changes.join(', ')}` : ''}` });
      return c;
    })
    .catch((e) => {
      throw duplicateName(e);
    });
  ok(res, expenseCategoryDto(row));
});

booksExpenseCategoriesRouter.delete('/expense-categories/:id', async (req, res) => {
  const id = parse(uuid, req.params.id);
  await prisma.$transaction(async (tx) => {
    const c = await tx.expenseCategory.findUnique({ where: { id }, include: { _count: { select: { expenses: true } } } });
    if (!c) throw notFound('The category');
    if (c._count.expenses) throw invalidState('Records use this category, so it can only be hidden. Untick “In use” instead.');
    await tx.expenseCategory.delete({ where: { id } });
    await recordAudit(tx, actorFrom(req), { action: 'expense_category.deleted', entityType: 'expense_category', entityId: id, summary: `Expense category ${c.name} deleted` });
  });
  ok(res, { id });
});
