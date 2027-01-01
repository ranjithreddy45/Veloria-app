import type { Metadata } from "next";

import { getDocuments } from "@/actions/document.actions";
import { getVenues } from "@/actions/booking.actions";
import { PageHelp } from "@/lib/page-help";
import { DocumentList } from "./_components/document-list";

export const metadata: Metadata = { title: "Documents" };

// ============================================================
// Documents Page
// ============================================================

export default async function DocumentsPage() {
  const [docsResult, venuesResult] = await Promise.all([
    getDocuments(),
    getVenues(),
  ]);

  const documents = docsResult.success ? docsResult.data.data : [];
  const venues = venuesResult.success ? venuesResult.data : [];

  return (
    <div className="space-y-6">
      {/* The title block is drawn by the list, so its "Upload document" button sits beside the title. */}
      <DocumentList
        data={documents}
        venues={venues}
        heading={{
          title: "Documents",
          description: "Upload and organise agreements, invoices and event files.",
          help: <PageHelp id="documents" />,
        }}
      />
    </div>
  );
}
