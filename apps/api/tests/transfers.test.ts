import { SignJWT } from 'jose';
import request from 'supertest';
import { Prisma } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Stock transfers: request → approve (reserve at source) → dispatch (stock leaves) →
 * receive (stock arrives, shortfalls flagged). Prisma is mocked; raw SQL is answered by
 * looking at the statement text.
 */
const db = vi.hoisted(() => ({
  userProfile: { findUnique: vi.fn(), findMany: vi.fn() },
  stockTransfer: { findUnique: vi.fn(), findMany: vi.fn(), count: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
  stockTransferItem: { update: vi.fn(), deleteMany: vi.fn(), createMany: vi.fn() },
  stockItem: { findMany: vi.fn() },
  stockMovement: { create: vi.fn() },
  stockBalance: { update: vi.fn() },
  branch: { findMany: vi.fn() },
  companyProfile: { findFirst: vi.fn() },
  notification: { createMany: vi.fn() },
  auditLog: { create: vi.fn() },
  idempotencyRecord: { create: vi.fn(), findUnique: vi.fn(), update: vi.fn(), delete: vi.fn() },
  $queryRaw: vi.fn(),
  $executeRaw: vi.fn(),
  $transaction: vi.fn(),
}));
vi.mock('../src/lib/prisma', () => ({ prisma: db }));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ auth: {} }) }));

const { createApp } = await import('../src/app');
const app = createApp();

const ME = '00000000-0000-4000-8000-0000000000aa';
const OTHER = '00000000-0000-4000-8000-0000000000bb';
const DISPATCHER = '00000000-0000-4000-8000-0000000000cc';
const ACCRA = '00000000-0000-4000-8000-00000000a001';
const TAMALE = '00000000-0000-4000-8000-00000000a002';
const TRANSFER = '00000000-0000-4000-8000-0000000000d1';
const ITEM = '00000000-0000-4000-8000-0000000000e1';
const LINE = '00000000-0000-4000-8000-0000000000f1';

async function auth() {
  const token = await new SignJWT({ role: 'authenticated' })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject('00000000-0000-4000-8000-000000000001')
    .setIssuer(`${process.env.SUPABASE_URL}/auth/v1`)
    .setAudience('authenticated')
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(new TextEncoder().encode(process.env.SUPABASE_JWT_SECRET));
  return `Bearer ${token}`;
}

function signIn(keys: string[], branchIds: string[] = []) {
  db.userProfile.findUnique.mockResolvedValue({
    id: ME,
    authUserId: '00000000-0000-4000-8000-000000000001',
    email: 'me@example.com',
    fullName: 'Ama Mensah',
    isActive: true,
    roles: [{ role: { permissions: keys.map((permissionKey) => ({ permissionKey })) } }],
    branches: branchIds.map((branchId) => ({ branchId })),
  });
}

const dec = (v: string | null) => (v === null ? null : new Prisma.Decimal(v));
const branch = (id: string, name: string) => ({ id, code: name.slice(0, 3).toUpperCase(), name, managerUserId: null, isActive: true });

function row(over: Record<string, unknown> = {}, line: Record<string, string | null> = {}) {
  return {
    id: TRANSFER,
    number: 'TRN-2026-0001',
    fromBranchId: ACCRA,
    toBranchId: TAMALE,
    status: 'requested',
    priority: 'normal',
    neededBy: null,
    reason: 'Customer order at Tamale',
    requestedById: OTHER,
    decidedById: null,
    decidedAt: null,
    decisionNote: null,
    dispatchedById: null,
    dispatchedAt: null,
    carrier: null,
    vehicleNumber: null,
    driverName: null,
    driverPhone: null,
    expectedArrival: null,
    dispatchNote: null,
    receivedById: null,
    receivedAt: null,
    receiptNote: null,
    hasDiscrepancy: false,
    cancelledById: null,
    cancelledAt: null,
    cancelReason: null,
    createdAt: new Date('2026-12-07T09:00:00Z'),
    updatedAt: new Date('2026-12-07T09:00:00Z'),
    fromBranch: branch(ACCRA, 'Accra'),
    toBranch: branch(TAMALE, 'Tamale'),
    requestedBy: { id: OTHER, fullName: 'Kofi Boateng' },
    decidedBy: null,
    dispatchedBy: null,
    receivedBy: null,
    cancelledBy: null,
    items: [
      {
        id: LINE,
        transferId: TRANSFER,
        position: 0,
        stockItemId: ITEM,
        name: 'Printer toner',
        unit: 'pcs',
        requestedQuantity: dec(line.requested ?? '10'),
        approvedQuantity: dec(line.approved ?? null),
        dispatchedQuantity: dec(line.dispatched ?? null),
        receivedQuantity: dec(line.received ?? null),
        stockItem: { sku: 'TON-01' },
      },
    ],
    ...over,
  };
}

/** Stock at the source for availability checks, and on hand for movements. */
let stock = { onHand: '20', reserved: '0' };

function answerSql(strings: TemplateStringsArray | Prisma.Sql) {
  const text = Array.isArray(strings) ? strings.join('?') : String((strings as Prisma.Sql).sql ?? '');
  if (text.includes('document_sequences')) return Promise.resolve([{ value: 1 }]);
  if (text.includes('"quantityOnHand" AS "onHand"')) {
    return Promise.resolve([{ itemId: ITEM, onHand: new Prisma.Decimal(stock.onHand), reserved: new Prisma.Decimal(stock.reserved) }]);
  }
  if (text.includes('SELECT id, "quantityOnHand"')) return Promise.resolve([{ id: 'bal', quantityOnHand: new Prisma.Decimal(stock.onHand) }]);
  return Promise.resolve([]);
}

const post = async (path: string, body: Record<string, unknown>) =>
  request(app)
    .post(`/api/v1/transfers${path}`)
    .set('Authorization', await auth())
    .set('Idempotency-Key', crypto.randomUUID())
    .send(body);

/** Raw UPDATEs of the reserved quantity, as signed deltas. */
const reservations = () =>
  db.$executeRaw.mock.calls
    .filter((c) => (c[0] as string[]).join('?').includes('"quantityReserved" + '))
    .map((c) => String(c[1]));

beforeEach(() => {
  vi.clearAllMocks();
  stock = { onHand: '20', reserved: '0' };
  db.$transaction.mockImplementation((fn: (tx: typeof db) => unknown) => fn(db));
  db.$queryRaw.mockImplementation(answerSql);
  db.$executeRaw.mockResolvedValue(1);
  db.userProfile.findMany.mockResolvedValue([{ id: OTHER }]);
  db.stockTransfer.updateMany.mockResolvedValue({ count: 1 });
  db.companyProfile.findFirst.mockResolvedValue({ settings: {} });
  db.stockItem.findMany.mockResolvedValue([
    { id: ITEM, name: 'Printer toner', unit: 'pcs', isActive: true, approvalStatus: 'approved', purchaseCost: new Prisma.Decimal('50') },
  ]);
  db.branch.findMany.mockResolvedValue([
    { id: ACCRA, name: 'Accra', isActive: true },
    { id: TAMALE, name: 'Tamale', isActive: true },
  ]);
  db.stockMovement.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ id: 'mv', ...data }));
  db.idempotencyRecord.create.mockResolvedValue({ id: 'record' });
  db.idempotencyRecord.update.mockResolvedValue({});
  db.idempotencyRecord.delete.mockResolvedValue({});
});

describe('requesting a transfer', () => {
  const body = { fromBranchId: ACCRA, toBranchId: TAMALE, reason: 'Customer order', items: [{ stockItemId: ITEM, quantity: '5' }] };

  it('lets the help desk at the receiving branch ask, and tells the administrators', async () => {
    signIn(['transfers.request'], [TAMALE]);
    db.stockTransfer.create.mockImplementation(async ({ data: { items: _lines, ...data } }: { data: Record<string, unknown> }) =>
      row({ ...data, requestedById: ME, requestedBy: { id: ME, fullName: 'Ama Mensah' } }),
    );
    const res = await post('', body);

    expect(res.status).toBe(201);
    const data = db.stockTransfer.create.mock.calls[0]![0].data;
    expect(data).toMatchObject({ number: 'TRN-2026-00001', fromBranchId: ACCRA, toBranchId: TAMALE, requestedById: ME });
    expect(data.items.create[0]).toMatchObject({ stockItemId: ITEM, requestedQuantity: '5', name: 'Printer toner' });
    expect(db.userProfile.findMany.mock.calls[0]![0].where.roles.some.role.permissions.some.permissionKey).toBe('transfers.approve');
    expect(db.notification.createMany.mock.calls[0]![0].data[0]).toMatchObject({ userId: OTHER, type: 'transfer' });
    expect(db.auditLog.create.mock.calls[0]![0].data.action).toBe('transfer.requested');
  });

  it('refuses a request between two branches the requester doesn’t work in', async () => {
    signIn(['transfers.request'], ['00000000-0000-4000-8000-00000000a009']);
    const res = await post('', body);
    expect(res.status).toBe(422);
    expect(res.body.error.fields.toBranchId).toMatch(/branch you work in/);
    expect(db.stockTransfer.create).not.toHaveBeenCalled();
  });

  it('refuses the same branch at both ends', async () => {
    signIn(['transfers.request'], [TAMALE]);
    const res = await post('', { ...body, fromBranchId: TAMALE });
    expect(res.status).toBe(422);
    expect(res.body.error.fields.toBranchId).toBeDefined();
  });

  it('is closed to people without a transfer permission', async () => {
    signIn(['inventory.read'], [TAMALE]);
    const res = await request(app).get('/api/v1/transfers').set('Authorization', await auth());
    expect(res.status).toBe(403);
  });
});

describe('approving', () => {
  it('reserves what is approved at the source and tells logistics there', async () => {
    signIn(['transfers.approve', 'branches.all_access']);
    db.stockTransfer.findUnique.mockResolvedValue(row());
    const res = await post(`/${TRANSFER}/approve`, { items: [{ lineId: LINE, quantity: '8' }], note: 'Send 8 for now' });

    expect(res.status).toBe(200);
    expect(db.stockTransfer.updateMany.mock.calls[0]![0]).toMatchObject({
      where: { id: TRANSFER, status: 'requested' },
      data: { status: 'approved', decidedById: ME, decisionNote: 'Send 8 for now' },
    });
    expect(db.stockTransferItem.update).toHaveBeenCalledWith({ where: { id: LINE }, data: { approvedQuantity: new Prisma.Decimal('8') } });
    expect(reservations()).toEqual(['8']);
    const permissions = db.userProfile.findMany.mock.calls.map((c) => c[0].where.roles.some.role.permissions.some.permissionKey);
    expect(permissions).toContain('transfers.dispatch');
  });

  it('refuses to approve more than is free at the source', async () => {
    signIn(['transfers.approve', 'branches.all_access']);
    stock = { onHand: '10', reserved: '6' };
    db.stockTransfer.findUnique.mockResolvedValue(row());
    const res = await post(`/${TRANSFER}/approve`, { items: [{ lineId: LINE, quantity: '5' }] });

    expect(res.status).toBe(422);
    expect(res.body.error.fields['items.0.quantity']).toMatch(/only 4 pcs/);
    expect(db.stockTransfer.updateMany).not.toHaveBeenCalled();
  });

  it('refuses more than was asked for', async () => {
    signIn(['transfers.approve', 'branches.all_access']);
    db.stockTransfer.findUnique.mockResolvedValue(row());
    const res = await post(`/${TRANSFER}/approve`, { items: [{ lineId: LINE, quantity: '11' }] });
    expect(res.status).toBe(422);
  });

  it('won’t let an administrator approve their own request', async () => {
    signIn(['transfers.approve', 'branches.all_access']);
    db.stockTransfer.findUnique.mockResolvedValue(row({ requestedById: ME }));
    const res = await post(`/${TRANSFER}/approve`, { items: [{ lineId: LINE, quantity: '5' }] });
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/Another administrator/);
  });

  it('rejects with a reason', async () => {
    signIn(['transfers.approve', 'branches.all_access']);
    db.stockTransfer.findUnique.mockResolvedValue(row());
    expect((await post(`/${TRANSFER}/reject`, { reason: '' })).status).toBe(422);
    const res = await post(`/${TRANSFER}/reject`, { reason: 'Accra needs it this week' });
    expect(res.status).toBe(200);
    expect(db.stockTransfer.updateMany.mock.calls[0]![0].data).toMatchObject({ status: 'rejected', decisionNote: 'Accra needs it this week' });
  });
});

describe('dispatching', () => {
  const approved = () => row({ status: 'approved', decidedById: OTHER }, { approved: '8' });

  it('takes the loaded stock out of the source and frees the reservation', async () => {
    signIn(['transfers.dispatch'], [ACCRA]);
    db.stockTransfer.findUnique.mockResolvedValue(approved());
    const res = await post(`/${TRANSFER}/dispatch`, {
      items: [{ lineId: LINE, quantity: '8' }],
      vehicleNumber: 'GR 1234-24',
      driverName: 'Yaw',
    });

    expect(res.status).toBe(200);
    expect(db.stockTransfer.updateMany.mock.calls[0]![0].data).toMatchObject({
      status: 'in_transit',
      dispatchedById: ME,
      vehicleNumber: 'GR 1234-24',
    });
    expect(reservations()).toEqual(['-8']);
    expect(db.stockMovement.create.mock.calls[0]![0].data).toMatchObject({
      itemId: ITEM,
      branchId: ACCRA,
      type: 'transfer_out',
      quantity: new Prisma.Decimal('-8'),
      sourceType: 'stock_transfer',
      sourceId: TRANSFER,
      reference: 'TRN-2026-0001',
    });
  });

  it('needs a note when sending less than approved', async () => {
    signIn(['transfers.dispatch'], [ACCRA]);
    db.stockTransfer.findUnique.mockResolvedValue(approved());
    const res = await post(`/${TRANSFER}/dispatch`, { items: [{ lineId: LINE, quantity: '6' }] });
    expect(res.status).toBe(422);
    expect(res.body.error.fields.note).toBeDefined();
    expect(db.stockMovement.create).not.toHaveBeenCalled();
  });

  it('is only for logistics of the sending branch', async () => {
    signIn(['transfers.dispatch'], [TAMALE]);
    db.stockTransfer.findUnique.mockResolvedValue(approved());
    const res = await post(`/${TRANSFER}/dispatch`, { items: [{ lineId: LINE, quantity: '8' }] });
    expect(res.status).toBe(403);
    expect(db.stockMovement.create).not.toHaveBeenCalled();
  });

  it('waits for approval', async () => {
    signIn(['transfers.dispatch'], [ACCRA]);
    db.stockTransfer.findUnique.mockResolvedValue(row());
    const res = await post(`/${TRANSFER}/dispatch`, { items: [{ lineId: LINE, quantity: '8' }] });
    expect(res.status).toBe(409);
  });
});

describe('receiving', () => {
  const inTransit = (over: Record<string, unknown> = {}) =>
    row(
      { status: 'in_transit', decidedById: OTHER, dispatchedById: DISPATCHER, dispatchedAt: new Date(), dispatchedBy: { id: DISPATCHER, fullName: 'Yaw' }, ...over },
      { approved: '8', dispatched: '8' },
    );

  it('puts what arrived into the receiving branch', async () => {
    signIn(['transfers.receive'], [TAMALE]);
    db.stockTransfer.findUnique.mockResolvedValue(inTransit());
    const res = await post(`/${TRANSFER}/receive`, { items: [{ lineId: LINE, quantity: '8' }] });

    expect(res.status).toBe(200);
    expect(db.stockTransfer.updateMany.mock.calls[0]![0].data).toMatchObject({ status: 'received', receivedById: ME, hasDiscrepancy: false });
    expect(db.stockMovement.create.mock.calls[0]![0].data).toMatchObject({
      branchId: TAMALE,
      type: 'transfer_in',
      quantity: new Prisma.Decimal('8'),
    });
  });

  it('flags a shortfall, needs a note for it and tells the administrators', async () => {
    signIn(['transfers.receive'], [TAMALE]);
    db.stockTransfer.findUnique.mockResolvedValue(inTransit());
    const noNote = await post(`/${TRANSFER}/receive`, { items: [{ lineId: LINE, quantity: '7' }] });
    expect(noNote.status).toBe(422);
    expect(noNote.body.error.fields.note).toBeDefined();

    const res = await post(`/${TRANSFER}/receive`, { items: [{ lineId: LINE, quantity: '7' }], note: 'One carton crushed' });
    expect(res.status).toBe(200);
    expect(db.stockTransfer.updateMany.mock.calls[0]![0].data).toMatchObject({ hasDiscrepancy: true, receiptNote: 'One carton crushed' });
    expect(db.stockMovement.create.mock.calls[0]![0].data.quantity).toEqual(new Prisma.Decimal('7'));
    expect(db.auditLog.create.mock.calls.at(-1)![0].data.action).toBe('transfer.received_short');
    const permissions = db.userProfile.findMany.mock.calls.map((c) => c[0].where.roles.some.role.permissions.some.permissionKey);
    expect(permissions).toContain('transfers.approve');
  });

  it('can’t receive more than was sent', async () => {
    signIn(['transfers.receive'], [TAMALE]);
    db.stockTransfer.findUnique.mockResolvedValue(inTransit());
    const res = await post(`/${TRANSFER}/receive`, { items: [{ lineId: LINE, quantity: '9' }] });
    expect(res.status).toBe(422);
  });

  it('is only for the receiving branch', async () => {
    signIn(['transfers.receive'], [ACCRA]);
    db.stockTransfer.findUnique.mockResolvedValue(inTransit());
    const res = await post(`/${TRANSFER}/receive`, { items: [{ lineId: LINE, quantity: '8' }] });
    expect(res.status).toBe(403);
    expect(db.stockMovement.create).not.toHaveBeenCalled();
  });

  it('lets the receiving branch’s manager confirm without the receive permission', async () => {
    signIn(['transfers.read'], []);
    db.stockTransfer.findUnique.mockResolvedValue(inTransit({ toBranch: { ...branch(TAMALE, 'Tamale'), managerUserId: ME } }));
    const res = await post(`/${TRANSFER}/receive`, { items: [{ lineId: LINE, quantity: '8' }] });
    expect(res.status).toBe(200);
    expect(db.stockMovement.create.mock.calls[0]![0].data).toMatchObject({ branchId: TAMALE, type: 'transfer_in' });
  });

  it('won’t let the person who dispatched it confirm it', async () => {
    signIn(['transfers.receive', 'branches.all_access']);
    db.stockTransfer.findUnique.mockResolvedValue(inTransit({ dispatchedById: ME }));
    const res = await post(`/${TRANSFER}/receive`, { items: [{ lineId: LINE, quantity: '8' }] });
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/Someone other than/);
  });
});

describe('administrators only review', () => {
  const admin = () => signIn(['transfers.read', 'transfers.request', 'transfers.approve', 'transfers.dispatch', 'transfers.receive', 'branches.all_access']);

  it('can’t request a transfer, even holding every permission', async () => {
    admin();
    const res = await post('', { fromBranchId: ACCRA, toBranchId: TAMALE, reason: 'Stock', items: [{ stockItemId: ITEM, quantity: '1' }] });
    expect(res.status).toBe(403);
    expect(res.body.error.message).toMatch(/help desk requests them/);
    expect(db.stockTransfer.create).not.toHaveBeenCalled();
  });

  it('can’t dispatch or receive', async () => {
    admin();
    db.stockTransfer.findUnique.mockResolvedValue(row({ status: 'approved' }, { approved: '8' }));
    expect((await post(`/${TRANSFER}/dispatch`, { items: [{ lineId: LINE, quantity: '8' }] })).status).toBe(403);

    db.stockTransfer.findUnique.mockResolvedValue(
      row({ status: 'in_transit', dispatchedById: DISPATCHER }, { approved: '8', dispatched: '8' }),
    );
    expect((await post(`/${TRANSFER}/receive`, { items: [{ lineId: LINE, quantity: '8' }] })).status).toBe(403);
    expect(db.stockMovement.create).not.toHaveBeenCalled();
  });

  it('is offered only approve, reject and cancel', async () => {
    admin();
    db.stockTransfer.findUnique.mockResolvedValue(row());
    const res = await request(app).get(`/api/v1/transfers/${TRANSFER}`).set('Authorization', await auth());
    expect(res.body.data.can).toEqual({ edit: false, approve: true, dispatch: false, receive: false, cancel: true });
  });
});

describe('cancelling', () => {
  it('frees the reservation of an approved transfer', async () => {
    signIn(['transfers.approve', 'branches.all_access']);
    db.stockTransfer.findUnique.mockResolvedValue(row({ status: 'approved' }, { approved: '8' }));
    const res = await post(`/${TRANSFER}/cancel`, { reason: 'Order cancelled by the customer' });
    expect(res.status).toBe(200);
    expect(reservations()).toEqual(['-8']);
  });

  it('lets the requester withdraw only while it awaits approval', async () => {
    signIn(['transfers.request'], [TAMALE]);
    db.stockTransfer.findUnique.mockResolvedValue(row({ requestedById: ME }));
    expect((await post(`/${TRANSFER}/cancel`, { reason: 'Found stock locally' })).status).toBe(200);

    vi.clearAllMocks();
    db.$transaction.mockImplementation((fn: (tx: typeof db) => unknown) => fn(db));
    db.$queryRaw.mockImplementation(answerSql);
    db.stockTransfer.findUnique.mockResolvedValue(row({ requestedById: ME, status: 'approved' }, { approved: '8' }));
    expect((await post(`/${TRANSFER}/cancel`, { reason: 'Found stock locally' })).status).toBe(403);
  });

  it('can’t cancel stock that has already left', async () => {
    signIn(['transfers.approve', 'branches.all_access']);
    db.stockTransfer.findUnique.mockResolvedValue(row({ status: 'in_transit' }, { approved: '8', dispatched: '8' }));
    const res = await post(`/${TRANSFER}/cancel`, { reason: 'Too late' });
    expect(res.status).toBe(409);
  });
});

describe('seeing transfers', () => {
  it('limits staff to transfers of their branches and their own requests', async () => {
    signIn(['transfers.read'], [TAMALE]);
    db.stockTransfer.findMany.mockResolvedValue([]);
    db.stockTransfer.count.mockResolvedValue(0);
    await request(app).get('/api/v1/transfers').set('Authorization', await auth());
    const where = db.stockTransfer.findMany.mock.calls[0]![0].where;
    expect(where.AND[0].OR).toEqual(
      expect.arrayContaining([{ fromBranchId: { in: [TAMALE] } }, { toBranchId: { in: [TAMALE] } }, { requestedById: ME }]),
    );
  });

  it('hides a transfer between other branches', async () => {
    signIn(['transfers.read'], ['00000000-0000-4000-8000-00000000a009']);
    db.stockTransfer.findUnique.mockResolvedValue(row());
    const res = await request(app).get(`/api/v1/transfers/${TRANSFER}`).set('Authorization', await auth());
    expect(res.status).toBe(404);
  });

  it('says what the user may do next', async () => {
    signIn(['transfers.dispatch'], [ACCRA]);
    db.stockTransfer.findUnique.mockResolvedValue(row({ status: 'approved' }, { approved: '8' }));
    const res = await request(app).get(`/api/v1/transfers/${TRANSFER}`).set('Authorization', await auth());
    expect(res.body.data.can).toEqual({ edit: false, approve: false, dispatch: true, receive: false, cancel: false });
    expect(res.body.data.items[0]).toMatchObject({ requestedQuantity: '10.000', approvedQuantity: '8.000', sku: 'TON-01' });
  });
});
