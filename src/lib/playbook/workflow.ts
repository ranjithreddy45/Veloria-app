import { entries, type ProcessId } from './processes'

export const nodes: Record<ProcessId, { caption: string }> = {
  bd: { caption: 'Find and sign venue partners.' },
  projects: { caption: 'Get venues ready for bookings.' },
  sales: { caption: 'Turn enquiries into confirmed bookings.' },
  ops: { caption: 'Plan and deliver each event.' },
  finance: { caption: 'Track payments, bills and payouts.' },
  hr: { caption: 'Hire and support staff across teams.' },
}

export const gates = entries.filter(e => e.step.approval).length
export const actions = entries.flatMap(e => e.step.automatic ?? []).length
export const entryAt = (id: ProcessId, index: number) => entries.find(e => e.process.id === id && e.index === index)!
export type Handoff = {
  id: string, label: string, from: ProcessId, to: ProcessId,
  source?: number, destination?: number, explanation: string
}

// The links refer to one-based steps. Payroll is a ledger input in the
// reference, but has no standalone step in the People / HR process.
export const links: Handoff[] = [
  {
    id: 'deal', label: 'Signed deal', from: 'bd', to: 'projects', source: 6, destination: 1,
    explanation: 'When the deal is won, the system creates the property and its onboarding tasks. The project manager receives the venue details and starts the readiness checklist.',
  },
  {
    id: 'venue', label: 'Venue live', from: 'projects', to: 'sales', source: 9, destination: 1,
    explanation: 'Once Operations and Management acknowledge the handover, the venue can go live. Tell Sales, so they can start taking bookings.',
  },
  {
    id: 'booking', label: 'Confirmed booking', from: 'sales', to: 'ops', source: 7, destination: 1,
    explanation: 'When the advance is recorded and the slot is blocked, the system confirms the booking and creates a Banquet Event Order (BEO). The event coordinator receives the order and task checklist.',
  },
  {
    id: 'payment', label: 'Invoices & payments', from: 'sales', to: 'finance', source: 7, destination: 1,
    explanation: 'An invoice records revenue. Each payment posts a receipt and a general ledger entry. Finance checks for missing entries daily.',
  },
  {
    id: 'goods', label: 'Goods received', from: 'ops', to: 'finance', source: 3, destination: 2,
    explanation: 'Procurement records the receipt of goods. This creates a finance entry automatically. Finance then records the vendor bill and adds the payment to the payment run, which the MD approves.',
  },
  {
    id: 'payroll', label: 'Payroll', from: 'hr', to: 'finance',
    explanation: 'Post each payroll run to the general ledger from its page once it is locked. It does not post by itself. People / HR supports staffing across all teams. Payroll is a ledger input with no separate step in this playbook.',
  },
]
