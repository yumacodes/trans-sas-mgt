import type { LucideIcon } from 'lucide-react';
import {
  ArrowLeftRight,
  Banknote,
  BookOpenCheck,
  BarChart3,
  Boxes,
  Building2,
  CalendarDays,
  ClipboardCheck,
  Factory,
  FileSignature,
  FileText,
  Gavel,
  Globe,
  KeyRound,
  LayoutDashboard,
  MessagesSquare,
  Package,
  Rocket,
  Share2,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Truck,
  UserCog,
  Users,
  Wallet,
} from 'lucide-react';
import type { Permission } from '@tsm/shared';

/**
 * The user manual: one section per tab, in menu order. Each section says what the tab is
 * for, how its records move from status to status (the animated flow), and step-by-step
 * guides. Keep it in step with the screens: button names are quoted exactly as they appear.
 */

export interface FlowStep {
  label: string;
  /** What happens at this step, shown when it is highlighted. */
  note: string;
}

export interface Flow {
  title: string;
  steps: FlowStep[];
  /** Ways out of the main path (rejected, cancelled…), with the step they leave from. */
  exits?: { after: number; label: string; note: string }[];
}

export interface Guide {
  title: string;
  steps: string[];
  tip?: string;
}

export interface ManualSection {
  id: string;
  group: string;
  title: string;
  icon: LucideIcon;
  /** The tab this section describes. */
  to?: string;
  /** Shown to people holding any of these; omitted = everyone. */
  anyOf?: Permission[];
  summary: string;
  /** Who typically does the work here. */
  who?: string;
  flows?: Flow[];
  guides: Guide[];
  goodToKnow?: string[];
}

export const MANUAL_GROUPS = [
  'Getting started',
  'Overview',
  'Sales & Delivery',
  'Records',
  'Communication',
  'Accounting',
  'Expenses',
  'Stock Management',
  'Reports',
  'Staff',
  'Administration',
] as const;

export const MANUAL: ManualSection[] = [
  /* ───────────── Getting started ───────────── */
  {
    id: 'getting-started',
    group: 'Getting started',
    title: 'Signing in and finding your way',
    icon: Rocket,
    summary:
      'Everything in the app follows the same pattern: a list for each tab, a record that opens in a panel with tabs, and buttons that only appear when you are allowed to use them.',
    flows: [
      {
        title: 'Your first sign-in',
        steps: [
          { label: 'Sign in', note: 'Use your username or company email, and the temporary password your administrator gave you.' },
          { label: 'Choose a password', note: 'The first time, the app asks you to replace the temporary password before anything else.' },
          { label: 'Start working', note: 'The menu shows only the tabs your role allows. Ask your administrator if one you need is missing.' },
        ],
      },
    ],
    guides: [
      {
        title: 'Sign in',
        steps: [
          'Open the app and enter your username or company email address.',
          'Enter your password. Staff with a Trans-SAS mailbox use their mailbox password.',
          'Press "Sign in".',
        ],
        tip: 'Forgot your password? Choose "Forgot password", enter your email and username, and your administrator is told to give you a temporary one.',
      },
      {
        title: 'Find anything quickly',
        steps: [
          'Press Ctrl K (⌘K on a Mac) or "/" anywhere in the app.',
          'Type part of a page name, client, item code or document number.',
          'Pick a result with the arrow keys and Enter, or click it.',
        ],
      },
      {
        title: 'Work with a list',
        steps: [
          'Type in the search box above a list to narrow it down.',
          'Use the filter buttons (Status, Branch, dates…) to show only what you need.',
          'Click a column heading to sort by it, and click a row to open the record.',
          'Use the "…" at the end of a row for quick actions such as Print or Download PDF.',
        ],
      },
      {
        title: 'Read a record',
        steps: [
          'A record opens in a panel. The tabs across the top hold its Details, Files, History, and on documents Email and WhatsApp.',
          'The buttons at the bottom are the next steps you are allowed to take, for example "Confirm sale".',
          '"History" lists every change, who made it and when.',
        ],
      },
      {
        title: 'Print, download, email or WhatsApp a document',
        steps: [
          'Open the document and press "Print", or use "Download PDF" in the "…" menu.',
          'To send it, open the "Email" or "WhatsApp" tab, check the address or number, write the message and send. The PDF is attached for you.',
        ],
      },
    ],
    goodToKnow: [
      'For security you are signed out after 10 minutes without activity. A warning appears a minute before; press "Stay signed in" to carry on.',
      'The bell at the top shows notifications: approvals waiting for you, low stock, transfers on their way and more. Click one to open the record.',
      'You only see records of the branches you are assigned to, unless your role covers every branch.',
      'Nothing is deleted silently: most mistakes are fixed by cancelling, reversing or voiding, so the history stays complete.',
    ],
  },

  /* ───────────── Overview ───────────── */
  {
    id: 'dashboard',
    group: 'Overview',
    title: 'Dashboard',
    icon: LayoutDashboard,
    to: '/',
    anyOf: ['dashboard.view'],
    summary: 'A summary of the business: sales, money received, what is owed, stock alerts and recent activity for the branches you can see.',
    guides: [
      {
        title: 'Read the dashboard',
        steps: [
          'The figures at the top cover the current period for your branches.',
          'Charts show the trend over recent months; hover over a bar or point to see its value.',
          'Click a card or alert to open the list behind it, for example low-stock items.',
        ],
      },
    ],
  },

  /* ───────────── Sales & Delivery ───────────── */
  {
    id: 'proforma',
    group: 'Sales & Delivery',
    title: 'Proforma',
    icon: FileText,
    to: '/proforma',
    anyOf: ['proformas.read'],
    who: 'Sales staff',
    summary: 'A proforma is a quotation for a customer. It does not change stock and does not count as a sale until you turn it into one.',
    flows: [
      {
        title: 'Life of a proforma',
        steps: [
          { label: 'Draft', note: 'Being prepared. You can edit everything.' },
          { label: 'Issued', note: 'Sent to the customer: by email or WhatsApp from its tab, or marked issued.' },
          { label: 'Accepted', note: 'The customer agreed. Press "Create sale" to raise the sale from it.' },
        ],
        exits: [
          { after: 1, label: 'Rejected', note: 'The customer declined; record it with a reason.' },
          { after: 1, label: 'Expired', note: 'The offer passed its validity date.' },
        ],
      },
    ],
    guides: [
      {
        title: 'Create a proforma',
        steps: [
          'Press "New Proforma".',
          'Choose the customer. Start typing to pick an existing client, or type a new name and details.',
          'Press "Add item" for each line, pick the item and enter the quantity. The price fills in from the catalogue and can be changed.',
          'Check the totals, add any notes, and save.',
        ],
      },
      {
        title: 'Send it to the customer',
        steps: [
          'Open the proforma and go to the "Email" or "WhatsApp" tab.',
          'Check the address or number and the message, then send. The PDF is attached.',
          'A draft becomes Issued once it has been sent.',
        ],
      },
      {
        title: 'Turn it into a sale',
        steps: ['Open the accepted proforma.', 'Press "Create sale". A draft sale opens with the same customer and items.', 'Check it and confirm the sale.'],
      },
    ],
  },
  {
    id: 'website-requests',
    group: 'Sales & Delivery',
    title: 'Website Requests',
    icon: Globe,
    to: '/website-requests',
    anyOf: ['proformas.read'],
    summary: 'Quotation requests customers send from the public website. Each arrives as a draft proforma marked as sent from the website.',
    guides: [
      {
        title: 'Answer a website request',
        steps: [
          'The number beside "Website Requests" in the menu shows how many are waiting.',
          'Open a request and check the customer’s details and the items they asked for.',
          'Adjust quantities and prices, then send it as a proforma from its "Email" or "WhatsApp" tab.',
        ],
        tip: 'Only items marked "Listed on the website" in Stock Items appear in the public catalogue.',
      },
    ],
  },
  {
    id: 'tenders',
    group: 'Sales & Delivery',
    title: 'Tender Price Schedule',
    icon: Gavel,
    to: '/tender-schedule',
    anyOf: ['tenders.read'],
    who: 'Sales and administrative staff',
    summary: 'The priced list of items you submit for a tender. It is not a sale and does not change stock; it is marked awarded only when the award arrives.',
    flows: [
      {
        title: 'Life of a price schedule',
        steps: [
          { label: 'Draft', note: 'Prices and items being prepared.' },
          { label: 'Submitted', note: 'Handed in for the tender before the submission deadline.' },
          { label: 'Accepted', note: 'The buyer accepted the schedule.' },
          { label: 'Awarded', note: 'The contract was awarded. You can now create the acceptance letter and the sale.' },
        ],
        exits: [
          { after: 1, label: 'Rejected', note: 'The buyer turned the schedule down.' },
          { after: 2, label: 'Not awarded', note: 'Another bidder won the contract.' },
          { after: 0, label: 'Cancelled', note: 'Withdrawn before or after submission.' },
        ],
      },
    ],
    guides: [
      {
        title: 'Prepare a price schedule',
        steps: [
          'Press "New price schedule".',
          'Enter the buyer, the tender reference and the submission deadline.',
          'Press "Add item" for each line and enter quantities and prices.',
          'Save, then print or download the PDF to submit with the tender.',
        ],
      },
      {
        title: 'After the award',
        steps: [
          'Open the schedule and record the outcome.',
          'When it is awarded, press "Acceptance letter" to prepare your letter accepting the award.',
          'Press "Create sale" to raise the sale with the same items.',
        ],
      },
    ],
  },
  {
    id: 'sales',
    group: 'Sales & Delivery',
    title: 'Sales',
    icon: ShoppingCart,
    to: '/sales',
    anyOf: ['sales.read'],
    who: 'Sales staff',
    summary: 'An invoice to a customer. A draft changes nothing; confirming the sale takes its stock off the branch and opens it for payment.',
    flows: [
      {
        title: 'Life of a sale',
        steps: [
          { label: 'Draft', note: 'Being prepared. Nothing has changed in stock yet.' },
          { label: 'Confirmed', note: 'Stock is taken off the branch, the sale can no longer be edited, and payments can be recorded.' },
          { label: 'Accepted', note: 'The customer accepted the goods and the invoice.' },
        ],
        exits: [
          { after: 1, label: 'Rejected', note: 'The customer rejected it; give the reason. Its stock goes back to the branch.' },
          { after: 1, label: 'Cancelled', note: 'Called off, with a reason. Its stock goes back to the branch.' },
        ],
      },
    ],
    guides: [
      {
        title: 'Create and confirm a sale',
        steps: [
          'Press "New sale", or "Create sale" from a proforma or price schedule.',
          'Choose the customer and branch, add the items and check the due date.',
          'Save it as a draft, then press "Confirm sale" when it is final.',
        ],
        tip: 'If there isn’t enough stock at the branch, confirming is refused and tells you what is available.',
      },
      {
        title: 'Take a payment on it',
        steps: ['Open the confirmed sale.', 'Press "Record payment", enter the amount, method and reference, and save.', 'The balance due goes down; a receipt can be printed from Payment.'],
      },
      {
        title: 'Deliver it',
        steps: ['Open the confirmed sale.', 'Press "Make waybill". A waybill opens with the sale’s items and delivery address.', 'Dispatch it from the Way Bill tab.'],
      },
    ],
  },
  {
    id: 'waybills',
    group: 'Sales & Delivery',
    title: 'Way Bill',
    icon: Truck,
    to: '/waybills',
    anyOf: ['waybills.read'],
    who: 'Logistics staff',
    summary: 'Delivery notes that go with the goods. A waybill for a sale only records the delivery; one without a sale takes stock off when it is dispatched.',
    flows: [
      {
        title: 'Life of a waybill',
        steps: [
          { label: 'Draft', note: 'Items, delivery address and transport details being prepared.' },
          { label: 'Dispatched', note: 'The goods have left. A waybill without a sale takes its stock off now.' },
          { label: 'Delivered', note: 'Enter the name of the person who received the goods.' },
          { label: 'Accepted', note: 'The customer accepted the delivery.' },
        ],
        exits: [
          { after: 2, label: 'Rejected', note: 'The customer refused the delivery; give the reason.' },
          { after: 0, label: 'Cancelled', note: '"Cancel waybill" before or after dispatch.' },
        ],
      },
    ],
    guides: [
      {
        title: 'Deliver goods',
        steps: [
          'Press "New waybill", or "Make waybill" from a sale.',
          'Check the items, the delivery address, the carrier and the vehicle number.',
          'Press "Print" and send the printed waybill with the goods.',
          'Press "Dispatch" when the goods leave, and "Mark delivered" when they arrive.',
        ],
      },
    ],
  },
  {
    id: 'acceptance',
    group: 'Sales & Delivery',
    title: 'Acceptance Letter',
    icon: FileSignature,
    to: '/acceptance-letters',
    anyOf: ['acceptance.read'],
    who: 'Administrative staff',
    summary: 'Your letter accepting a contract award. It stays a draft until you mark it issued.',
    flows: [
      {
        title: 'Life of an acceptance letter',
        steps: [
          { label: 'Draft', note: 'The letter is written and can be edited.' },
          { label: 'Issued', note: 'Sent to the buyer.' },
          { label: 'Accepted', note: 'The buyer acknowledged it.' },
        ],
        exits: [
          { after: 1, label: 'Rejected', note: 'The buyer did not accept it.' },
          { after: 0, label: 'Cancelled', note: '"Cancel letter" if it is no longer needed.' },
        ],
      },
    ],
    guides: [
      {
        title: 'Write an acceptance letter',
        steps: [
          'Press "New acceptance letter", or "Acceptance letter" on an awarded price schedule.',
          'Fill in the contract number, the date of the award letter and what is being supplied.',
          'Save, check the PDF, then press "Mark issued" and send it from the "Email" tab.',
        ],
      },
    ],
  },

  /* ───────────── Records ───────────── */
  {
    id: 'stock-items',
    group: 'Records',
    title: 'Stock Items',
    icon: Package,
    to: '/stock-items',
    anyOf: ['stock_items.read'],
    summary: 'The equipment catalogue: codes, names, prices, reorder levels, photographs and current stock.',
    flows: [
      {
        title: 'A new item',
        steps: [
          { label: 'Added', note: 'Someone adds the item. If they can’t approve items it waits for approval.' },
          { label: 'Approved', note: 'It can now be used on proformas, sales, purchases and transfers.' },
        ],
        exits: [{ after: 0, label: 'Rejected', note: 'It stays in the catalogue marked rejected, and the person who added it is told why.' }],
      },
    ],
    guides: [
      {
        title: 'Add an item',
        steps: [
          'Press "New item".',
          'Enter the item code, name, unit, category, selling price and, if you can see it, the purchase cost.',
          'Set a reorder level: the app warns when stock falls to it.',
          'Save. Add photographs from the item’s panel with "Add or change images".',
        ],
      },
      {
        title: 'Import many items at once',
        steps: ['Press "Import" and download the template.', 'Fill it in and upload it. Codes that already exist are skipped, never overwritten.'],
      },
      {
        title: 'Find items running low',
        steps: ['Turn on the "Low stock only" filter.', 'Open an item to see stock per branch and its movement history.'],
      },
    ],
  },
  {
    id: 'clients',
    group: 'Records',
    title: 'Clients',
    icon: Users,
    to: '/clients',
    anyOf: ['clients.read'],
    summary: 'Hospitals, clinics, agencies and other customers. Each gets a client code automatically.',
    guides: [
      {
        title: 'Add a client',
        steps: ['Press "New client".', 'Enter the name, type, contact person, phone, email and addresses.', 'Save. The client code is assigned for you.'],
      },
      {
        title: 'Import clients',
        steps: ['Press "Import" and use the template.', 'A client whose name already exists is skipped.'],
      },
      {
        title: 'Archive a client you no longer deal with',
        steps: ['Open the client and choose "Archive client".', 'Archived clients are hidden from pickers but keep their history. Use "Restore client" to bring one back.'],
      },
    ],
  },

  /* ───────────── Communication ───────────── */
  {
    id: 'communication',
    group: 'Communication',
    title: 'Communication',
    icon: MessagesSquare,
    to: '/communication',
    anyOf: ['messages.read', 'messages.send'],
    summary: 'Send one message by email or WhatsApp to many clients, employees or branch managers at once, and keep a record of every send.',
    flows: [
      {
        title: 'Sending a message',
        steps: [
          { label: 'Write', note: 'Choose Email or WhatsApp, the audience and write the message.' },
          { label: 'Preview', note: 'See who will get it. People without an email address or WhatsApp number are skipped.' },
          { label: 'Sending', note: 'Messages go out one by one; you can leave the page.' },
          { label: 'Sent', note: 'Each person’s result is listed. "Partly sent" means some failed.' },
        ],
        exits: [{ after: 2, label: 'Failed', note: 'Open it to see why each one failed, then press "Retry".' }],
      },
    ],
    guides: [
      {
        title: 'Send a message',
        steps: [
          'Press "Send message".',
          'Choose "Email" or "WhatsApp".',
          'Under "Send to", choose clients, employees or branch managers, narrowed by branch, client status or organisation type if needed.',
          'Write the subject (a title on WhatsApp) and the message. Add attachments if needed: one file on WhatsApp.',
          'Check the preview and confirm.',
        ],
        tip: 'WhatsApp messages come from the company WhatsApp number and are limited to 1,000 characters. Each person can receive at most a few per day.',
      },
      {
        title: 'Check what happened to a message',
        steps: ['Click a message in the list.', 'The recipients table shows who received it and why any failed.', 'Press "Retry" to resend only the failed ones.'],
      },
    ],
  },
  {
    id: 'social',
    group: 'Communication',
    title: 'Social Media',
    icon: Share2,
    to: '/social',
    anyOf: ['social.read'],
    summary: 'Followers, posts and engagement across the company’s social media accounts. Figures are recorded once a day, pulled automatically where the platform allows.',
    guides: [
      {
        title: 'Track an account',
        steps: ['Press "Add account" and choose the platform.', 'Enter its handle or link. Where the platform allows, figures are pulled automatically; otherwise record them yourself.'],
      },
      {
        title: 'Track a post',
        steps: ['Press "Add post", pick the account, and enter the link, its title or first line and the date it was published.', 'Record its likes, comments, shares, saves and views; the chart shows them over time.'],
      },
    ],
  },

  /* ───────────── Finance ───────────── */
  {
    id: 'payments',
    group: 'Accounting',
    title: 'Payment',
    icon: Banknote,
    to: '/payments',
    anyOf: ['payments.read'],
    who: 'Account officers',
    summary: 'Money received from customers against confirmed sales. A mistake is reversed, never edited.',
    flows: [
      {
        title: 'Life of a payment',
        steps: [
          { label: 'Posted', note: 'The sale’s balance goes down by the amount. A receipt can be printed.' },
        ],
        exits: [{ after: 0, label: 'Reversed', note: 'The balance goes back up. The payment stays in the history, marked reversed.' }],
      },
    ],
    guides: [
      {
        title: 'Record a payment',
        steps: [
          'Press "Record payment", or the same button on a confirmed sale.',
          'Choose the sale, enter the amount, date, method (cash, mobile money, bank…) and reference.',
          'Save, then press "Print" for the customer’s receipt.',
        ],
      },
      { title: 'Correct a mistake', steps: ['Open the payment and press "Reverse", giving the reason.', 'Record the payment again correctly.'] },
    ],
  },

  /* ───────────── Accounting ───────────── */
  {
    id: 'payables',
    group: 'Accounting',
    title: 'Supplier bills & payments',
    icon: BookOpenCheck,
    to: '/accounting/bills',
    anyOf: ['ledger.use'],
    who: 'The Account Officer only. Purchasing staff keep recording purchases and goods receipts as before.',
    summary:
      'Suppliers’ invoices, when they fall due, and the payments made against them. A goods receipt already puts what is owed in the books; the bill confirms the supplier’s price and tax, and sets the due date.',
    flows: [
      {
        title: 'From goods received to supplier paid',
        steps: [
          { label: 'Goods received', note: 'Purchasing records the goods receipt; the stock and what is owed post themselves.' },
          { label: 'Bill entered', note: 'Accounting › Supplier Bills › New bill, with the purchase chosen.' },
          { label: 'Bill approved', note: 'Any price or tax difference from the receipt posts now.' },
          { label: 'Supplier paid', note: 'Pay from the bill, or Accounting › Supplier Payments.' },
        ],
      },
    ],
    guides: [
      {
        title: 'Enter a supplier’s bill',
        steps: [
          'Open Accounting › Supplier Bills and press "New bill".',
          'Choose the supplier and type their invoice number and date. Leave the due date empty to use the supplier’s payment terms (30 days unless changed).',
          'For goods, choose the purchase and press "Bill everything received". Only goods already received can be billed; change the price if the supplier charged a different one.',
          'For services, equipment or anything else, add a line and choose the account it goes to (for equipment, an asset account).',
          'Save the draft, check it, and press "Approve".',
        ],
        tip: 'A bill for equipment also shows under Fixed Assets › Not yet registered until the asset is added to the register.',
      },
      {
        title: 'Pay a supplier',
        steps: [
          'Open the bill and press "Pay", or open Accounting › Supplier Payments and press "Pay a supplier".',
          'Choose the bank or cash account it was paid from and enter the amount.',
          'Type the amount against each bill, or press "Oldest first" to spread it over the bills by due date.',
          'Anything not set against a bill stays as credit with the supplier. Use it later from a bill’s "Use credit" button.',
        ],
        tip: 'For a bill in dollars or pounds, the difference between the rate on the bill and the rate on the payment day posts to Exchange differences by itself.',
      },
      {
        title: 'Undo a mistake',
        steps: [
          'A draft bill can be edited or deleted.',
          'An approved bill with nothing paid can be voided, with a reason; its entry is reversed.',
          'To void a bill that has payments, void the payments first. A voided payment leaves its bills owing again.',
        ],
      },
    ],
    goodToKnow: [
      'Accounting › Aged Payables shows what is owed to each supplier by how overdue it is.',
      'Payments made earlier with the "Pay a supplier" journal show as credit with that supplier and can be used on their bills.',
    ],
  },
  {
    id: 'ageing',
    group: 'Accounting',
    title: 'Ageing & statements of account',
    icon: BookOpenCheck,
    to: '/accounting/aged-receivables',
    anyOf: ['ledger.use'],
    who: 'The Account Officer only.',
    summary:
      'Who owes the company and whom the company owes, split by how long it has been overdue, and a statement for any client or supplier that can be printed or emailed.',
    guides: [
      {
        title: 'Chase what clients owe',
        steps: [
          'Open Accounting › Aged Receivables and choose the date.',
          'Each client’s balance is split into not yet due, 1–30, 31–60, 61–90 and over 90 days overdue. The total agrees with Receivables in the books.',
          'Click a client to see each sale still owing, change their payment terms, or open their statement.',
        ],
        tip: 'A sale is due on its own due date, or its date plus the client’s payment terms. Opening balances and journals show under "Opening & other".',
      },
      {
        title: 'Send a client their statement',
        steps: [
          'Open Accounting › Statements of Account, choose Client, the client and the dates.',
          'It lists every charge and payment with a running balance, and how long the balance has been owing.',
          'Press Print or PDF, or "Email" to send it as a PDF from the sales address.',
        ],
      },
    ],
    goodToKnow: [
      'Aged Payables works the same way for suppliers. Goods received but not yet billed show under "Not billed & other".',
      'A client or supplier whose entries are all in one foreign currency gets a statement in that currency; otherwise it is in cedis.',
    ],
  },
  {
    id: 'bank-reconciliation',
    group: 'Accounting',
    title: 'Bank reconciliation',
    icon: BookOpenCheck,
    to: '/accounting/bank',
    anyOf: ['ledger.use'],
    who: 'The Account Officer only.',
    summary: 'Check the books against the bank’s statement: match each line, post what only the bank knew about (charges, interest), and confirm they agree at a date.',
    flows: [
      {
        title: 'Each month',
        steps: [
          { label: 'Import the statement', note: 'CSV or Excel from the bank.' },
          { label: 'Accept the likely matches', note: 'Same amount, within three days.' },
          { label: 'Match or post the rest', note: 'Charges and interest are posted from the line.' },
          { label: 'Mark as reconciled', note: 'When the difference is nil.' },
        ],
      },
    ],
    guides: [
      {
        title: 'Import a bank statement',
        steps: [
          'Download the statement from the bank as CSV or Excel.',
          'Open Accounting › Bank Reconciliation, choose the account and press "Import statement".',
          'The first time, say which column holds the date, description and amounts, and how dates are written. The choice is remembered for that account.',
          'Check the preview and press "Import". Lines already imported before are skipped, so importing an overlapping statement is safe.',
        ],
      },
      {
        title: 'Match and reconcile',
        steps: [
          'Press "Accept all" for the suggested matches, or "Tick them" to check them first.',
          'For the rest, tick lines on both sides with the same total and press "Match". One deposit can match several receipts.',
          'For a line only the bank knew about, press "Post", choose the account (bank charges are suggested for money out) and it is posted and matched.',
          'Under Reconcile, enter the statement’s closing balance for the date. When the difference is nil, press "Mark as reconciled".',
        ],
        tip: 'Book entries from before the first imported statement can be ticked and marked "Cleared before the statements".',
      },
      {
        title: 'Count petty cash',
        steps: [
          'Choose the cash account and press "Count cash".',
          'Enter the cash counted and a note. Any difference from the books posts to Cash differences and the count is recorded as a reconciliation.',
        ],
      },
    ],
    goodToKnow: [
      'A reconciled date locks its matches. To change them, reopen the reconciliation with a reason; the newest is reopened first.',
      'Each reconciliation can be downloaded as a PDF for the auditor.',
    ],
  },
  {
    id: 'fixed-assets',
    group: 'Accounting',
    title: 'Fixed assets & depreciation',
    icon: BookOpenCheck,
    to: '/accounting/assets',
    anyOf: ['ledger.use'],
    who: 'The Account Officer only.',
    summary: 'A register of everything the company owns for more than a year, with its cost, depreciation and book value, and a monthly depreciation run that posts itself.',
    guides: [
      {
        title: 'Add an asset',
        steps: [
          'Open Accounting › Fixed Assets › Not yet registered: every bill, journal or bank posting to an asset account shows here. Press "Register".',
          'Or press "Add an asset" for one bought before the books started.',
          'Check the category, useful life and residual value. Computers and software start at 3 years, everything else at 5, straight line.',
          'For an asset bought before the books started, enter the depreciation already charged in the old books; the rest is spread over its remaining life.',
        ],
        tip: 'Registering an asset posts nothing: its cost is already in the books. Its cost and opening value must match the opening balances.',
      },
      {
        title: 'Do the month-end run',
        steps: [
          'Open Accounting › Month-end run. It shows the next month to post: depreciation by category and asset, and the month’s share of prepaid rent, insurance and licences.',
          'Press "Post". One journal is posted for the month; months go in order and none can be charged twice.',
          'A missed month is caught up in the next one. Only the latest month can be undone.',
          '"Prepaid expenses being spread" lists each advance payment with what has been charged and what is still prepaid.',
        ],
        tip: 'Voiding a prepaid expense also takes back the months already charged.',
      },
      {
        title: 'Manage expense categories',
        steps: [
          'Open Accounting › Settings › Expense categories. The list starts with the lines of the finance workbook.',
          'Press "Add category" or the pencil to choose the name, the record types it is for, and the account it posts to.',
          'Add the extra fields staff must fill in, and tick "Expected every month" for bills such as electricity: Accounting › Overview then says when a month has none.',
          'Tick "Paid in advance" for rent, insurance and the like so they are spread over the period paid for.',
          'Untick "In use" to hide a category; one no record uses can be deleted.',
        ],
      },
      {
        title: 'Sell or scrap an asset',
        steps: [
          'Open the asset and press "Sell or scrap".',
          'Enter the date, any money received and the account it went into, and what happened.',
          'Depreciation is charged to that month, the asset leaves the books, and the difference posts as a gain or loss on disposal.',
        ],
      },
    ],
    goodToKnow: [
      'Fixed Assets › Register & schedule gives the register at any date and the year schedule auditors ask for, with Print, PDF and Excel. Their totals are checked against the Financial Position.',
      'Once depreciation is charged on an asset, its cost, dates and life can no longer be edited.',
    ],
  },
  {
    id: 'payroll',
    group: 'Accounting',
    title: 'Payroll',
    icon: BookOpenCheck,
    to: '/accounting/payroll',
    anyOf: ['ledger.use'],
    who: 'The Account Officer only. Nobody else sees salaries, administrators included.',
    summary:
      'Employees, their pay and allowances, a monthly run that works out PAYE and SSNIT for each person and posts the salaries journal by branch, payslips, the GRA and SSNIT files, and staff loans repaid from pay.',
    guides: [
      {
        title: 'Add an employee',
        steps: [
          'Open Accounting › Employees and press "Add an employee".',
          'Enter their name, branch, start date, basic salary and any regular allowances, ticking whether each allowance is taxed.',
          'Add their Ghana Card number (also their TIN), SSNIT number and Tier 2 trustee, and how they are paid: bank, mobile money or cash.',
          'Tick "Junior staff" if their overtime is taxed at 5% and 10%, "Exempt from SSNIT" if they are, and untick "Resident" for a non-resident.',
          'When someone leaves, fill in their last day. They drop off the payroll after that month.',
        ],
        tip: 'Every change to pay, bank details or tax numbers is in the Audit Log with the old and new value.',
      },
      {
        title: 'Run the month’s payroll',
        steps: [
          'Open Accounting › Payroll. Check the pay date and working days, and press "Start".',
          'Press "Edit" on anyone with overtime, a bonus, arrears, unpaid leave or a one-off deduction. The panel shows exactly how their PAYE and SSNIT are worked out.',
          'Clear anything under "Check before approving": missing numbers, pay that changed more than 20%, and net pay below zero (which stops approval).',
          'If someone joined, left or had a pay change after you started, press "Update from employee records". What you entered for the month is kept.',
          'Press "Approve". The figures lock and the salaries journal is posted, split by branch.',
        ],
        tip: 'A run can be reopened until a payment is recorded against it. Reopening reverses its journal.',
      },
      {
        title: 'Pay salaries, PAYE, SSNIT and Tier 2',
        steps: [
          'On the approved run, "Amounts owed" lists net salaries, PAYE (due the 15th of next month), SSNIT Tier 1 and Tier 2 (due the 14th), with what is still to pay.',
          'Press "Record payment", choose the bank or cash account and enter the reference. Net salaries can be paid in one go or one payment per bank.',
          'When everything is paid the run shows as Paid. Accounting › Overview warns about anything due within a week or overdue.',
        ],
      },
      {
        title: 'Payslips and returns',
        steps: [
          'Press the download button beside a person for their payslip, or "Email payslips" to send everyone theirs from the company address.',
          'Under "Reports and returns": the payroll register (Print, PDF, Excel), the PAYE return for GRA, the SSNIT contribution report, the Tier 2 schedule by trustee and the bank payment list.',
          'At year end, Payroll › Year-end PAYE gives each employee’s twelve months for GRA’s annual reconciliation, checked against the PAYE posted to the books.',
        ],
      },
      {
        title: 'Give a loan or salary advance',
        steps: [
          'Press "Loan or advance" on Employees or on the employee.',
          'Enter the amount, the monthly repayment, the first month repaid and the account it was paid from. It is posted to Staff loans & advances.',
          'Each run deducts the repayment until the balance is cleared. To skip a month, set that month’s repayment to 0 on the run.',
        ],
      },
      {
        title: 'Change the PAYE or SSNIT rates',
        steps: [
          'Open Accounting › Payroll › PAYE and SSNIT rates and press "New rates". It starts as a copy of the latest rates.',
          'Choose the first month they apply from and change the bands or rates. Past months keep the rates they were run with.',
          'Rates no run has used can still be edited or deleted.',
        ],
        tip: 'The rates loaded are GRA’s monthly bands from 1 September 2026 and SSNIT’s 2026 minimum and maximum. Have the tax adviser confirm them before the first live run.',
      },
    ],
    goodToKnow: [
      'SSNIT is 5.5% from the employee and 13% from the company on basic salary, between the monthly minimum and maximum. Tier 2 is 5% of it, paid to the trustee; the rest goes to SSNIT as Tier 1.',
      'A bonus up to 15% of annual basic salary is taxed at 5% on its own; anything above is added to that month’s income.',
      'Salaries no longer need the "Monthly salaries" journal template. Accounting › Overview warns if a month has both.',
    ],
  },
  {
    id: 'financial-statements',
    group: 'Accounting',
    title: 'Financial statements',
    icon: BookOpenCheck,
    to: '/accounting/home',
    anyOf: ['ledger.use'],
    who: 'The Account Officer only. Administrators cannot open them, even with the Account Officer role.',
    summary:
      'The Income Statement, the Statement of Financial Position and the Statement of Cash Flows, built from the books for any period. Nobody types a figure into them: they always agree with the Trial Balance.',
    flows: [
      {
        title: 'Closing a year',
        steps: [
          { label: 'Post the year’s journals', note: 'Salaries, rent release and anything else for the year; run depreciation to December.' },
          { label: 'Reconcile every bank', note: 'Accounting › Bank Reconciliation, to the last day of the year.' },
          { label: 'Clear Exceptions', note: 'No held entries, no unallocated categories, nothing left in transit.' },
          { label: 'Post the tax provision', note: 'From the Income Statement, "Post the tax provision".' },
          { label: 'Lock the year', note: 'Accounting › Settings › Lock date, set to the last day of the year.' },
          { label: 'Print the statements', note: 'Each statement has Print, PDF and Excel.' },
        ],
      },
    ],
    guides: [
      {
        title: 'Read the Income Statement',
        steps: [
          'Open Accounting › Income Statement and choose the period: this month, this quarter, this financial year, or any dates.',
          'It works down from net revenue through cost of sales and gross profit, each expense account, operating profit and income tax, to net profit.',
          'Choose "Compare with" for a column beside it with the change, or "Month by month" to see each month of the year side by side.',
          'Choose a branch to see only what was recorded against it.',
        ],
        tip: 'Click any amount to open the General Ledger entries behind it.',
      },
      {
        title: 'Post corporate tax',
        steps: [
          'While no tax is posted for the period, the Income Statement shows an estimate at the tax rate (25% unless changed in Settings). It is not in the books and is not deducted from profit.',
          'Press "Post the tax provision". A journal opens with Income tax expense and Corporate tax payable filled in.',
          'Check the amount with your tax adviser, save the draft and post it.',
          'When GRA is paid, use the "Pay corporate tax" template.',
        ],
      },
      {
        title: 'Read the Financial Position',
        steps: [
          'Open Accounting › Financial Position and choose the date.',
          'It must read "Total assets equal total equity and liabilities".',
          'Profit for the year shows in equity by itself; profit of earlier years is in Retained earnings brought forward. No closing journal is needed.',
          'Press "By client" beside Receivables, or "By supplier" beside Payables, for who owes what.',
        ],
        tip: 'Opening balance equity in red means the opening balances are not finished: move what is on it to the right account with a journal.',
      },
      {
        title: 'Read the Cash Flows',
        steps: [
          'Open Accounting › Cash Flows and choose the period.',
          'Each amount is money that came into or went out of a bank or cash account, grouped by operating, investing and financing activities.',
          'The last line must equal the bank and cash balances on the last day.',
          'Open "Check: profit to net cash from operating activities" to see how profit turned into cash.',
        ],
        tip: 'An account’s activity (operating, investing or financing) is set when you edit it in the Chart of Accounts.',
      },
      {
        title: 'Lock a finished period',
        steps: [
          'Open Accounting › Settings and find "Lock date".',
          'Choose the last day of the finished period and press "Lock".',
          'To reopen, choose an earlier date (or "Unlock all"), say why, and press "Reopen".',
        ],
        tip: 'A sale or payment recorded later for a locked date is put in the books on the first open day; its description says the date it really happened.',
      },
    ],
    goodToKnow: [
      'Accounting › Overview shows this year’s results with charts of revenue, costs and profit by month, cash at each month end, what is owed by days past due, and where the expenses went. Hover over a chart for the figures, or open "Show the figures" beneath it.',
      'The statements use posted entries only. Drafts and held entries are left out.',
      'The Financial Position and Cash Flows are for the whole company; only the Income Statement can be filtered by branch.',
      'The financial year runs January to December unless changed in Settings.',
    ],
  },
  {
    id: 'books',
    group: 'Accounting',
    title: 'General ledger',
    icon: BookOpenCheck,
    to: '/accounting/journals',
    anyOf: ['ledger.use'],
    who: 'The Account Officer only. Administrators cannot open it, even with the Account Officer role.',
    summary:
      'The company’s double-entry books, in cedis. Sales, payments, approved expenses and every stock movement post themselves; you add journals for everything else and read the general ledger and trial balance.',
    flows: [
      {
        title: 'Life of a journal',
        steps: [
          { label: 'Draft', note: 'Being prepared. Not in the books; it can be edited or deleted.' },
          { label: 'Posted', note: 'In the books for its date. It can no longer change.' },
        ],
        exits: [{ after: 1, label: 'Reversed', note: 'A new entry undoes it line for line. Both stay, linked to each other.' }],
      },
      {
        title: 'What posts by itself',
        steps: [
          { label: 'Sale confirmed', note: 'Receivables (the client) against Sales and VAT & levies payable. Cancelling or rejecting it reverses this.' },
          { label: 'Payment recorded', note: 'The method’s bank or cash account against Receivables. Reversing the payment reverses this.' },
          { label: 'Expense approved', note: 'Its category’s account against the method’s account (Tender-In the other way round). Rent or insurance paid for later months goes to Prepaid expenses and the month-end run charges it month by month. Voiding reverses it.' },
          { label: 'Stock moved', note: 'Goods received: Inventory and Input tax against Payables. Sold: Cost of goods sold against Inventory. Transfers go through Stock in transit.' },
        ],
      },
    ],
    guides: [
      {
        title: 'Start the books',
        steps: [
          'Open Accounting › Settings and check the books start date and which account each payment method pays into.',
          'Open Accounting › Journals and press "Opening balances".',
          'Enter what each account held on the start date: banks, stock, what clients owe, what you owe, capital. Put any difference on 3090 Opening balance equity.',
          'Press "Save draft", open it and press "Post".',
        ],
        tip: 'Records dated before the start date never post: the opening balances stand for them.',
      },
      {
        title: 'Add a journal',
        steps: [
          'Press "New journal". To save typing, choose a template under "Start from a template": it fills in the accounts.',
          'Enter the date, a description and any reference.',
          'Add a line per account, with a debit or a credit. The totals under the lines must match. On a Receivables or Payables line, choose the client or supplier.',
          'Press "Save draft", check it, then press "Post".',
        ],
        tip: 'Use journals for salaries, PAYE and SSNIT, rent, loans, capital, depreciation and paying suppliers. Attach the bank slip or payroll sheet under the journal’s Files tab.',
      },
      {
        title: 'Correct a posted entry',
        steps: ['Open the entry and press "Reverse", giving the reason.', 'If needed, post a new journal with the right figures.'],
      },
      {
        title: 'Clear the exceptions',
        steps: [
          'Open Accounting › Exceptions.',
          'Held entries in dollars or pounds need a rate: press "Add rate", save the rate for that date, then "Try again".',
          'Stock with no cost: enter the cost of one unit and press "Post".',
          'Unallocated expense categories: choose the account and press "Move". Later expenses of that category post there directly.',
        ],
      },
      {
        title: 'Read the books',
        steps: [
          'Accounting › Trial Balance shows every account’s balance as at a date; it must read "Balanced".',
          'Select an account name to open its General Ledger: every posted line with a running balance.',
          'Press "Print", "PDF" or "Excel" to take either report away.',
        ],
      },
      {
        title: 'Keep your own templates',
        steps: [
          'Open Accounting › Templates.',
          'Press "New template", name it and choose the account and side (debit or credit) of each line.',
          'Press "Use" beside a template to start a journal from it.',
        ],
      },
    ],
    goodToKnow: [
      'Posted entries can never be edited or deleted, by anyone: the database refuses it.',
      'Brackets mean a credit balance.',
      'Every expense category posts to its own account, set under Accounting › Settings › Expense categories. Changing the account affects records approved from then on.',
      'Foreign-currency records keep their dollar or pound amounts beside the cedi amounts, converted at the latest rate on or before their date.',
    ],
  },

  /* ───────────── Expenses ───────────── */
  {
    id: 'expenses',
    group: 'Expenses',
    title: 'General, Tender-In and Tender-Out',
    icon: Wallet,
    to: '/expenses/general',
    anyOf: ['expenses.read'],
    summary:
      'General holds day-to-day business expenses. Tender-In is money received in connection with tenders; Tender-Out is money paid out for tenders, such as fees and bonds.',
    flows: [
      {
        title: 'Life of an expense',
        steps: [
          { label: 'Pending approval', note: 'Recorded and waiting for a manager.' },
          { label: 'Approved', note: 'Counted in the reports. Amounts above the approval limit need an administrator.' },
        ],
        exits: [
          { after: 0, label: 'Rejected', note: 'Not approved; the reason is kept.' },
          { after: 1, label: 'Voided', note: 'Cancelled after approval; it stays in the history.' },
        ],
      },
    ],
    guides: [
      {
        title: 'Record an expense',
        steps: [
          'Open General, Tender-In or Tender-Out.',
          'Press the new-record button and choose the category from the list (Fuel, Electricity, Rent and so on). The form shows the account it posts to.',
          'Fill in what that category asks for: the vehicle for fuel, the bill month for electricity, the premises for rent. Fields marked * are required.',
          'For rent, insurance and licences, enter the period the payment covers. Paid for several months ahead, it is charged as an expense month by month.',
          'Enter the amount, payment method and description, attach the receipt under "Files", then save.',
        ],
        tip: 'The category list is kept by the Account Officer under Accounting › Settings › Expense categories.',
      },
      {
        title: 'Approve expenses',
        steps: [
          'Filter by "Pending approval".',
          'Open one and press "Approve" or "Reject", or tick several and use "Approve selected".',
        ],
        tip: 'Amounts above the approval limit set in Company Profile can only be approved by an administrator.',
      },
    ],
  },

  /* ───────────── Stock Management ───────────── */
  {
    id: 'stock',
    group: 'Stock Management',
    title: 'Stock',
    icon: Boxes,
    to: '/stock',
    anyOf: ['inventory.read'],
    summary: 'How much of each item every branch holds. Quantities come from the stock ledger: every receipt, sale, transfer and adjustment is a recorded movement.',
    guides: [
      {
        title: 'Check stock',
        steps: [
          'Filter by branch or search for an item.',
          '"On hand" is what is physically there; "Reserved" is held for approved transfers; "Available" is what can still be used.',
        ],
      },
      {
        title: 'Correct a count',
        steps: ['Press "Adjust stock" (or "Adjust" on a row).', 'Choose increase or decrease, the quantity and the reason (count correction, damaged, expired…).', 'Save. The adjustment is recorded with your name.'],
      },
      {
        title: 'Load starting quantities',
        steps: ['Press "Import opening stock" and use the template.', 'Each item and branch can get an opening balance once, before any other movement.'],
      },
    ],
    goodToKnow: [
      'Moving stock between branches is done in Transfers. "Direct transfer" is for administrators only and skips the approval steps.',
    ],
  },
  {
    id: 'transfers',
    group: 'Stock Management',
    title: 'Transfers',
    icon: ArrowLeftRight,
    to: '/transfers',
    anyOf: ['transfers.read', 'transfers.request', 'transfers.approve', 'transfers.dispatch', 'transfers.receive'],
    who: 'Help desk requests, administrators approve, logistics dispatches, the receiving branch confirms',
    summary: 'Moving stock from one branch to another, with four hand-offs so every unit is accounted for.',
    flows: [
      {
        title: 'Life of a transfer',
        steps: [
          { label: 'Requested', note: 'The help desk asks for items from another branch, with a reason. Administrators are notified.' },
          { label: 'Approved', note: 'An administrator approves (possibly fewer). The stock is reserved at the sending branch.' },
          { label: 'In transit', note: 'Logistics records what was loaded and the vehicle. It leaves the sending branch’s stock.' },
          { label: 'Received', note: 'The receiving branch counts what arrived. Only that enters its stock; any shortage is flagged.' },
        ],
        exits: [
          { after: 0, label: 'Rejected', note: 'The administrator turned it down, with a reason.' },
          { after: 1, label: 'Cancelled', note: 'Stopped before it left; the reserved stock is freed.' },
        ],
      },
    ],
    guides: [
      {
        title: 'Request a transfer (help desk)',
        steps: [
          'Press "Request transfer".',
          'Choose the branch that has the stock and the branch that needs it.',
          'Add each item and quantity. The form shows how much is free at the sending branch.',
          'Give the reason, set the priority and, if needed, the date it is needed by. Press "Send request".',
        ],
      },
      {
        title: 'Approve or reject (administrators)',
        steps: ['Open the "To approve" tab.', 'Open a transfer and press "Approve". Lower any quantity you don’t want to send in full.', 'Or press "Reject" and give the reason.'],
        tip: 'Administrators only review: they don’t request, dispatch or receive transfers.',
      },
      {
        title: 'Dispatch (logistics)',
        steps: [
          'Open the "To dispatch" tab and the transfer.',
          'Press "Print" and send the transfer note with the goods.',
          'Press "Dispatch", enter what was loaded, the carrier, vehicle, driver and expected arrival.',
        ],
      },
      {
        title: 'Confirm receipt (receiving branch)',
        steps: [
          'Open the "To receive" tab and the transfer.',
          'Count the goods. Press "Confirm receipt" and enter what arrived in good condition.',
          'If anything is missing or damaged, describe it in the note. The administrators are told.',
        ],
        tip: 'The person who dispatched a transfer can’t confirm its receipt.',
      },
    ],
  },
  {
    id: 'purchases',
    group: 'Stock Management',
    title: 'Purchase',
    icon: ShoppingBag,
    to: '/purchases',
    anyOf: ['purchases.read'],
    summary: 'Orders to suppliers. Stock goes up only when you receive the goods, and only by what arrived.',
    flows: [
      {
        title: 'Life of a purchase',
        steps: [
          { label: 'Draft', note: 'Being prepared; nothing has changed.' },
          { label: 'Ordered', note: 'Sent to the supplier ("Mark ordered").' },
          { label: 'Partly received', note: 'Some goods arrived and are in stock.' },
          { label: 'Received', note: 'Everything ordered has arrived.' },
        ],
        exits: [
          { after: 1, label: 'Rejected', note: 'The supplier declined the order.' },
          { after: 1, label: 'Cancelled', note: 'Called off before anything arrived.' },
        ],
      },
    ],
    guides: [
      {
        title: 'Order from a supplier',
        steps: [
          'Press "New purchase", choose the supplier and branch.',
          'Press "Add item" for each line with quantity and unit cost.',
          'Save, then press "Mark ordered" and send the PDF to the supplier.',
        ],
        tip: '"Draft from low stock" creates a draft for every item at or below its reorder level in your branch.',
      },
      {
        title: 'Receive goods',
        steps: ['Open the purchase and press "Receive goods".', 'Enter the quantities that arrived (it starts with everything still due).', 'Save. Stock goes up by those amounts.'],
      },
    ],
  },
  {
    id: 'suppliers',
    group: 'Stock Management',
    title: 'Suppliers',
    icon: Factory,
    to: '/suppliers',
    anyOf: ['purchases.read'],
    summary: 'Companies you buy equipment from. Shared by every branch and kept separate from clients.',
    guides: [{ title: 'Add a supplier', steps: ['Press "New supplier".', 'Enter the name, contact person, phone, email and address, and save.'] }],
  },

  /* ───────────── Reports ───────────── */
  {
    id: 'reports',
    group: 'Reports',
    title: 'Reports',
    icon: BarChart3,
    anyOf: ['reports.view', 'reports.financial'],
    summary:
      'Ready-made reports: income statement, sales, payments, expenses, tenders, stock, stock movement, low stock, purchases, clients, outstanding balances, branch performance and tax.',
    guides: [
      {
        title: 'Run a report',
        steps: [
          'Open Reports in the menu and pick a report.',
          'Choose the period, branch and any other filters.',
          'Press "Excel" to download a spreadsheet, "PDF" for a document, or "Print".',
        ],
        tip: 'Financial reports (income statement, payments, expenses, outstanding balances, tax) need financial-report access.',
      },
    ],
  },

  /* ───────────── Staff ───────────── */
  {
    id: 'leave',
    group: 'Staff',
    title: 'Leave',
    icon: CalendarDays,
    to: '/leave',
    summary: 'Ask for time off and follow its progress. An administrator approves or rejects each request.',
    flows: [
      {
        title: 'Life of a leave request',
        steps: [
          { label: 'Pending', note: 'Sent; the administrators are notified.' },
          { label: 'Approved', note: 'You are told in the app and by email.' },
        ],
        exits: [
          { after: 0, label: 'Rejected', note: 'You see the administrator’s reason.' },
          { after: 0, label: 'Withdrawn', note: 'You withdrew it before anyone decided.' },
        ],
      },
    ],
    guides: [
      {
        title: 'Request leave',
        steps: ['Press "Request leave".', 'Choose the type, the first and last day, and give the reason.', 'Press "Send request".'],
      },
      {
        title: 'Decide on leave (administrators)',
        steps: ['Switch to "All staff" and filter by Pending.', 'Open a request and press "Approve" or "Reject" with a reason.'],
        tip: 'Nobody decides on their own leave.',
      },
    ],
  },
  {
    id: 'account',
    group: 'Staff',
    title: 'Your account',
    icon: UserCog,
    to: '/account',
    summary: 'Your profile, sign-in details and password. Open it from your name at the top of the screen.',
    guides: [
      {
        title: 'Change your password',
        steps: ['Open your account from your name at the top.', 'Enter your current password and the new one twice.', 'Save. You stay signed in.'],
      },
    ],
  },

  /* ───────────── Administration ───────────── */
  {
    id: 'company',
    group: 'Administration',
    title: 'Company Profile',
    icon: Building2,
    to: '/admin/company',
    anyOf: ['company.manage'],
    summary: 'Company details and business settings used on every document and in calculations.',
    guides: [
      {
        title: 'Set up the company',
        steps: [
          'Enter the company and legal name, registration number, Tax ID, address, telephone, email and website printed on documents.',
          'Upload the logo for the PDF headers and add a tagline if you like.',
          'Set the default currency and tax rate, whether prices include tax, and how many days a proforma stays valid.',
          'Set document numbering: the prefix for each document (PF, SL, TRN…), the number of digits and whether the year is included.',
          'Set the expense approval limit, whether stock may go below zero, and which branch receives website quote requests.',
        ],
      },
    ],
  },
  {
    id: 'users',
    group: 'Administration',
    title: 'Users',
    icon: KeyRound,
    to: '/admin/users',
    anyOf: ['users.manage'],
    summary: 'Staff accounts, their roles and the branches they can work in.',
    guides: [
      {
        title: 'Add a member of staff',
        steps: [
          'Press "New user".',
          'Enter their full name, username, email address and telephone, choose their role and assign their branch.',
          'Save and give them the temporary password; they choose their own at first sign-in.',
        ],
      },
      {
        title: 'Help someone who forgot their password',
        steps: ['The number beside Users shows waiting reset requests.', 'Open the user and press "Reset to default password", then tell them the temporary password.'],
      },
    ],
  },
  {
    id: 'roles',
    group: 'Administration',
    title: 'Roles & Permissions',
    icon: ShieldCheck,
    to: '/admin/roles',
    anyOf: ['roles.manage'],
    summary: 'What each role can see and do. A change applies to everyone holding the role.',
    guides: [
      {
        title: 'Choose which tabs a role sees',
        steps: [
          'Open the role and press "Edit tabs & permissions".',
          'Under "Menu tabs", tick the tabs people with this role should see, and untick the rest. Ticking a tab also gives the role the permission to open it.',
          'Save. The menu changes for everyone with the role the next time a page loads.',
        ],
        tip: 'Hiding a tab blocks its pages but keeps the permissions, so lookups on other pages still work. To stop a role doing something, untick the permission under "Detailed permissions". Someone with two roles sees a tab if either role shows it.',
      },
      {
        title: 'Change what a role can do',
        steps: [
          'Open the role and press "Edit tabs & permissions".',
          'Open "Detailed permissions" and tick or untick them, grouped by area.',
          'Save. It takes effect immediately for everyone with the role.',
        ],
        tip: 'The Administrator role always has every permission, but its tabs can still be chosen. Accounting pages (other than Payment) can only be shown on the Account Officer role.',
      },
    ],
  },
  {
    id: 'branches',
    group: 'Administration',
    title: 'Branches',
    icon: Building2,
    to: '/admin/branches',
    anyOf: ['branches.read'],
    summary: 'Company locations. Stock, clients and users belong to branches, and each branch can have a manager.',
    guides: [{ title: 'Add a branch', steps: ['Press "New branch".', 'Enter the code, name, address and contact details, and choose the manager.'] }],
  },
  {
    id: 'audit',
    group: 'Administration',
    title: 'Audit Log',
    icon: ClipboardCheck,
    to: '/admin/audit-log',
    anyOf: ['audit.read'],
    summary: 'A read-only record of significant changes: who made them, when and what changed.',
    guides: [{ title: 'Find out who changed something', steps: ['Filter by date, person or type of record.', 'Open an entry to see the details of the change.'] }],
  },
];

/** Manual section for a page of the app, for the "Help" button. */
export function sectionForPath(pathname: string): string {
  const match = [...MANUAL]
    .filter((s) => s.to && s.to !== '/' && pathname.startsWith(s.to))
    .sort((a, b) => b.to!.length - a.to!.length)[0];
  if (match) return match.id;
  if (pathname.startsWith('/expenses')) return 'expenses';
  if (pathname.startsWith('/reports')) return 'reports';
  return pathname === '/' ? 'dashboard' : 'getting-started';
}

