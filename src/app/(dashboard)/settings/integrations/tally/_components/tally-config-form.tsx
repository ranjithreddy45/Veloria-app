"use client";

import { useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { LookCard as Card } from "@/app/(dashboard)/settings/_components/look-card";
import { AlertCircle } from "lucide-react";

export function TallyConfigForm() {
  const [apiKey, setApiKey] = useState("");
  const [companyId, setCompanyId] = useState("");
  const [autoSync, setAutoSync] = useState(false);
  const [saved, setSaved] = useState(false);

  function handleSave() {
    // Placeholder — no real save, just show confirmation
    setSaved(true);
    setTimeout(() => setSaved(false), 3000);
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Tally configuration</CardTitle>
        <CardDescription>
          Connect your Tally account for automatic accounting sync.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {/* Placeholder Notice */}
        <div className="flex items-start gap-3 rounded-lg border border-warning/20 bg-warning/10 p-3">
          <AlertCircle className="mt-0.5 size-4 shrink-0 text-warning" />
          <p className="text-sm text-warning">
            This is a placeholder integration. Real Tally API will be connected
            later.
          </p>
        </div>

        {/* API Key */}
        <div className="space-y-2">
          <Label htmlFor="apiKey">API key</Label>
          <Input
            id="apiKey"
            type="password"
            placeholder="Enter your Tally API key"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
          />
        </div>

        {/* Company ID */}
        <div className="space-y-2">
          <Label htmlFor="companyId">Company ID</Label>
          <Input
            id="companyId"
            placeholder="Enter your Tally Company ID"
            value={companyId}
            onChange={(e) => setCompanyId(e.target.value)}
          />
        </div>

        {/* Auto-Sync Toggle */}
        <div className="flex items-center justify-between rounded-lg border p-3">
          <div>
            <Label htmlFor="autoSync" className="text-sm font-medium">
              Auto-sync
            </Label>
            <p className="text-xs text-muted-foreground">
              Automatically sync invoices, payments, and payouts to Tally.
            </p>
          </div>
          <Switch
            id="autoSync"
            checked={autoSync}
            onCheckedChange={setAutoSync}
          />
        </div>

        {/* Save Button */}
        <div className="flex items-center gap-3">
          <Button onClick={handleSave} disabled={!apiKey || !companyId}>
            Save configuration
          </Button>
          {saved && (
            <span className="text-sm text-success">
              Configuration saved (placeholder)
            </span>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
