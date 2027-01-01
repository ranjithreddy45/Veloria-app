import { BoardSkeleton } from "@/components/shared/list-skeleton";

// The pipeline header's actions are Sync leads (pipeline:update, which the
// sales roles hold) and Score deals (ai:admin: admins and finance only).
// loading.tsx has no session, so it reserves the one pill a sales user sees;
// the action slot never moves the title, so an admin's second pill arriving
// is the lesser mismatch.
//
// The counts moved from a line above the title into the strip under it
// (1 Jan 2027), so the heading has no eyebrow any more.
export default function Loading() {
  return <BoardSkeleton headerActions={1} />;
}
