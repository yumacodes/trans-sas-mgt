process.env.NODE_ENV = 'test';
process.env.DATABASE_URL ??= 'postgresql://test:test@localhost:5432/test';
process.env.SUPABASE_URL ??= 'https://test-project.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY ??= 'test-service-role-key';
process.env.SUPABASE_JWT_SECRET ??= 'test-jwt-secret-with-enough-length-1234567890';
process.env.SUPABASE_ANON_KEY ??= 'test-anon-key';

// Module tests mock Prisma without the ledger tables, so the automatic ledger postings are
// stubbed out here. tests/ledger*.test.ts unmock it and test the postings themselves.
import { vi } from 'vitest';
import type * as LedgerPosting from '../src/services/ledger-posting';
vi.mock('../src/services/ledger-posting', async (importOriginal) => ({
  ...(await importOriginal<typeof LedgerPosting>()),
  postToLedger: async () => null,
  reverseFromSource: async () => null,
  reverseEntry: async () => null,
  postSale: async () => null,
  postPayment: async () => null,
  postExpense: async () => null,
  postStockMovement: async () => null,
}));
