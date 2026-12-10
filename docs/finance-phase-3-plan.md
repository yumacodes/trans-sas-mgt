# Finance, phase 3: what is owed, what is in the bank, what the company owns

**Goal:** after phase 3 the Account Officer can answer three questions from the system instead of from paper and bank apps:

1. **Who do we owe, how much, and since when?** Supplier bills, paying them, and payables ageing.
2. **Who owes us, and since when?** Receivables ageing and client statements, from the books.
3. **Do the books agree with the bank, and what do we own?** Bank reconciliation, and a fixed asset register that depreciates itself.

Same access rule as phases 1 and 2: the Account Officer only (`ledger.use`, never anyone who manages users). Payroll (PAYE and SSNIT worked out per employee) stays in phase 4.

---

## As built (10 Dec 2026): where the build differs from this plan

The plan below is kept as written. Where the build differs, this section wins.

- **No "goods invoiced not received" account.** A bill can only bill goods already received. Paying a supplier before the goods arrive is a supplier payment left as credit, used on the bill later.
- **A goods bill posts only the difference from the receipt.** The receipt already posted stock, input tax and Payables at the purchase price. On approval, a price difference goes to *5030 Purchase price differences* and a tax difference to input tax. Lines for services or equipment post in full to their own account.
- **Exchange differences are separate entries.** Each bill keeps the cedi value it was posted at (goods at the receipt's rate, the rest at the bill's rate). Each payment settles its share of that; the difference from the payment's rate is a separate cedi entry to *6240 Exchange differences*. Bills and payments in dollars or pounds are refused until a rate exists for their date.
- **Earlier credit in the books** (payments made with the "Pay a supplier" journal) can be used on cedi bills only.
- **Ageing ties to the books by construction.** What isn't a sale or an open bill (opening balances, journals, goods not yet billed) shows in its own column, so the total always equals Receivables or Payables.
- **Bank matches must total exactly.** "Cleared before the statements" is only for book lines dated before the first imported statement line. Importing the same line twice is caught by a fingerprint of its date, amount, description, reference and balance.
- **A reconciliation locks its matches** up to its date. Reopening needs a reason and goes newest first.
- **Depreciation catches up.** Each month charges what is due to the month end less what was already charged, so a missed month is caught up. Assets bought before the books started spread what is left over their remaining life. Only the latest run can be undone.
- **New accounts:** 4040 Gain on disposal, 5030 Purchase price differences, 6240 Exchange differences, 6250 Cash differences, 6260 Loss on disposal. 6110 is used for bank charges and 1090 for accumulated depreciation.
- **Not built:** bills from purchasing staff, a live bank feed, and GRA capital allowances (as planned).

---

## 1. What changes for the Account Officer

| Today (after phase 2) | Phase 3 |
|---|---|
| Goods received credit the supplier, but nothing records the supplier's invoice or when it's due | **Supplier bills**: the supplier's invoice, its due date, checked against what was received |
| Suppliers are paid with the "Pay a supplier" journal, not linked to any bill | **Supplier payments** settle chosen bills; part-payments and overpayments are tracked |
| Credit purchases of services (internet, repairs, rent on credit) can only be typed as journals | A bill can be for services, posted to an expense account |
| "Outstanding Balances" covers sales only and ignores opening balances | **Aged receivables and payables** from the books: current, 1–30, 31–60, 61–90, over 90 days |
| No statement to send a client | **Client statement** PDF, printed or emailed from the app |
| Bank balance checked by eye against the bank app | **Bank reconciliation**: import the statement, match it to the books, post bank charges from it |
| Depreciation typed each month with a template; no list of what the company owns | **Fixed asset register**: each asset depreciates itself monthly; selling or scrapping one posts the gain or loss |

---

## 2. Supplier bills and payments (accounts payable)

### 2.1 Bills

A bill is the supplier's invoice. It has:
- a supplier, the supplier's invoice number (unique per supplier), bill date and **due date** (from payment terms, 30 days by default, set per supplier)
- a currency and lines, which are either:
  - **Goods**, linked to a purchase. The lines prefill from what was received and not yet billed.
  - **Services or other costs**, each with an expense or asset account (an internet bill, a repair, or equipment bought on credit)
- tax, the same way purchases have it

Statuses: **draft → approved → part paid → paid**, or **void**.

What a bill posts when approved:

| Bill line | Entry |
|---|---|
| Goods already received | Nothing more for the value: the receipt already credited Payables. A difference between the bill and the received value goes to *5030 Purchase price differences* (new) |
| Goods billed before they arrive | Dr *1150 Goods invoiced, not received* (new) · Cr Payables. Cleared when the receipt comes |
| Services or other costs | Dr the line's account, Dr Input tax · Cr Payables (supplier) |

A bill can't be approved for more goods than were ordered, and the screen shows ordered, received and billed side by side so a short delivery is obvious. That is the "three-way check".

### 2.2 Supplier payments

- **Pay** from a bill, or "Pay supplier" to settle several bills at once. Choose the bank or cash account, date, amount and reference. The amount goes to the bills ticked (oldest first by default).
- Posts **Dr Payables (supplier) · Cr the bank account**.
- Part payments leave the bill **part paid** with its balance. A payment larger than the bills is kept as **credit with the supplier** and used against the next bill.
- A payment can be reversed with a reason. That reverses the entry and reopens the bills.
- Foreign-currency bills are paid in their currency at the payment date's rate. The difference from the bill date's rate goes to *6240 Exchange differences* (new).

### 2.3 Moving from phase 2

- Payments already posted with the "Pay a supplier" journal, and suppliers' opening balances, are counted as **unallocated** on that supplier. They are matched to the oldest bills, and anything left stays as credit.
- The "Pay a supplier" template stays for one-off cases. Its description points to Supplier payments.

---

## 3. Ageing and statements

### 3.1 Aged payables

Every open bill by supplier, in columns: **Not yet due · 1–30 · 31–60 · 61–90 · Over 90 days overdue**, as at any date. Unallocated payments and credits show as negatives. The total equals *Payables* on the Statement of Financial Position, and a check line says so.

### 3.2 Aged receivables

Every client's balance from the books, aged the same way, by each sale's due date (its payment terms).
- Payments already know their sale, so they settle that sale.
- Opening balances and journal lines with a client have no sale. They are matched oldest first.
- The total equals *Receivables* on the Statement of Financial Position.

The existing "Outstanding Balances" report stays as it is for sales staff. This one is the books' view and includes opening balances.

### 3.3 Client statement

A PDF on the letterhead for one client and a date range:
- opening balance, then every sale, payment and adjustment with a running balance;
- the ageing summary at the foot;
- Print, PDF, or **send by email** from sales@ with the existing document email.

A matching **supplier statement** helps check a supplier's own statement line by line.

---

## 4. Bank reconciliation

### 4.1 Importing the statement

- Per bank or cash account: upload the bank's **CSV or Excel** statement (GCB, Access Bank, mobile money exports). The column layout is remembered per account after the first import, so later imports are one click.
- Each statement line is stored: date, description, reference, money in, money out, running balance.
- Lines already imported are recognised and skipped, so the same statement can be uploaded twice safely.
- Petty cash has no bank statement. It is counted instead: enter the cash count, and any difference posts to *6250 Cash differences* (new) with a reason.

### 4.2 Matching

- The app **suggests matches**: the same amount within 3 days, with a matching reference scoring higher. Each can be accepted, all at once or one by one.
- Several book lines can match one bank line, and the other way round (a deposit of three receipts, say).
- An unmatched bank line can become an entry in one step. This is mostly for bank charges, interest, levies and transfer fees, posted to a chosen account with *6110 Bank charges* suggested.
- An unmatched book line stays open, for example a cheque not yet presented.

Matches are stored in their own table, linking statement lines to journal lines. Posted journal lines stay untouched, as the database requires.

### 4.3 The reconciliation

For a bank account as at a date:

```
Balance per bank statement
  less  payments in the books not yet through the bank
  add   receipts in the books not yet through the bank
= Balance per books                (must equal the General Ledger)
```

Once it agrees, the Account Officer **marks the reconciliation done** for that date. Its matches then can't be undone without reopening it, with a reason. A done reconciliation prints as a PDF for the auditor. Books › Home shows each bank's last reconciled date.

---

## 5. Fixed asset register

### 5.1 Assets

Each asset has:
- a name, tag number, category and location (branch)
- purchase date, cost and supplier
- **useful life** (months), **residual value** and **method**
- the account it sits in (1010 Office equipment, 1020 Computers, and so on)

| Category (account) | Default life | Method |
|---|---|---|
| Computers (1020) | 3 years | Straight line |
| Office equipment (1010) | 5 years | Straight line |
| Furniture & fittings (1030) | 5 years | Straight line |
| Motor vehicles (1040) | 5 years | Straight line |
| Computer software (1050) | 3 years | Straight line (amortisation) |

Defaults can be changed per category and per asset. Reducing balance is offered for anyone who prefers it.

How assets get into the register:
- **From the books**: anything posted to an asset account (a bill line, an expense, a journal) shows in "Not yet in the register" until it is registered or marked as not an asset.
- **Existing assets** at the books start date are entered with the depreciation already charged. They match the opening balances.

### 5.2 Monthly depreciation

- **Run depreciation** for a month posts **one journal**: Dr *6210 Depreciation* (or *6220 Amortisation* for software) · Cr *1090 Accumulated depreciation*, with one line per asset category.
- The journal is linked to the run and can't post twice for the same month. It respects the lock date.
- Each asset's book value is kept per month. An asset stops depreciating at its residual value.
- Books › Home reminds the Account Officer when a finished month has not been run.

### 5.3 Disposal

Selling or scrapping an asset:
- charges depreciation to the date;
- posts **Dr bank (proceeds) · Dr Accumulated depreciation · Cr the asset account**;
- puts the difference on *4040 Gain on disposal* or *6260 Loss on disposal* (new).

The register then shows it as disposed, with the date and proceeds. It stays in history.

### 5.4 Reports

- **Asset register:** cost, accumulated depreciation and book value per asset, by category, as at a date. The totals must equal the Statement of Financial Position, and a check line says so.
- **Movement schedule** for the year, as the auditor expects: opening cost, additions, disposals, closing cost; the same for depreciation; then book value. Available as PDF and Excel.

---

## 6. Data model changes

New tables:
- `supplier_bills`, `supplier_bill_lines`
- `supplier_payments`, `supplier_payment_allocations` (payment ↔ bill, amount)
- `bank_statements`, `bank_statement_lines`, `bank_matches` (statement lines ↔ journal lines), `bank_reconciliations` (account, date, balances, done by and when), `bank_import_layouts` (column layout per account)
- `fixed_assets`, `asset_categories`, `depreciation_runs`, `asset_depreciation` (asset, month, amount)

Changes to existing tables:
- `suppliers.paymentTermsDays` (30)
- `clients.paymentTermsDays`, if not already there (it is read from the sale today)
- Journal sources gain `bill`, `supplier_payment`, `bank`, `depreciation` and `asset_disposal`, each unique per record as in phase 1
- New accounts:
  - *1150 Goods invoiced, not received*
  - *5030 Purchase price differences*
  - *4040 Gain on disposal*
  - *6240 Exchange differences*
  - *6250 Cash differences*
  - *6260 Loss on disposal*
- A document number series for each new record: BIL, SPY, FA

The same database rules apply: totals are checked, posted entries never change, and everything respects the lock date.

---

## 7. Screens

The Books menu becomes three groups:

- **Payables:** Bills, Supplier payments, Aged payables, Supplier statements
- **Receivables:** Aged receivables, Client statements
- **Bank and assets:** Bank reconciliation, Fixed assets, Depreciation

Books › Home gains four things:
- bills due this week and overdue
- clients over 60 days
- each bank's last reconciled date
- months not yet depreciated

The User Manual gets a page for each part.

---

## 8. Build order

Each part ships on its own, in this order, because each is useful without the next:

1. **Supplier bills and payments**, aged payables, supplier statement, and the move of phase 2 supplier payments onto bills.
2. **Aged receivables and client statements**, including emailing a statement.
3. **Bank reconciliation**: import, matching, posting from the statement, reconciliation report, petty cash count.
4. **Fixed assets**: register, "not yet in the register" list, monthly depreciation, disposal, schedules.

**Tests:**
- bill and payment postings, and their reversals;
- part payments, overpayments and credits;
- foreign-currency payment differences;
- ageing buckets on boundary days, and ageing totals equal to the ledger;
- client statement running balances;
- statement import: each bank layout, duplicates skipped;
- match suggestions; a done reconciliation can't be changed;
- depreciation: straight line and reducing balance, stopping at residual value, part months, never twice for one month;
- disposal gains and losses;
- the random-mix test from phase 2 extended with bills, payments and depreciation, so the statements still agree;
- administrators refused on every new route.

---

## 9. Decisions taken by default (change any of them)

1. **Bills and supplier payments belong to the Account Officer**, inside Books. Procurement staff keep raising purchases and receiving goods as today. Say if purchasing staff should enter bills for the Account Officer to approve.
2. **Goods are owed to the supplier when received**, as in phase 1, and the bill confirms the amount. Billed-before-received goes through *1150*.
3. **Payment terms:** 30 days for suppliers and clients unless set otherwise.
4. **Ageing counts days past the due date**, not since the invoice date.
5. **Depreciation is straight line** with the lives in §5.1, from the month after purchase, no residual value unless entered. This is accounting depreciation only. GRA capital allowances for the tax return are not worked out.
6. **One accumulated depreciation account (1090)** for everything. The register gives the per-category figures. Separate accounts per category can be added if the auditor wants them.
7. **Bank statements are uploaded by hand** (CSV or Excel). No live bank connection.
8. **Matching suggests and the Account Officer accepts.** Nothing is matched without a click.
9. **Still for later:**
   - **phase 4:** payroll (employees, PAYE and SSNIT worked out, payslips, the salaries journal written by the system);
   - **afterwards, if wanted:** the monthly GRA VAT return worksheet, budgets against actuals, and recurring bills.
