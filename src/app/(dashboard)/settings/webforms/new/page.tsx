import type { Metadata } from "next";
import { CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { LookCard as Card } from "@/app/(dashboard)/settings/_components/look-card";
import { PageHeader } from "@/components/layout/page-header";
import { WebformForm } from "../_components/webform-form";

export const metadata: Metadata = { title: "New Webform" };

// ============================================================
// New Webform Page
// ============================================================

export default function NewWebformPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Create webform"
        description="Build a new lead capture form for your website."
      />
      <Card>
        <CardHeader>
          <CardTitle>Form details</CardTitle>
        </CardHeader>
        <CardContent>
          <WebformForm mode="create" />
        </CardContent>
      </Card>
    </div>
  );
}
