# Finance, phase 2: financial statements

**Goal:** produce the three statements the workbook was meant to produce: the **Income Statement**, the **Statement of Financial Position** and the **Statement of Cash Flows**. They come straight from the phase 1 ledger, so they are always current and always agree with the Trial Balance. Nobody types a figure into a statement. Phase 2 also finishes what phase 1 left out (journal templates, journal attachments, PDF of the books) and adds a **lock date**, so issued statements can't change afterwards.

Same access rule as phase 1: only the Account Officer (`ledger.use`, never anyone who manages users).

---

## As built (11 Dec 2026): where the build differs from this plan

The plan below is kept as written. Where the build differs, this section wins.

- **Journal lines name the client or supplier.** On a Receivables line the form asks which client, and on a Payables line which supplier. Without this, "Pay a supplier" would not reduce that supplier's balance in the per-supplier list.
- **Opening entries are not cash flows.** Opening balance journals, and any entry against *3090 Opening balance equity* (such as opening stock), count as cash at the start, never as a cash flow.
- **Cash flow classes at the start:** equipment, vehicles and software are investing. Loans, capital, retained earnings and the director's current account are financing. Everything else, including accumulated depreciation, is operating. Each can be changed on the account.
- **The tax estimate is company-wide.** It is shown when the Income Statement covers the whole company in one column, not per branch or month by month.
- **The lock date must be before today.** Today is still being recorded.
- **Templates the app links to can't be removed** (salaries, depreciation, tax provision); they can still be edited.
- **Books home is the first page of Books.** The menu gains Home, Income Statement, Financial Position, Cash Flows and Templates.

---

## 1. What changes for the Account Officer

| Today (workbook) | Phase 2 |
|---|---|
| Income Statement typed line by line, mostly empty | Built from the ledger for any period, with a comparison column |
| SOFP has headings only | Assets, liabilities and equity as at any date. It shows plainly whether it balances |
| Cash flow sheet is blank | Statement of Cash Flows for any period, tied to the cash and bank balances |
| Corporate tax typed as 25% of profit | Tax provision posted with a template; until it is posted, the statement shows a 25% estimate, marked as not posted |
| Year-end profit moved by hand | Profit for the year appears in equity by itself. Earlier years roll into Retained earnings without a closing entry |
| Old months can be edited at any time | A **lock date**: nothing can be posted on or before it, so issued statements stay true |
| Salaries, PAYE, depreciation typed line by line | **Templates** prefill the lines; only amounts are typed |

---

## 2. The statements

Every amount opens the General Ledger for that account and period, so any figure can be traced to its sales, payments and journals. Every statement has **Print/PDF** (company letterhead, using the existing report engine) and **Excel**.

### 2.1 Income Statement (for a period)

Layout follows the workbook:

```
Revenue                     Sales, Other income, less Sales returns & refunds
  = Net revenue
Cost of sales               Cost of goods sold, Stock adjustments
  = Gross profit                (gross margin %)
Operating expenses          one line per expense account with a balance
  = Operating profit
Income tax expense          account 6230, kept below the line
  = Net profit (loss)
```

- **Period:** this month, this quarter, this year, last year or any dates.
- **Comparison column:** the previous period of the same length or the same period last year, with the change.
- **Monthly view:** one column per month of the year plus a total, for spotting trends.
- **Branch:** company-wide or one branch, since every line carries its branch.
- Accounts with no movement in either column are hidden. A switch shows them.
- **Tax estimate:** if nothing is posted to Income tax expense for the period, a grey line shows *Estimated corporate tax at 25%: GHS x (not posted)*, with a button that opens the tax provision template prefilled. The rate is a setting.

### 2.2 Statement of Financial Position (as at a date)

```
Non-current assets          equipment, computers, vehicles …, less Accumulated depreciation
Current assets              Inventory, Stock in transit, Receivables, Input tax, Prepayments
Cash & cash equivalents     GCB, Access Bank, Petty Cash, Mobile Money
  = Total assets
Non-current liabilities     Long-term loan
Current liabilities         Payables, Salaries / PAYE / SSNIT / VAT payable, Accrued expenses
Equity                      Stated capital, Additional capital, Director's current account,
                            Opening balance equity (red if not zero),
                            Retained earnings brought forward, Profit for the year
  = Total equity & liabilities
```

- **Profit for the year** is the income statement total from the start of the financial year to the date. **Retained earnings brought forward** is account 3030 plus all profit from earlier financial years. No closing journal is needed, and a statement for any date is right.
- **Comparison column:** the end of the previous financial year (or the books start date in the first year).
- **Company-wide only.** Cash, capital and loans aren't held per branch, so a per-branch balance sheet would mislead. The Income Statement is the per-branch view.
- A banner shows whether total assets equal total equity and liabilities. It always should; if not, something bypassed the ledger, and the banner says so.
- Receivables and Payables open a **per-client / per-supplier breakdown** as at the date. Each row opens that client's or supplier's ledger.

### 2.3 Statement of Cash Flows (for a period, direct method)

The direct method lists where money actually came from and went to. It is easier to read than the indirect method and can be built exactly from the ledger: every line on a cash or bank account is classified by the account on the other side of its entry.

```
Operating activities
  Cash received from customers          (other side: Receivables, Sales)
  Other income received
  Paid to suppliers                     (other side: Payables, Inventory)
  Paid for operating expenses           (other side: expense accounts)
  Salaries, PAYE and SSNIT paid
  Taxes paid                            (VAT, corporate tax)
Investing activities
  Equipment, vehicles and software bought / sold
Financing activities
  Capital introduced, loans received and repaid, director's account
Net change in cash
Cash at the start of the period
Cash at the end of the period           = SOFP cash & cash equivalents, checked
```

- Money moved between the company's own banks (GCB to Petty Cash) isn't a cash flow and is left out.
- Each account has a **cash flow class** (operating, investing or financing), set by default from its group: non-current assets go to investing, non-current liabilities and capital to financing, everything else to operating. The Account Officer can change it on the account, for example to make *Director's current account* operating.
- An entry with several other-side accounts is split in proportion to their amounts.
- An **indirect-method reconciliation** (profit to net operating cash) sits under the statement as a check, collapsed by default.

---

## 3. Lock date (closing a period)

- One setting: **Books locked up to** (a date). The database refuses any entry dated on or before it, whether automatic or manual. Like the balance check, this is enforced by a trigger, not only by the app.
- Moving the lock date forward is a confirmed action with an audit entry. Moving it back is allowed, with a reason, so a mistake can be corrected openly.
- **Automatic postings into a locked period** (for example a payment recorded today but dated last month, or a reversal of an old sale) post on the first open day instead, and the memo states the original date. The business record keeps its real date; only the accounting date moves.
- **Held entries** (missing rate or cost) dated in a locked period are resolved the same way.
- **Year end** is then: post depreciation and the tax provision, check Exceptions is empty, lock the year, print the three statements. No closing journal is needed (§2.2).

---

## 4. Finishing phase 1

- **Journal templates** that prefill the lines. The officer types amounts only:
  - Monthly salaries: Dr Salaries, SSNIT employer · Cr Salaries payable, PAYE payable, SSNIT payable
  - Pay salaries / PAYE / SSNIT / VAT: Dr the payable · Cr bank
  - Pay a supplier: Dr Payables (supplier) · Cr bank
  - Bank to bank, bank to petty cash
  - Capital introduced · loan received · loan repayment · director's current account
  - Prepaid rent and its monthly release
  - Depreciation, amortisation
  - **Corporate tax provision**: Dr Income tax expense · Cr Corporate tax payable
- Templates are stored rows the Account Officer can add to and edit, not hard-coded.
- **Attachments on journals** (bank slips, payroll sheets), using the existing attachments.
- **PDF** for the Trial Balance, General Ledger and a single journal.

---

## 5. Books home (dashboard)

The "Books" menu item opens a summary page instead of going straight to Journals:

- **This year so far:** net revenue, gross margin %, operating expenses, net profit.
- **Now:** cash and bank balance per account, what clients owe, what is owed to suppliers, input tax recoverable, VAT payable.
- **Monthly chart:** revenue, expenses and profit for the last 12 months.
- **Top expenses** this year.
- **Needs attention:** Exceptions count, Opening balance equity not zero, months not yet locked.

Every figure opens the statement or ledger behind it.

---

## 6. Data model changes (one migration)

- `ledger_accounts.cashFlowClass`: operating, investing or financing, filled from the group, editable.
- New system key **`income_tax`** on *6230 Income tax expense*, so the statements can keep it below the line wherever it is renamed. **`corporate_tax_payable`** on 2140, for the template.
- `ledger_settings`: `lockedUntil` (date, empty to start) and `corporateTaxRate` (25%), plus `financialYearStartMonth` (January). The financial year was a fixed default in phase 1.
- Lock trigger on `journal_entries`: refuse an insert, or a change to posted, dated on or before `lockedUntil`.
- `journal_templates`: name, memo, lines (account, side, description). Seeded with the list in §4.
- Journal attachments reuse the existing attachments table with a `journal` owner type.

There are no new figures to store. The statements are queries over posted journal lines.

---

## 7. Screens

New items in the Books group: **Home** (§5), **Income Statement**, **Financial Position**, **Cash Flows**, **Templates**. Settings gains the lock date, tax rate and financial year. Chart of Accounts gains the cash flow class. Journals gains "From template…", attachments and PDF.

The User Manual "Books" section gets a page for each new screen and a **year-end checklist**.

---

## 8. Build order

1. Migration: cash flow class, system keys, settings, lock trigger, templates table with seeds.
2. Statement service, `buildStatement(kind, period, options)`. One query per statement over posted lines, grouped by account (and month for the monthly view), plus the profit roll-up for equity.
3. Income Statement and Financial Position screens, with drill-down and comparison.
4. Cash flow classifier and the Statement of Cash Flows, with its reconciliation.
5. PDF and Excel for all three statements, Trial Balance and General Ledger.
6. Lock date in settings and posting (first-open-day rule).
7. Templates, journal attachments, journal PDF.
8. Books home.
9. User Manual and year-end checklist, then ship.

**Tests:**
- the statements agree with each other after a random mix of sales, payments, receipts, transfers, expenses and journals:
  - assets equal liabilities plus equity, at every month end
  - Income Statement profit equals Profit for the year
  - cash flow closing cash equals SOFP cash
  - Trial Balance totals match (the phase 1 random-mix test, now built)
- income tax sits below operating profit; the estimate appears only when nothing is posted;
- profit from an earlier year moves into Retained earnings brought forward;
- bank-to-bank moves don't appear in cash flows;
- the database refuses an entry dated in a locked period, and automatic postings move to the first open day;
- admins are refused every new route and screen;
- existing tests stay green.

---

## 9. Decisions taken by default (change any of them)

1. **Direct-method cash flow**, with the indirect reconciliation as a check underneath.
2. **No closing journal at year end.** Profit rolls into Retained earnings in the report. Locking the year is the close.
3. **Corporate tax is not posted automatically.** It is estimated at 25% on the statement until the Account Officer posts the provision.
4. **The SOFP and cash flow are company-wide.** Only the Income Statement can be filtered by branch.
5. **Comparison:** the Income Statement compares with the previous period; the SOFP compares with the last financial year end.
6. **Automatic postings into a locked period** move to the first open day, rather than being refused or held.
7. **Financial year January–December**, now a setting.
8. **Still for later (phase 3):** supplier bills and paying them (instead of the Pay a supplier template), a fixed asset register with automatic monthly depreciation, bank reconciliation against statements, and receivables/payables ageing from the ledger. **Phase 4:** payroll that calculates PAYE and SSNIT.
