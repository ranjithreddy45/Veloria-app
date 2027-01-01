import type { Metadata } from "next";
import { PageHeader } from "@/components/layout/page-header";
import { getGadsSettings } from "@/actions/gads-config.actions";
import { GadsSettingsForm } from "./_components/gads-settings-form";

export const metadata: Metadata = { title: "Google Ads — Lead quality" };
export const dynamic = "force-dynamic";

export default async function GoogleAdsSettingsPage() {
  const res = await getGadsSettings();
  const data = res.success ? res.data : null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Google Ads"
        description="Map qualified leads to conversion values by event type, and manage the key the conversion uploader uses to send qualified leads and bookings back to Google."
      />
      {data ? (
        <GadsSettingsForm
          buckets={data.buckets}
          hasApiKey={data.hasApiKey}
          apiKeyMasked={data.apiKeyMasked}
        />
      ) : (
        <p className="text-sm text-muted-foreground">
          {res.success ? "No settings." : res.error}
        </p>
      )}
    </div>
  );
}
