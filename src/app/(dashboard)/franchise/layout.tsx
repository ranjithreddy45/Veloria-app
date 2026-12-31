import { notFound } from "next/navigation";
import { FRANCHISE_MODULE_ENABLED } from "@/config/feature-flags";

// Franchise is removed (FRANCHISE_MODULE_ENABLED, src/config/feature-flags.ts):
// every page under /franchise 404s, nothing is deleted.
export default function FranchiseLayout({ children }: { children: React.ReactNode }) {
  if (!FRANCHISE_MODULE_ENABLED) notFound();
  return children;
}
