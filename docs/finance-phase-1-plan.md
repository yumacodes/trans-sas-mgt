# Finance, phase 1: the general ledger

**Goal:** replace the hand-typed Excel workbook ("FINATEC") with real double-entry books
inside the management system. The system writes the accounting entries itself from what
staff already do (sales, payments, expenses, purchases, stock); the Account Officer only
types what the system cannot know (salaries, rent, capital, loans, statutory payments).

Phase 1 delivers the **books** and the first two reports: chart of accounts, automatic
postings, manual journals with approval, opening balances, General Ledger and Trial
Balance. Income Statement, Balance Sheet and Cash Flow from the ledger follow in phase 2.

---

## As built (10 Dec 2026): where the build differs from this plan

The plan below is kept as written. Where the build differs, this section wins.

- **Only the Account Officer keeps the books.** There is one permission, `ledger.use`, held by the Account Officer role alone. Administrators are refused at every level: the start-up sync and the Roles screen won't give it to another role, and anyone who manages users is refused even if they also hold the Account Officer role. §7 is replaced by this.
- **No second-person approval.** Since nobody else can open the books, journals go draft → posted by the Account Officer. Every step is in the audit log, posted entries can't be changed by anyone (the database refuses), and mistakes are reversed. §4's approval step and decision 7 are dropped.
- **Opening balances** are a journal marked "Opening balances", dated the books start date. It is not a separate screen with per-client prefill.
- **Not built yet:** journal templates, attachments on journals, PDF export (the Trial Balance has Print and Excel, the General Ledger has Excel), and the random-mix trial-balance test.
- **Input tax on purchases** goes to *1140 Input tax recoverable*, not into the stock cost (decision 5). Move it with a journal if it isn't reclaimed.
- **Transfers** go through *1115 Stock in transit*: dispatch is Dr in transit / Cr inventory at the sending branch, and receipt is the reverse at the receiving branch. Anything never received stays visible under Exceptions.
- **Expense categories stay free text.** The category box suggests the chart's account names. A category named like an account posts there; any other goes to *6990 Unallocated* and is listed under Exceptions, where choosing its account once moves what's there and remembers the choice.
- **Tender-In** is posted as money **received**: Dr bank/cash, Cr its category's account (income or expense). Tender-Out posts like an expense (decision 10).
- **Foreign currency:** a record uses the latest rate on or before its date, up to 31 days old. Otherwise it is held until a rate is added. Stock costs are treated as cedis.

---

## 1. What changes for the Account Officer

| Today (workbook) | Phase 1 |
|---|---|
| Types every sale twice (debit customer, credit sales) | Nothing to type: confirming a sale posts it |
| Types every receipt, purchase and expense | Posted automatically when the payment is recorded, goods are received or the expense is approved |
| One chart-of-accounts line per customer | One **Receivables** account; each line carries the client, so the ledger can be read per client |
| Codes from row numbers (clashes) | Fixed codes, unique, checked by the database |
| Pivots that must be refreshed | General Ledger and Trial Balance are always current |
| Salaries, PAYE, SSNIT, rent, capital | **Journal** tab with ready-made templates and approval |
| Nothing stops a one-sided entry | An entry that doesn't balance can't be saved |

---

## 2. Data model (new tables)

**`ledger_accounts`**: the chart of accounts
- `code` (unique, 4 digits), `name`, `type` (asset · liability · equity · income · cost_of_sales · expense), `group` (e.g. non-current asset, bank, current liability), `isPosting` (headings can't take entries), `isActive`.
- `systemKey` (unique, optional) marks the accounts automation needs: `receivables`, `payables`, `inventory`, `sales`, `cost_of_sales`, `tax_payable`, `stock_adjustments`, `opening_balance_equity`, `retained_earnings`.
- Normal balance and statement (BS/IS) follow from `type`; they're never typed.

**`journal_entries`**
- `number` (JNL-2026-00001, from the existing document numbering), `date`, `memo`, `branchId`.
- `source` (manual · sale · sale_reversal · payment · payment_reversal · expense · expense_reversal · stock · opening_balance), plus `sourceType` + `sourceId`.
- A **unique key on (source, sourceType, sourceId)** so a retried request can never post twice.
- `status` (draft · pending_approval · posted · reversed), `reversesId`, `createdById`, `approvedById`, `postedAt`.
- `currency`, `exchangeRate` (to GHS).

**`journal_lines`**
- `accountId`, `debit`, `credit` (GHS), `txnDebit`/`txnCredit` (original currency), `description`, `branchId`, `clientId` (receivables), `supplierId` (payables).
- Checks: amounts ≥ 0, never both sides on one line.

**`fx_rates`**: `currency`, `date`, `rate` to GHS, entered by the Account Officer. Sales, expenses and purchases can be in USD or GBP. They post at the rate for their date; with no rate they wait in the exceptions list rather than post a wrong figure.

**Settings** (in company settings): books start date, base currency (GHS), and which account each payment method pays into:

| Method | Default account |
|---|---|
| Cash | Petty Cash |
| Bank transfer, cheque, card | GCB |
| Mobile money | Mobile Money (new) |
| Other | GCB |

**Integrity, enforced in the database, not only the app:**
- A posted entry's debits must equal its credits (constraint trigger checked at commit).
- Posted entries and their lines can't be updated or deleted (trigger). Corrections are made by a reversing entry, as an auditor expects.
- Every posting runs in the **same database transaction** as the business event that caused it. A sale is never confirmed without its entry, and never the other way round.

---

## 3. Automatic posting rules

| Event in the system | Entry |
|---|---|
| Sale confirmed | Dr Receivables (client) = total · Cr Sales = subtotal · Cr Tax payable = tax |
| Sale cancelled / rejected after confirming | Reversal of the above |
| Payment posted | Dr bank/cash account of its method · Cr Receivables (client) |
| Payment reversed | Reversal |
| Stock issued on a sale or waybill | Dr Cost of sales · Cr Inventory, at the cost captured on the movement |
| Stock returned (cancelled sale/waybill) | Reversal, at the cost of the original issue |
| Goods received on a purchase | Dr Inventory · Cr Payables (supplier) |
| Stock adjustment up / down | Inventory ↔ Stock adjustments (gain/loss) |
| Stock transfer between branches | Dr Inventory (receiving branch) · Cr Inventory (sending branch): nets to zero for the company, correct per branch |
| Expense approved (general, tender-in, tender-out) | Dr the expense's account · Cr bank/cash of its payment method |
| Expense voided after approval | Reversal |

Movements with no cost (uncosted stock) and foreign-currency records with no rate are held in an **Exceptions** list for the Account Officer, never posted with a guessed value.

**Expense categories become accounts.** The expense form's category becomes a choice from the expense accounts in the chart, so every approved expense knows where it posts. There are no expenses in the database yet, so nothing needs remapping.

---

## 4. Manual journals

- **Draft → submit → approve → posted.** The approver can't be the author, the same rule transfers use.
- At least two lines, balanced, posting accounts only, date on or after the books start date.
- **Templates** that prefill the lines. The officer types amounts only:
  - Monthly salaries: Dr Salaries · Cr Salaries payable, PAYE payable, SSNIT payable
  - Pay PAYE / SSNIT / VAT: Dr the payable · Cr bank
  - Pay a supplier: Dr Payables (supplier) · Cr bank
  - Bank to bank / bank to petty cash
  - Capital introduced · loan received · loan repayment · director's current account
  - Prepaid rent and its monthly release · depreciation
- Reverse a posted journal (with a reason). That creates the mirror entry linked to it.
- Attach files (bank slips, payroll sheets) using the existing attachments.

---

## 5. Opening balances

A one-time screen as at the books start date. It's entered once, approved like a journal, then locked:
- bank and cash balances
- what each client owes (per client) and what is owed to each supplier
- inventory: taken from the stock ledger's opening balances, so the two agree
- fixed assets, loans, capital

Any difference goes to *Opening balance equity*, shown in red until it is zero.

---

## 6. Screens (new "Accounting" group in the menu)

1. **Chart of Accounts**: tree by type and group, balances, add/rename/deactivate. An account with entries can't be deleted, and system accounts can't be deactivated.
2. **Journals**: every entry, automatic and manual, filtered by date, source, account, branch and status. An entry's detail links back to its sale, payment, expense or purchase.
3. **General Ledger**: one account (or client, or supplier) over a period. It starts from the opening balance carried forward, shows a running balance, and each line opens its source.
4. **Trial Balance**: as at a date or for a period, by branch or company-wide. It shows plainly whether it balances. PDF and Excel export use the existing report engine.
5. **Exceptions**: missing exchange rates, uncosted stock, anything that couldn't post, with the fix for each.
6. **Accounting settings**: books start date, payment method → account, exchange rates, opening balances.

The User Manual gets an "Accounting" section for each screen.

---

## 7. Permissions

| Permission | Account Officer | Managing Director | Administrator |
|---|---|---|---|
| `ledger.read`: see books and reports | ✓ | ✓ | ✓ |
| `ledger.journal`: draft and submit journals | ✓ | | ✓ |
| `ledger.approve`: approve others' journals | | ✓ | ✓ |
| `ledger.manage`: chart of accounts, settings, rates, opening balances | ✓ | | ✓ |

---

## 8. Starting chart of accounts

Taken from the workbook, with its problems fixed. Codes run 1xxx assets, 2xxx liabilities, 3xxx equity, 4xxx income, 5xxx cost of sales, 6xxx expenses.

- **1000 Non-current assets:** 1010 Office equipment · 1020 Computers · 1030 Furniture & fittings · 1040 Motor vehicles · 1050 Computer software · 1090 Accumulated depreciation
- **1100 Current assets:** 1110 Inventory · 1120 Receivables (one account; clients are its breakdown) · 1130 Prepaid expenses
- **1200 Cash & cash equivalents** (heading): 1210 GCB · 1220 Access Bank · 1230 Petty Cash · 1240 Mobile Money
- **2000 Non-current liabilities:** 2010 Long-term loan
- **2100 Current liabilities:** 2110 Payables · 2120 Accrued expenses · 2130 Salaries payable · 2140 Corporate tax payable · 2150 PAYE payable · 2160 SSNIT payable · 2170 VAT & levies payable
- **3000 Equity:** 3010 Stated capital · 3020 Additional capital · 3030 Retained earnings · 3040 Director's current account · 3090 Opening balance equity
- **4000 Income:** 4010 Sales · 4020 Other income · 4030 Sales returns & refunds
- **5000 Cost of sales:** 5010 Cost of goods sold · 5020 Stock adjustments
- **6000 Expenses:** fuel · electricity · office repairs & maintenance (once) · registration & licence fees · computer expenses · insurance · rent · salaries · security · water · bank charges · transport & travel · vehicle repairs & maintenance · stationery, postage & printing · welfare & miscellaneous · communication (data, airtime, SMS packages) · vehicle insurance · SSNIT employer contribution · medical insurance · penalties (SSNIT/GRA) · depreciation · amortisation · income tax expense

Changes from the workbook:
- the per-customer accounts are gone (clients are the breakdown);
- "Purchases (Direct)" becomes Inventory + Cost of goods sold, because the stock ledger already values each sale;
- "GRA – PAYE" as an expense is dropped, because PAYE is deducted from salaries and owed (2150), not an extra cost;
- the duplicate repairs line is merged;
- "Cash & cash equivalents" becomes a heading.

---

## 9. Build order

1. Tables, constraints and triggers, permissions, the starting chart (one migration), and settings.
2. The posting service, `postEntry(tx, …)`, with the rules in §3, hooked into sales, payments, expenses, purchases receipts and `recordMovement`.
3. Journals: list, detail, manual entry with templates, approval, reversal.
4. General Ledger, Trial Balance, Exceptions, PDF/Excel export.
5. Opening balances and exchange rates.
6. User Manual section, then ship.

**Tests:**
- each posting rule and its reversal;
- a retried request posts once;
- an unbalanced or edited posted entry is refused by the database;
- the trial balance always balances after a random mix of sales, payments, receipts, transfers and expenses;
- existing module tests stay green.

---

## 10. Decisions taken by default (change any of them)

These follow the questions asked after the workbook review. Each one is easy to change before the build reaches it.

1. **Books start on 1 Jan 2026**, opening balances as at that date.
2. **The workbook's Jan–Feb 2026 entries are not imported.** They would double-count anything also entered in the system, and they don't balance entry by entry. They can be re-entered as journals if they're real.
3. **Payment methods** map as in §2.
4. **Purchases are on credit** (Cr Payables on receipt), and suppliers are paid with the *Pay a supplier* journal until supplier bills arrive in phase 3.
5. **Sales tax** posts to one *VAT & levies payable* account, matching the single tax rate on sales. On purchases, tax is added to the stock cost until we know whether input VAT is reclaimed.
6. **One set of books for the company**, with the branch on every line, so the Trial Balance can be filtered by branch.
7. The **Account Officer** role is the finance officer. The **Managing Director** (or an administrator) approves journals.
8. **Financial year January–December.** Closing a year moves profit to Retained earnings in phase 3.
9. **Payroll** is a journal template only. Calculating PAYE and SSNIT is phase 4.
10. **Tender-In / Tender-Out expenses** post like general expenses, by their category's account. Say if either means money *received* rather than spent.
