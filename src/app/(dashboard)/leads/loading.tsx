import { LeadsSkeleton } from "./_components/leads-skeleton";

// Also the loading state of the pages under /leads that have none of their own
// (a lead, new, import, cooling, follow-ups...); LeadsSkeleton tells them apart.
export default function Loading() {
  return <LeadsSkeleton />;
}
