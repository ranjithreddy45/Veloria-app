import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { getMyProfile } from "@/actions/staff-photo.actions";
import { SectionCard } from "@/components/ui/list-card";
import { LOOK_LABEL } from "@/lib/ui/workspace-look";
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

  return (
    <div className="space-y-6">
      <PageHeader title="My profile" description="Add a clear photo of your face, so the team knows you and HR can match your check-in photos." />
      <ProfilePhoto name={me.name} image={me.image} subtitle={[me.employee?.designation, me.employee?.department].filter(Boolean).join(" · ")} />
      <SectionCard title="My details" aria-label="My details">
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
  );
}
