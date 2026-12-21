import Link from "next/link";
import { AlertTriangle, BarChart3, Briefcase, LayoutDashboard, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";

// The dashboard pages, one row of buttons (the current one left out).
const PAGES = [
  { href: "/hr-ops", label: "HR dashboard", icon: LayoutDashboard },
  { href: "/hr-ops/recruitment/dashboard", label: "Recruitment", icon: Briefcase },
  { href: "/hr-ops/attention", label: "Attention", icon: AlertTriangle },
  { href: "/hr-ops/me", label: "My HR view", icon: UserRound },
  { href: "/hr-ops/reports", label: "Reports", icon: BarChart3 },
];

export function DashboardLinks({ current, hide = [] }: { current: string; hide?: string[] }) {
  return (
    <div className="flex flex-wrap gap-2">
      {PAGES.filter((p) => p.href !== current && !hide.includes(p.href)).map((p) => (
        <Button key={p.href} asChild variant="outline" size="sm" className="gap-1.5">
          <Link href={p.href}><p.icon className="size-4" /> {p.label}</Link>
        </Button>
      ))}
    </div>
  );
}
