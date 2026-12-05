import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { FileText, UserX } from "lucide-react";
import { auth } from "@/../auth";
import { FEATURES } from "@/config/features";
import { PageHeader } from "@/components/layout/page-header";
import { EmptyState } from "@/components/ui/empty-state";
import { getMyAckDocuments } from "@/actions/hr-documents.actions";
import { MyAckDocuments } from "./_components/my-ack-documents";

export const metadata: Metadata = { title: "Company Policies" };

// ============================================================
// Employee self-service — company policies that ask every employee for a
// read-acknowledgement. Lives under /me because /people/documents (where HR
// publishes them) is hr:read-gated, so the employees the acknowledgement is
// for could never reach the Acknowledge button.
// ============================================================

export default async function MyDocumentsPage() {
  if (!FEATURES.hr || !FEATURES.hrDocuments) notFound();
  const session = await auth();
  if (!session?.user?.id) notFound();

  const { docs, linked } = await getMyAckDocuments();
  const pending = docs.filter((d) => d.acknowledgements.length === 0).length;

  return (
    <div className="space-y-6">
      <PageHeader
        icon={FileText}
        accent="emerald"
        eyebrow="My space"
        title="Company policies"
        description={
          pending > 0
            ? `${pending} polic${pending === 1 ? "y needs" : "ies need"} your acknowledgement. Open each one, read it, then click Acknowledge.`
            : "Policies HR has asked everyone to read. Open each one, read it, then click Acknowledge."
        }
      />

      {!linked ? (
        <div className="rounded-[22px] border border-dashed bg-card/40">
          <EmptyState
            icon={<UserX className="size-5" />}
            title="No employee profile linked"
            description="Your login isn’t connected to an employee record yet, so there are no policies to acknowledge. Ask HR to link your profile."
          />
        </div>
      ) : docs.length === 0 ? (
        <div className="rounded-[22px] border border-dashed bg-card/40">
          <EmptyState
            icon={<FileText className="size-5" />}
            title="Nothing to acknowledge"
            description="When HR publishes a policy that everyone must read, it will appear here."
          />
        </div>
      ) : (
        <MyAckDocuments docs={docs as never} />
      )}
    </div>
  );
}
