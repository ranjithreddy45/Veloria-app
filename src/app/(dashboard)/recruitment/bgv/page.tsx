import type { Metadata } from "next";
import { auth } from "@/../auth";
import { redirect } from "next/navigation";
import { hasPermission } from "@/lib/permissions";
import { listBgvChecks, listBgvCandidates } from "@/actions/recruit-bgv.actions";
import { BgvWorkspace } from "./_components/bgv-workspace";

export const metadata: Metadata = { title: "Background Verification" };

export default async function BgvPage() {
  const session = await auth();
  const role = session?.user?.role;
  if (!role || !hasPermission(role, "recruit:read")) redirect("/recruitment");

  const canWrite = hasPermission(role, "recruit:write");
  const [checks, candidates] = await Promise.all([
    listBgvChecks(),
    listBgvCandidates(),
  ]);

  return (
    <div className="space-y-5">
      <BgvWorkspace checks={checks} candidates={candidates} canWrite={canWrite} />
    </div>
  );
}
