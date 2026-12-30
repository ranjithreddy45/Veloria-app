import type { ProcessId } from '@/lib/playbook/processes'
import venue from './images/node-0.webp'
import build from './images/node-1.webp'
import sale from './images/node-2.webp'
import people from './images/node-3.webp'
import money from './images/node-4.webp'
import event from './images/node-5.webp'

export const artwork: Record<ProcessId, string> = {
  bd: venue.src, projects: build.src, sales: sale.src, ops: event.src, finance: money.src, hr: people.src,
}
