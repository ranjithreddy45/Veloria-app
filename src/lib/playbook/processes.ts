import { BD_CRM_ADMINS_ONLY, PROJECTS_MODULE_ENABLED } from '@/config/feature-flags'
import { Building2, CalendarCheck2, ChartNoAxesCombined, Handshake, Landmark, UsersRound, type LucideIcon } from 'lucide-react'

export type ProcessId = 'sales' | 'ops' | 'bd' | 'projects' | 'finance' | 'hr'

export type Step = {
  name: string
  owner: string
  status?: string
  description: string
  automatic?: string[]
  approval?: string
}

export type Process = {
  id: ProcessId
  name: string
  short: string
  icon: LucideIcon
  title: string
  summary: string
  from?: ProcessId
  next?: ProcessId
  handoff: string
  /** Shown while part of the process is closed in the app. */
  notice?: string
  steps: Step[]
}

// What staff are told here must match what the app does. All 39 steps were
// checked against the code on 30 Dec 2026. When a rule changes, change it here.
// A step whose recording is out of date has no entry in chapters.json, so the
// player leaves it out and the step shows as text only.
export const processes: Process[] = [
  {
    id: 'bd', name: 'BD acquisition', short: 'BD acquisition', icon: Handshake,
    title: 'Winning new venues',
    summary: 'Find a venue partner, agree on terms and start onboarding.',
    next: 'projects', handoff: 'A signed deal goes to Projects for onboarding.',
    notice: BD_CRM_ADMINS_ONLY ? 'BD CRM is open to Admins only for now. Send your updates to an Admin, who records them.' : undefined,
    steps: [
      {
        name: 'Hall-owner lead', owner: 'BD executive', status: 'Lead · New → Contacted',
        description: 'Record the venue owner’s enquiry, contact the owner and add the property details to the lead.',
      },
      {
        name: 'Qualify the property', owner: 'BD executive', status: 'Deal · Qualified',
        description: 'Check capacity, the owner’s interest in the management model, willingness to renovate and whether photos are ready.',
        approval: 'All four criteria must pass before the lead can become a deal.',
      },
      {
        name: 'Evaluate the venue', owner: 'BD executive', status: 'Deal · Evaluation → Completed',
        description: 'Rate the venue on capacity, parking, kitchen, rooms, condition, location and audiovisual facilities. Attach photos to the evaluation.',
        approval: 'Proceed only with a score of 70 or more, at least 3 out of 5 for capacity, parking, condition and location, and at least eight photos.',
      },
      {
        name: 'Propose & negotiate', owner: 'BD executive / BD head', status: 'Deal · Proposal → Negotiation',
        description: 'Agree on a management, franchise or revenue margin model, fees, lock-in and contract term with the owner.',
        approval: 'Fees below the pricing floor, or a lock-in shorter than the minimum (normally 3 years), need approval from a senior person who does not own the deal.',
      },
      {
        name: 'Contract & sign', owner: 'BD head / Legal', status: 'Deal · Contract sent → Signed → Won',
        description: 'Draft the contract and get it approved. Email it to the owner from the contract page, get it signed on paper, then upload the signed copy. Electronic signature is not connected yet.',
        approval: 'The person who wrote the contract cannot approve it. If the projected fee is ₹15 lakh (₹15L) or more, a senior person who does not own the deal must also sign it off before the deal can be marked Won.',
      },
      {
        name: 'Convert & align teams', owner: 'BD head', status: 'Property · Onboarding',
        description: 'Finish the property’s onboarding tasks in BD CRM, under Properties. Hold an introduction meeting with the teams taking it forward, and invite them yourself.',
        automatic: ['Create the property and its onboarding tasks when the deal is marked Won.', 'Alert Design, Projects, Sales and Operations when the signed contract is uploaded.'],
      },
    ],
  },
  {
    id: 'projects', name: 'Projects', short: 'Projects', icon: Building2,
    title: 'Venue readiness',
    summary: 'Bring a new property up to brand standards and make it bookable.',
    from: 'bd', next: 'sales', handoff: 'When a venue goes live, Sales can start taking bookings.',
    notice: PROJECTS_MODULE_ENABLED ? undefined : 'The Projects module is switched off in the app for now, so the app does not check these steps. Keep the checklist, audit and sign-offs in writing. An Admin tracks the onboarding tasks and publishes the venue in BD CRM, under Properties.',
    steps: [
      {
        name: 'Handoff', owner: 'Project manager',
        description: 'Accept the won deal and the venue’s master data from BD. Set up the readiness checklist for this property.',
      },
      {
        name: 'Assessment', owner: 'Project manager',
        description: 'Survey the site and document where the venue falls short of Veloria Grand standards.',
      },
      {
        name: 'CapEx & timeline', owner: 'Projects head',
        description: 'Estimate fit-out costs, prepare the schedule and get the plan signed off by the owner.',
        approval: 'Work can start only after both the capital expenditure and the owner’s approval are in place.',
      },
      {
        name: 'Execution', owner: 'Project team + vendors',
        description: 'Run the fit-out in work packages. Use purchase orders to track spending against the budget.',
        approval: 'Finish every work package before starting the quality check.',
      },
      {
        name: 'Internal QC', owner: 'Project manager',
        description: 'Inspect the work, record issues and arrange fixes with the responsible teams.',
        approval: 'Resolve all critical and major issues before moving on.',
      },
      {
        name: 'Ops audit', owner: 'Operations',
        description: 'Audit the venue against operating standards and verify that the team has fixed the issues found in the inspection.',
        approval: 'Every critical item must pass, and all snags must be verified as closed.',
      },
      {
        name: 'Final go-ahead', owner: 'Projects head',
        description: 'Obtain senior sign-off confirming that the venue is ready for handover.',
      },
      {
        name: 'Handover', owner: 'Projects + Ops + Management',
        description: 'Prepare the handover report and ask Operations and Management to acknowledge it.',
        approval: 'The report and both acknowledgements are required before the venue can go live.',
      },
      {
        name: 'Live', owner: 'Projects head', status: 'Venue · Live',
        description: 'Publish the venue, set its prices and hand it over to Sales for bookings. Tell the Sales team yourself.',
        automatic: ['Create a bookable venue in the system.'],
      },
    ],
  },
  {
    id: 'sales', name: 'Sales', short: 'Sales', icon: ChartNoAxesCombined,
    title: 'Customer booking journey',
    summary: 'From the first enquiry to a confirmed, paid event.',
    from: 'projects', next: 'ops', handoff: 'A confirmed booking goes to Event operations.',
    steps: [
      {
        name: 'Enquiry comes in', owner: 'Website / phone / walk-in', status: 'Lead · New',
        description: 'A customer asks about a venue through the website widget, a form, WhatsApp, a phone call or a walk-in.',
        automatic: ['Create a new lead from the enquiry and assign a sales rep.', 'Send an instant message to online enquiries and start a 5-minute response timer in working hours.', 'Start the same timer for a missed call, but send the caller nothing until the team marks them as a Customer.'],
      },
      {
        name: 'Contact & qualify', owner: 'Sales executive', status: 'Lead · Contacted → Qualified',
        description: 'Call the customer and record the event type, preferred date, guest count and budget. Decide whether the enquiry is a genuine sales opportunity.',
        automatic: ['Create a pipeline deal when the lead is qualified.'],
      },
      {
        name: 'Build the quotation', owner: 'Sales executive', status: 'Quotation · Draft',
        description: 'Use the calculator to price food per plate, décor, audiovisual equipment and seating. Apply taxes before submitting the quote for review.',
      },
      {
        name: 'Manager approval', owner: 'Sales head', status: 'Quotation · Approved',
        description: 'A manager reviews the proposed prices and approves the quotation before the sales executive sends it to the customer.',
        approval: 'The approver must be someone other than the person who created the quote.',
      },
      {
        name: 'Send to customer', owner: 'Sales executive', status: 'Quotation · Sent',
        description: 'Send the approved quotation PDF to the customer by email or WhatsApp.',
        automatic: ['Fix the prices when the quote is approved. If the Sales head, Finance or an Admin edits it later, the customer’s link shows the new prices.'],
      },
      {
        name: 'Raise the proforma invoice', owner: 'Sales executive', status: 'Invoice · Proforma',
        description: 'Raise the proforma invoice from the quotation. The payment plan is a 30% advance, a 50% instalment and a final 20%. The proforma does not hold the date, so ask for the advance straight away.',
      },
      {
        name: 'Collect payment & block the slot', owner: 'Sales / Finance', status: 'Booking · Confirmed',
        description: 'Collect the advance and send Finance the payment proof to record. Then open the quotation and press Block this slot at once. Until you do, the date is still open to others.',
        approval: 'Sales can block the slot only after the 30% advance is recorded. Finance can block it from 10%.',
        automatic: ['Confirm the booking when the slot is blocked with the 30% advance recorded, and prevent double-booking.', 'Create the Banquet Event Order (BEO) for Operations.', 'Post the receipt and general ledger (GL) entry.', 'Do all of this without the button when the customer pays online from the quotation link.'],
      },
      {
        name: 'Tax invoice & contract', owner: 'Sales / Finance', status: 'Invoice · Paid · Contract · Signed',
        description: 'Once the customer pays in full, the invoice becomes the tax invoice. Send the contract for electronic signature.',
      },
    ],
  },
  {
    id: 'ops', name: 'Event operations', short: 'Event ops', icon: CalendarCheck2,
    title: 'Event delivery',
    summary: 'Turn a confirmed booking into a delivered event and collect feedback.',
    from: 'sales', next: 'finance', handoff: 'Sales and procurement feed entries into Finance.',
    steps: [
      {
        name: 'Event order (BEO) created', owner: 'System → Event coordinator', status: 'BEO · Draft → Published → Locked',
        description: 'The Banquet Event Order, also called the function sheet, holds the run of show, menu, décor and staffing notes for a confirmed event.',
        automatic: ['Create the BEO when Sales confirms the booking.', 'Add the standard task checklist for the event type.'],
      },
      {
        name: 'Kitchen & F&B plan', owner: 'Kitchen team', status: 'Kitchen · Planned → In progress → Completed',
        description: 'Plan dishes and quantities for the expected guest count. Track actual food costs against the estimate.',
      },
      {
        name: 'Procurement', owner: 'Procurement team', status: 'PR · Pending → Approved → Ordered → Received',
        description: 'Raise purchase requests for the items needed. Order approved items and record receipt of the goods.',
        approval: 'The person who raises a purchase request cannot approve it. A second person must review it.',
        automatic: ['Post a finance entry when the goods are received.'],
      },
      {
        name: 'Logistics & dispatch', owner: 'Logistics team', status: 'Dispatch · Planned → Dispatched → Delivered → Returned',
        description: 'Dispatch the equipment and supplies to the venue. Track delivery and record returns after the event.',
        automatic: ['Reduce stock on dispatch and restore it on return. Stock cannot go below zero.'],
      },
      {
        name: 'Event day', owner: 'Event coordinator + teams', status: 'Booking · In progress',
        description: 'Run the event and log any incidents on the BEO as they happen.',
      },
      {
        name: 'Wrap-up & feedback', owner: 'Event coordinator', status: 'Booking · Completed',
        description: 'Close the event, finalise costs and invite the customer to give feedback.',
        automatic: ['Route ratings of four stars or more to a public review. Keep lower ratings private for follow-up.'],
      },
    ],
  },
  {
    id: 'finance', name: 'Finance', short: 'Finance', icon: Landmark,
    title: 'Financial records',
    summary: 'Record every payment and bill in the double-entry ledger.',
    handoff: 'Sales and Procurement feed the ledger automatically. Payroll is posted to it after each run is locked.',
    steps: [
      {
        name: 'Money in (receivables)', owner: 'Finance',
        description: 'The ledger records revenue when an invoice is sent and cash when payment is received.',
        automatic: ['Create one ledger entry per invoice or payment, with no duplicates.', 'Check daily for missing entries and repost them.'],
      },
      {
        name: 'Money out (payables)', owner: 'Finance',
        description: 'Record vendor bills and add payments to the Monday or Thursday payment run. A vendor payment needs an approved order, an approved bill, work confirmed by Event Operations and an approved bank account.',
        approval: 'Only the MD approves payments, in the payment run. Urgent payments and vendor advances can go outside the run with a written reason.',
        automatic: ['Post each payment to the ledger and block duplicate payments.'],
      },
      {
        name: 'Commissions & payouts', owner: 'Finance',
        description: 'Calculate sales commissions and prepare venue owner payouts. Finance pays them once they are approved.',
        approval: 'Someone other than the earner approves each commission. The MD approves owner payouts in the payment run.',
      },
      {
        name: 'Bank reconciliation', owner: 'Finance',
        description: 'Import bank statements and match transactions to ledger entries. Categorise unmatched lines.',
        automatic: ['Learn categorisation rules from previous entries.', 'Skip duplicate statement lines.'],
      },
      {
        name: 'Reports', owner: 'Finance / Management',
        description: 'Review the trial balance, profit and loss (P&L), balance sheet and tax reports from the ledger, and any flagged anomalies. The 13-week cash flow forecast is open only to the MD and Finance.',
      },
    ],
  },
  {
    id: 'hr', name: 'People / HR', short: 'People / HR', icon: UsersRound,
    title: 'Employee lifecycle',
    summary: 'From recruitment and onboarding through daily work, growth and exit.',
    handoff: 'People / HR supports staffing across every process.',
    steps: [
      {
        name: 'Recruit', owner: 'HR',
        description: 'Raise a hiring request. Once it is approved, post the opening, move candidates through the pipeline, shortlist and interview them, and make an offer.',
        approval: 'Management approves the hiring request. An offer goes out only after the department head, salary and offer letter approvals are in.',
      },
      {
        name: 'Hire & onboard', owner: 'HR', status: 'Employee · Onboarding → Active',
        description: 'Create an employee record when a candidate accepts an offer. Ask an Admin to create the app login and link it to that record. Work through the onboarding checklist.',
        automatic: ['Mark the employee Active when the onboarding checklist is complete.'],
      },
      {
        name: 'Attendance & leave', owner: 'Employee + manager',
        description: 'Check in and check out with a live photo and your phone’s location switched on. Away from the office, give a reason. HR checks with your manager, then approves the day. Leave requests go up the reporting line for approval.',
      },
      {
        name: 'Performance', owner: 'Manager + HR',
        description: 'Set and review goals and key result areas (KRAs). Recognise good work and award Velos points.',
      },
      {
        name: 'Offboard', owner: 'HR', status: 'Employee · Exited',
        description: 'Complete the clearance checklist and record an exit interview when the employee leaves.',
        automatic: ['Switch off the employee’s linked app login when offboarding is complete. Anyone still signed in is logged out within about 5 minutes.'],
      },
    ],
  },
]

export const byId = (id: string) => processes.find(p => p.id === id)
export const sales = byId('sales')!
export const entries = processes.flatMap(process => process.steps.map((step, index) => ({
  key: process.id + '/' + (index + 1), process, step, index,
})))
export type Entry = (typeof entries)[number]

export function fromHash(hash: string) {
  const key = hash.slice(1)
  return entries.find(e => e.key === key || (key === e.process.id && !e.index)) ||
    entries.find(e => e.process.id === sales.id)!
}

export function findSteps(items: Entry[], input: string) {
  const tokens = input.trim().toLowerCase().split(/\s+/)
  return items.filter(({step, process}) => {
    const content = [process.name, process.short, process.title, step.name, step.owner, step.status,
      step.description, step.approval, ...(step.automatic || [])].join(' ').toLowerCase()
    return tokens.every(token => content.includes(token))
  })
}
