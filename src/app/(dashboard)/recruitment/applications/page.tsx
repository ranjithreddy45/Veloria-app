import type { Metadata } from "next";
import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { redirect } from "next/navigation";
import { getApplications, getRecruitFormOptions } from "@/actions/recruit.actions";
import { Applications } from "./_components/applications";

export const metadata: Metadata = { title: "Applications" };

export default async function ApplicationsPage() {
  const session = await auth();
  const role = session?.user?.role;
  if (!role || !hasPermission(role, "recruit:read")) redirect("/dashboard");

  const canWrite = hasPermission(role, "recruit:write");
  const [apps, options] = await Promise.all([getApplications(), getRecruitFormOptions()]);

  return (
    <div className="space-y-5">
      <Applications apps={apps} options={options} canWrite={canWrite} />
    </div>
  );
}
