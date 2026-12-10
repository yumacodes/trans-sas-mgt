# Finance, phase 4: payroll

> **Built (December 2026).** Differences from the plan below:
> - **No voluntary Tier 3** relief yet. Chargeable income is pay less employee SSNIT only.
> - **Loan repayments are lines on the run** (kind "loan"), not a separate `loan_repayments` table. A loan's balance counts approved runs only.
> - **Payments of what a run owes** are their own records (`payroll_payments`), posted straight from the run, not through journal templates. A payment can be removed (its journal is reversed) and the run reopened once none are left.
> - **Rates apply from the first of a month.** The run picks the latest rates starting on or before the month.
> - **SSNIT on allowances** is a tick on the rates rather than on the employee.
> - **The first run can be for any month up to the current one;** after it, months go in order and a new month can't start while the last is a draft.
> - The SSNIT, PAYE, Tier 2 and bank files are Excel in a plain layout; GRA's and SSNIT's portal templates may need their columns reordered.

**Goal:** after phase 4 the Account Officer runs the monthly payroll in the system instead of a spreadsheet. The system works out PAYE and SSNIT for each employee, produces the payslips and the GRA and SSNIT returns, and writes the salaries journal itself. Today salaries go in with the "Monthly salaries" journal template, typed from figures worked out elsewhere.

Same access rule as phases 1 to 3: the Account Officer only (`ledger.use`, never anyone who manages users). Salaries are the most sensitive figures in the company, so nobody else sees them, administrators included. Payroll is one new tab under **Accounting**, which can be shown or hidden on the Account Officer role like the other Accounting pages.

---

## 1. What changes for the Account Officer

| Today | After phase 4 |
|---|---|
| Salaries worked out in a spreadsheet, PAYE and SSNIT by hand | Each employee's pay, PAYE and SSNIT worked out by the system from the rates in force |
| "Monthly salaries" journal typed in | The payroll run posts the salaries journal itself, by branch |
| Payslips made elsewhere | Payslips as PDF, printed or emailed to each employee |
| GRA and SSNIT returns prepared by hand | PAYE return, SSNIT contribution report and Tier 2 schedule produced each month |
| Bank transfer list typed out | Bank payment schedule per bank, in Excel |
| Salary advances and loans tracked on paper | Deducted from pay each month until repaid |

---

## 2. Employees

A payroll employee is a person the company pays, whether or not they sign in to the app. An employee can be linked to a user account (so phase 4's optional "My payslips" works), but doesn't have to be. Drivers, cleaners and security staff often have no login.

**Each employee holds:**
- staff number (from the document numbers, e.g. `EMP-0001`), full name, branch, job title, start date, and end date when they leave
- Ghana Card number (it is also their TIN for GRA), SSNIT number, and Tier 2 trustee
- bank name, branch and account number, or "paid in cash" or by mobile money
- basic salary per month
- regular allowances, each named and marked taxable or not (transport, rent, responsibility, and so on)
- whether they are resident for tax (non-residents pay a flat rate), and whether they are exempt from SSNIT (for example already on pension)

**Who sees it:** the Account Officer only. The audit log records every change to pay, bank details and tax numbers, with the old and new value. Bank account numbers are shown masked except on the form and the bank schedule.

---

## 3. The monthly payroll run

1. **Start the month.** Payroll › New run, choose the month. Every active employee is added with their basic salary and regular allowances.
2. **This month's changes.** For each employee add one-off items: overtime, bonus, arrears, unpaid leave (days), or a one-off deduction. Loan and advance repayments are added by themselves.
3. **Check.** The run shows each employee's gross pay, SSNIT, taxable pay, PAYE, other deductions and net pay, and the totals. Anything unusual is flagged: net pay below zero, a missing SSNIT number, missing bank details, pay that changed more than 20% from last month.
4. **Approve.** The run locks and posts the salaries journal (section 5). Payslips are ready.
5. **Pay.** Record the bank payment of net pay (one payment, or one per bank), PAYE to GRA by the 15th of the next month, SSNIT Tier 1 by the 14th, and Tier 2 to the trustee. Each payment is a journal from a template, already filled in from the run.

A run can be reopened before any of its payments are recorded. Reopening reverses its journal. Months go in order, one run per month. A correction after payment goes in the next month as arrears or a deduction.

---

## 4. How pay is worked out

All rates live in **Payroll › Settings**, each with the date it applies from, so a change in the law is a new row, not a code change, and past months keep the rates they were run with.

**SSNIT** (on basic salary, between the monthly floor and ceiling):

| | Rate | Goes to |
|---|---|---|
| Employee | 5.5% | deducted from pay |
| Employer | 13% | company cost |
| Tier 1 | 13.5% of the 18.5% | SSNIT |
| Tier 2 | 5% of the 18.5% | the employee's Tier 2 trustee |

The 2026 floor is GH¢587.79 and the ceiling GH¢69,000 a month, so basic salary above the ceiling attracts no more SSNIT.

**PAYE** (resident individuals, monthly bands, from 1 September 2026 under Act 1178):

| Chargeable income | Rate |
|---|---|
| First GH¢588 | 0% |
| Next GH¢80 | 5% |
| Next GH¢100 | 10% |
| Next GH¢2,900 | 17.5% |
| Next GH¢16,000 | 25% |
| Next GH¢30,332 | 30% |
| Above GH¢50,000 | 35% |

Chargeable income = basic salary + taxable allowances + overtime + bonus (see below) − employee SSNIT − any voluntary Tier 3 contribution (up to the allowed limit).

**Special rules, each a setting:**
- **Bonus:** up to 15% of annual basic salary is taxed at a flat 5% on its own; any excess is added to that month's chargeable income.
- **Overtime** for junior staff: taxed at 5% up to 50% of monthly basic, 10% on the rest. Who counts as junior staff is a tick on the employee.
- **Non-residents:** a flat 25% on all pay, no bands.
- **Unpaid leave:** basic salary reduced by days ÷ working days in the month.

These figures come from the GRA PAYE table and SSNIT's 2026 notice. The Account Officer should check them, and the special rules, with the company's tax adviser before the first live run. The system shows the rates in force on every run, and each payslip records the rates it used.

**Rounding:** to the pesewa per employee, so the journal always balances.

---

## 5. What the run posts

One journal per run, with lines split by the employee's branch:

| Account | Debit | Credit |
|---|---|---|
| 6080 Salaries | gross pay (basic, allowances, overtime, bonus) | |
| 6180 SSNIT employer contribution | employer 13% | |
| 2130 Salaries payable | | net pay |
| 2150 PAYE payable | | PAYE |
| 2160 SSNIT payable | | Tier 1 (13.5%) |
| **2165 Tier 2 pension payable** (new) | | Tier 2 (5%) |
| **1160 Staff loans & advances** (new) | | repayments deducted |
| 2180 Other payroll deductions (new) | | any other deduction paid on to someone else |

Giving an employee a loan or advance is a payment: Dr 1160 Staff loans & advances, Cr bank. Paying net salaries clears 2130. Paying GRA clears 2150, SSNIT clears 2160 and the trustee clears 2165. The Financial Position shows anything still owed to GRA, SSNIT or staff.

The existing "Monthly salaries" journal template stays for anyone who prefers it, but Books Home warns if a month has both a payroll run and a salaries journal.

---

## 6. Loans and advances

- Record a loan or salary advance against an employee: amount, date paid, and the monthly repayment (or the number of months).
- Each run deducts the repayment until the balance is cleared. The last repayment takes only what is left.
- A repayment can be skipped or changed for one month from the run, with a reason.
- The employee screen shows each loan's balance. The total agrees with account 1160.

---

## 7. Reports and documents

| Document | For | Format |
|---|---|---|
| Payslip | each employee | PDF on the letterhead; print or email from sales@ |
| Payroll register | the month's full table, by branch | Print, PDF, Excel |
| PAYE monthly return | GRA | Excel/CSV in the GRA layout, plus PDF |
| SSNIT contribution report | SSNIT Tier 1 | Excel/CSV in the SSNIT layout |
| Tier 2 schedule | each trustee | Excel per trustee |
| Bank payment schedule | the bank | Excel per bank: name, account, amount |
| Annual PAYE reconciliation | GRA, year end | Excel per employee, twelve months |
| Employee pay history | the employee file | each month's gross, deductions, net |

Every report's totals are checked against the posted journal, the same way phase 3's reports are checked against the Financial Position.

---

## 8. Data model changes

New tables (migration on production first, as before):
- `employees`: the fields in section 2; optional link to `user_profiles`.
- `employee_allowances`: name, amount, taxable, active.
- `payroll_settings_rates`: rate tables with an effective date (PAYE bands, SSNIT rates and limits, bonus, overtime and non-resident rules).
- `payroll_runs`: month, status (draft, approved, paid), the journal it posted, who approved it.
- `payroll_lines`: one per employee per run, holding every figure worked out and the rates used, so a past payslip never changes.
- `payroll_line_items`: one-off additions and deductions.
- `employee_loans` and `loan_repayments`.

New accounts: 1160 Staff loans & advances, 2165 Tier 2 pension payable, 2180 Other payroll deductions. New system keys for 6080, 6180, 2130, 2150 and 2160 so the run finds them. New document types: employee (EMP) and payroll run (PAY). New journal source: `payroll`.

The database refuses a second run for the same month, a negative net pay on an approved run, and changes to an approved run's lines.

---

## 9. Screens

Under **Accounting** (Account Officer only):
- **Payroll:** the list of runs; the current run with its table, flags and totals; Approve, Reopen, and the payment buttons.
- **Employees:** list, the employee form, allowances, loans, and pay history.
- **Payroll settings:** rates with their dates, the default pay day, and which accounts the run posts to.
- Payroll reports from section 7, from the run.
- Accounting Home gains: "Payroll for [month] not run yet", "PAYE / SSNIT for [month] not paid" before their due dates, and "employees missing a Ghana Card or SSNIT number".

---

## 10. Build order

Each part can ship on its own:
1. **Employees and settings:** employee records, allowances, the rate tables seeded with the 2026 figures.
2. **The run:** calculation, flags, approval and the journal, with tests that check the calculation against worked examples from the tax adviser.
3. **Payslips and reports:** payslip PDF and email, register, PAYE, SSNIT, Tier 2 and bank schedules.
4. **Loans and advances.**
5. **Annual reconciliation and Accounting Home alerts.**

---

## 11. Decisions taken by default (change any of them)

1. **Account Officer only.** Nobody else, administrators included, sees salaries. Employees can't see their own payslips in the app unless choice 2 is turned on.
2. **"My payslips" is not built in phase 4.** Payslips are emailed. It can be added later for employees who have a login, showing only their own.
3. **Employees are separate from user accounts.** A user can be linked to an employee, but staff without a login can still be paid.
4. **SSNIT is worked out on basic salary only,** not allowances, which is the usual practice. If the company's contracts say otherwise this is a setting.
5. **One run per month, all branches together.** Branch figures come from the journal lines, not separate runs.
6. **No direct bank or GRA upload.** The system produces the files; the Account Officer uploads them to the bank, GRA and SSNIT portals.
7. **Rates seeded from GRA and SSNIT's 2026 figures,** to be confirmed by the tax adviser before the first live run (section 4).
8. **No leave balances or attendance.** Unpaid leave is entered as days on the run; the Leave tab stays as it is.

Sources for the 2026 figures: [GRA – PAYE](https://gra.gov.gh/domestic-tax/tax-types/paye/), [Mercans – Ghana PAYE from 1 September 2026](https://mercans.com/resources/statutory-alerts/ghana-revised-personal-income-tax-paye-rates-1st-september-2026/), [CRS – Ghana social security ceiling 2026](https://www.crs.co.za/crs-news-flash-14-january-2026-ghana-social-security-contributions-ceiling-2026/), [GroConsult – SSNIT contribution caps 2026](https://groconsult.com/ghana-payroll-2026-navigating-the-new-ssnit-contribution-caps/).
