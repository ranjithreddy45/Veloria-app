import type React from "react";
import { LookScope } from "@/app/(dashboard)/hr-ops/_components/look-scope";

// Every card on these pages takes the shape of the Leads and Dashboard cards.
export default function Layout({ children }: { children: React.ReactNode }) {
  return <LookScope>{children}</LookScope>;
}
