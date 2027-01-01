import type { Metadata } from "next";
import { auth } from "@/../auth";
import { redirect } from "next/navigation";
import { hasPermission } from "@/lib/permissions";
import { getJobOpenings, getRecruitFormOptions } from "@/actions/recruit.actions";
import { JobOpenings } from "./_components/job-openings";

export const metadata: Metadata = { title: "Job Openings" };

export default async function JobOpeningsPage() {
  const session = await auth();
  const role = session?.user?.role;
  if (!role || !hasPermission(role, "recruit:read")) redirect("/dashboard");

  const canWrite = hasPermission(role, "recruit:write");
  const [openings, options] = await Promise.all([
    getJobOpenings(),
    getRecruitFormOptions(),
  ]);

  return (
    <div className="space-y-5">
      <JobOpenings openings={openings} options={options} canWrite={canWrite} />
    </div>
  );
}
