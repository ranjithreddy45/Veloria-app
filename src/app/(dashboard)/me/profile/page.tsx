import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { getMyProfile } from "@/actions/staff-photo.actions";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { FEATURES } from "@/config/features";
import { SectionCard } from "@/components/ui/list-card";
import { LOOK_BUTTON, LOOK_LABEL, LOOK_LINK } from "@/lib/ui/workspace-look";
import { ProfilePhoto } from "./_components/profile-photo";

export const metadata: Metadata = { title: "My profile" };

// Lives under /me so every staff login can reach it (/people needs hr:read).
export default async function MyProfilePage() {
  const me = await getMyProfile();
  if (!me) notFound();

  const details: [string, string | null | undefined][] = [
    ["Employee code", me.employee?.empCode],
    ["Role", me.employee?.designation],
    ["Department", me.employee?.department],
    ["Reports to", me.employee?.manager],
    ["Sign-in email", me.email],
    ["Phone", me.employee?.phone],
  ];

  // The person's own pages, as in the menu's "My HR" group. Each is open to
  // every staff login; a page behind a switched-off module is left out.
  const selfService: [string, string, boolean][] = [
    ["My Attendance", "/me/attendance", FEATURES.hr && FEATURES.hrAttendance],
    ["My Leave", "/me/leave", FEATURES.hr && FEATURES.hrLeave],
    ["My Payslips", "/me/payslips", FEATURES.hrPayroll],
    ["My KRA", "/me/kra", true],
    ["My Reimbursements", "/me/reimbursements", FEATURES.hr],
    ["Team Requests", "/me/team-requests", FEATURES.hr && (FEATURES.hrLeave || FEATURES.hrAttendance)],
    ["Company Policies", "/me/documents", FEATURES.hr && FEATURES.hrDocuments],
    ["Help Desk", "/me/helpdesk", FEATURES.hr && FEATURES.hrHelpdesk],
  ];

  return (
    <div className="space-y-6">
      <PageHeader title="My profile" description="Check your personal details and add a clear photo of your face, so the team knows you and HR can match your check-in photos." />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,340px)_minmax(0,1fr)] lg:gap-5">
      <ProfilePhoto
        name={me.name}
        image={me.image}
        subtitle={[me.employee?.designation, me.employee?.department].filter(Boolean).join(" · ")}
        footer={<Link href="/me/security" className={LOOK_LINK}>Security &amp; 2FA <ArrowRight className="size-4" aria-hidden /></Link>}
      />
      <SectionCard title="Personal details" aria-label="Personal details">
        <dl className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
          {details.filter(([, v]) => v).map(([label, v]) => (
            <div key={label} className="min-w-0">
              <dt className={LOOK_LABEL}>{label}</dt>
              <dd className="mt-0.5 break-words text-[14px] font-medium text-foreground">{v}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-4 text-[12.5px] text-muted-foreground">
          {me.employee ? "Something wrong here? Ask HR to correct it." : "Your login isn’t linked to an employee record yet. Ask HR to link it."}
        </p>
      </SectionCard>
      </div>
      <SectionCard title="Self-service" description="Your own attendance, leave, pay and requests.">
        <nav aria-label="Self-service" className="flex flex-wrap gap-2">
          {selfService.filter(([, , on]) => on).map(([label, href]) => (
            <Link key={href} href={href} className={`${LOOK_BUTTON} max-sm:flex-1 max-sm:basis-[calc(50%-4px)]`}>{label}</Link>
          ))}
        </nav>
      </SectionCard>
    </div>
  );
}
