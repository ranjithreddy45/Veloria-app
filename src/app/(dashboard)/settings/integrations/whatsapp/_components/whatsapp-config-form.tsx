"use client";

import { useState, useTransition } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { LookCard as Card } from "@/app/(dashboard)/settings/_components/look-card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import {
  AlertCircle,
  CheckCircle2,
  Copy,
  ExternalLink,
  Loader2,
  Wifi,
} from "lucide-react";
import { toast } from "sonner";
import {
  saveWhatsAppConfig,
  testWhatsAppConnectionAction,
  deleteWhatsAppConfig,
} from "@/actions/whatsapp-config.actions";

// ============================================================
// Types
// ============================================================

interface WhatsAppConfigData {
  id: string;
  provider: string;
  accessToken: string | null;
  phoneNumberId: string | null;
  businessAccountId: string | null;
  appSecret: string | null;
  apiEndpoint: string | null;
  crmWebhookUrl: string | null;
  crmWebhookSecret: string | null;
  eventSigningSecret: string | null;
  verifyToken: string;
  aisensyProjectId?: string | null;
  aisensyApiPassword?: string | null;
  aisensyApiEndpoint?: string | null;
  aisensyWebhookSecret?: string | null;
  aisensyVerifyToken?: string | null;
  // Approved templates for customer messages (blank = plain-text fallback)
  otpTemplateName?: string | null;
  otpTemplateLanguage?: string | null;
  bookingUpdateTemplateName?: string | null;
  guestInviteTemplateName?: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

interface WhatsAppConfigFormProps {
  initialConfig: WhatsAppConfigData | null;
}

type Provider = "META" | "WEFLUX" | "AISENSY";

// ============================================================
// Component
// ============================================================

export function WhatsAppConfigForm({ initialConfig }: WhatsAppConfigFormProps) {
  const [provider, setProvider] = useState<Provider>(
    (initialConfig?.provider as Provider) || "WEFLUX"
  );
  const [accessToken, setAccessToken] = useState(initialConfig?.accessToken || "");
  const [phoneNumberId, setPhoneNumberId] = useState(
    initialConfig?.phoneNumberId || ""
  );
  const [businessAccountId, setBusinessAccountId] = useState(
    initialConfig?.businessAccountId || ""
  );
  const [appSecret, setAppSecret] = useState(initialConfig?.appSecret || "");
  const [apiEndpoint, setApiEndpoint] = useState(initialConfig?.apiEndpoint || "");
  const [crmWebhookUrl, setCrmWebhookUrl] = useState(initialConfig?.crmWebhookUrl || "");
  const [crmWebhookSecret, setCrmWebhookSecret] = useState(initialConfig?.crmWebhookSecret || "");
  const [eventSigningSecret, setEventSigningSecret] = useState(
    initialConfig?.eventSigningSecret || ""
  );
  const [verifyToken, setVerifyToken] = useState(
    initialConfig?.verifyToken || "veloria_whatsapp_verify"
  );
  const [aisensyProjectId, setAisensyProjectId] = useState(initialConfig?.aisensyProjectId || "");
  const [aisensyApiPassword, setAisensyApiPassword] = useState(
    initialConfig?.aisensyApiPassword || ""
  );
  const [aisensyApiEndpoint, setAisensyApiEndpoint] = useState(
    initialConfig?.aisensyApiEndpoint || ""
  );
  const [aisensyWebhookSecret, setAisensyWebhookSecret] = useState(
    initialConfig?.aisensyWebhookSecret || ""
  );
  const [aisensyVerifyToken, setAisensyVerifyToken] = useState(
    initialConfig?.aisensyVerifyToken || ""
  );
  const [otpTemplateName, setOtpTemplateName] = useState(initialConfig?.otpTemplateName || "");
  const [otpTemplateLanguage, setOtpTemplateLanguage] = useState(
    initialConfig?.otpTemplateLanguage || "en"
  );
  const [bookingUpdateTemplateName, setBookingUpdateTemplateName] = useState(
    initialConfig?.bookingUpdateTemplateName || ""
  );
  const [guestInviteTemplateName, setGuestInviteTemplateName] = useState(
    initialConfig?.guestInviteTemplateName || ""
  );
  const [connected, setConnected] = useState(false);
  const [connectionInfo, setConnectionInfo] = useState("");
  const [isPending, startTransition] = useTransition();
  const [testingConnection, setTestingConnection] = useState(false);

  const origin =
    typeof window !== "undefined" ? window.location.origin : "https://app.theveloriagrand.com";
  const isWeflux = provider === "WEFLUX";
  const isAiSensy = provider === "AISENSY";
  // Meta is the only remaining provider, but spell it out: a later provider
  // must not silently inherit the Meta-only fields.
  const isMeta = provider === "META";
  const webhookUrl = isAiSensy
    ? `${origin}/api/webhooks/aisensy?token=${encodeURIComponent(aisensyVerifyToken)}`
    : isWeflux
      ? `${origin}/api/webhooks/weflux?token=${encodeURIComponent(verifyToken)}`
      : `${origin}/api/webhooks/whatsapp`;

  function handleSave() {
    startTransition(async () => {
      // A thrown/5xx save must SURFACE, never silently revert: without this
      // try/catch a transient 503 left the admin thinking it saved when it
      // didn't (Issue 6).
      try {
        const result = await saveWhatsAppConfig({
          id: initialConfig?.id,
          provider,
          accessToken,
          phoneNumberId: phoneNumberId || undefined,
          businessAccountId: businessAccountId || undefined,
          appSecret: appSecret || undefined,
          apiEndpoint: apiEndpoint || undefined,
          crmWebhookUrl: crmWebhookUrl || undefined,
          crmWebhookSecret: crmWebhookSecret || undefined,
          eventSigningSecret: eventSigningSecret || undefined,
          verifyToken,
          aisensyProjectId: aisensyProjectId.trim() || undefined,
          aisensyApiPassword: aisensyApiPassword || undefined,
          aisensyApiEndpoint: aisensyApiEndpoint.trim() || undefined,
          aisensyWebhookSecret: aisensyWebhookSecret || undefined,
          aisensyVerifyToken: aisensyVerifyToken.trim() || undefined,
          otpTemplateName: otpTemplateName.trim(),
          otpTemplateLanguage: otpTemplateLanguage.trim(),
          bookingUpdateTemplateName: bookingUpdateTemplateName.trim(),
          guestInviteTemplateName: guestInviteTemplateName.trim(),
          isActive: true,
        });

        if (result.success) {
          toast.success("WhatsApp configuration saved successfully");
        } else {
          toast.error(result.error || "Failed to save configuration");
        }
      } catch {
        toast.error("Couldn't save — the server didn't respond. Nothing was changed; please try again.");
      }
    });
  }

  async function handleTestConnection() {
    setTestingConnection(true);
    try {
      const result = await testWhatsAppConnectionAction();

      if (result.success && "data" in result) {
        setConnected(true);
        setConnectionInfo(result.data?.message || "Connected");
        // The full report (AiSensy: every approved template, the missing ones,
        // language mismatches) is shown in the panel below; the toast gets its
        // first line only.
        toast.success(result.data?.message?.split("\n")[0] || "Connection successful");
      } else {
        setConnected(false);
        setConnectionInfo("");
        toast.error(
          ("error" in result && result.error) || "Connection test failed"
        );
      }
    } catch {
      toast.error("Connection test failed");
    } finally {
      setTestingConnection(false);
    }
  }

  function handleDelete() {
    if (!initialConfig?.id) return;

    startTransition(async () => {
      const result = await deleteWhatsAppConfig(initialConfig.id);
      if (result.success) {
        toast.success("WhatsApp configuration deleted");
        setAccessToken("");
        setPhoneNumberId("");
        setBusinessAccountId("");
        setAppSecret("");
        setApiEndpoint("");
        setCrmWebhookUrl("");
        setCrmWebhookSecret("");
        setEventSigningSecret("");
        setVerifyToken("veloria_whatsapp_verify");
        setOtpTemplateName("");
        setOtpTemplateLanguage("en");
        setBookingUpdateTemplateName("");
        setGuestInviteTemplateName("");
        setConnected(false);
        setConnectionInfo("");
      } else {
        toast.error(result.error || "Failed to delete configuration");
      }
    });
  }

  function copyToClipboard(text: string, label: string) {
    navigator.clipboard.writeText(text);
    toast.success(`${label} copied to clipboard`);
  }

  const isConfigured = !!initialConfig?.id;
  const canSave = isAiSensy
    ? !!(aisensyProjectId && aisensyApiPassword)
    : isWeflux
      ? !!accessToken
      : !!(accessToken && phoneNumberId && businessAccountId);

  return (
    <div className="space-y-6">
      {/* Configuration Card */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="text-lg">
                WhatsApp Business configuration
              </CardTitle>
              <CardDescription>
                Connect a WhatsApp Business provider to send and receive messages.
                Everything in the app that uses WhatsApp routes through this.
              </CardDescription>
            </div>
            <Badge
              variant="outline"
              className={
                isConfigured
                  ? "bg-success/15 text-success border-success/20"
                  : "bg-muted text-muted-foreground border-border"
              }
            >
              {isConfigured ? "Configured" : "Not Configured"}
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-5">
          {/* Provider selector */}
          <div className="space-y-2">
            <Label>Provider</Label>
            <Select value={provider} onValueChange={(v) => setProvider(v as Provider)}>
              <SelectTrigger className="w-full sm:w-[280px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="WEFLUX">Weflux</SelectItem>
                <SelectItem value="AISENSY">AiSensy</SelectItem>
                <SelectItem value="META">Meta WhatsApp Cloud API</SelectItem>
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              {isAiSensy
                ? "AiSensy is a Meta-approved BSP. Sending uses a Custom App (Project ID + API password); receiving needs the webhook below. Templates must be approved in AiSensy under the same names used here."
                : isWeflux
                  ? "Weflux is a Meta-approved BSP that manages the WhatsApp Business API for you. You only need your API key."
                  : "Direct Meta Cloud API — requires a Meta developer app, phone number ID and permanent token."}
            </p>
          </div>

          {/* Access token / API key — Meta and Weflux only. AiSensy authenticates
              with a Project ID + API password pair instead (below). */}
          {!isAiSensy && (
          <div className="space-y-2">
            <Label htmlFor="waAccessToken">
              {isWeflux ? "Weflux API Key" : "Permanent Access Token"}{" "}
              <span className="text-destructive">*</span>
            </Label>
            <Input
              id="waAccessToken"
              type="password"
              placeholder={isWeflux ? "wfx_live_..." : "EAAxxxxxxx..."}
              value={accessToken}
              onChange={(e) => setAccessToken(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              {isWeflux ? (
                <>Copy from your weflux workspace &rarr; Integration &rarr; API keys. Keep it secret.</>
              ) : (
                <>
                  Generate from Meta Business Settings &rarr; System Users with{" "}
                  <code>whatsapp_business_messaging</code> permission.
                </>
              )}
            </p>
            {isWeflux &&
              accessToken &&
              !accessToken.includes("***") &&
              !accessToken.trim().startsWith("wfx_live_") && (
                <p className="text-xs font-medium text-amber-600 dark:text-amber-400">
                  That doesn&rsquo;t look like a Weflux <strong>API key</strong> — it should start
                  with <code>wfx_live_</code>. The <code>wfx_crm_</code> and <code>wfx_sub_</code>{" "}
                  secrets go in the &ldquo;Weflux CRM sync&rdquo; fields below, not here.
                </p>
              )}
          </div>
          )}

          {/* AiSensy Custom App credentials */}
          {isAiSensy && (
            <div className="space-y-4 rounded-lg border border-border/70 bg-muted/20 p-4">
              <div className="text-sm font-semibold">AiSensy Custom App</div>
              <div className="space-y-2">
                <Label htmlFor="waAisensyProject">
                  Project ID <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="waAisensyProject"
                  placeholder="e.g. 66f0c1d2a3b4c5d6e7f80912"
                  value={aisensyProjectId}
                  onChange={(e) => setAisensyProjectId(e.target.value)}
                />
                <p className="text-xs text-muted-foreground">
                  AiSensy &rarr; Manage &rarr; API Key / Custom App. It is the id shown next to your
                  project, not the campaign API key.
                </p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="waAisensyPassword">
                  API password <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="waAisensyPassword"
                  type="password"
                  placeholder="Custom App password"
                  value={aisensyApiPassword}
                  onChange={(e) => setAisensyApiPassword(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="waAisensyEndpoint">API endpoint (optional)</Label>
                <Input
                  id="waAisensyEndpoint"
                  placeholder="https://apis.aisensy.com"
                  value={aisensyApiEndpoint}
                  onChange={(e) => setAisensyApiEndpoint(e.target.value)}
                />
                <p className="text-xs text-muted-foreground">
                  Leave blank unless AiSensy gave you a different base URL. Only
                  <code> aisensy.com</code> hosts are accepted.
                </p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="waAisensySecret">Webhook signing secret</Label>
                <Input
                  id="waAisensySecret"
                  type="password"
                  placeholder="From the Custom App webhook settings"
                  value={aisensyWebhookSecret}
                  onChange={(e) => setAisensyWebhookSecret(e.target.value)}
                />
                <p className="text-xs text-muted-foreground">
                  Needed to RECEIVE messages — every delivery is rejected unless its
                  signature matches. Sending works without it.
                </p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="waAisensyToken">Webhook URL token</Label>
                <div className="flex gap-2">
                  <Input
                    id="waAisensyToken"
                    placeholder="a secret string of your choice"
                    value={aisensyVerifyToken}
                    onChange={(e) => setAisensyVerifyToken(e.target.value)}
                  />
                  <Button
                    variant="outline"
                    size="icon"
                    className="shrink-0"
                    onClick={() => copyToClipboard(aisensyVerifyToken, "Token")}
                    type="button"
                  >
                    <Copy className="size-4" />
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">
                  Embedded in the webhook URL below so only AiSensy can post to this app.
                </p>
              </div>
            </div>
          )}

          {/* Weflux-only: optional API endpoint override */}
          {isWeflux && (
            <div className="space-y-2">
              <Label htmlFor="waApiEndpoint">Weflux API endpoint (optional)</Label>
              <Input
                id="waApiEndpoint"
                placeholder="https://app.weflux.in/api/public/v1"
                value={apiEndpoint}
                onChange={(e) => setApiEndpoint(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                Leave blank to use the default (<code>https://app.weflux.in/api/public/v1</code>).
                Only change this if weflux gives you a different base URL.
              </p>
            </div>
          )}

          {/* Weflux CRM sync — all in-app, no Vercel env vars needed. */}
          {isWeflux && (
            <div className="space-y-4 rounded-lg border border-border/70 bg-muted/20 p-4">
              <div className="text-sm font-semibold">Weflux CRM sync</div>
              <div className="space-y-2">
                <Label htmlFor="waCrmUrl">Lead-push webhook URL</Label>
                <Input
                  id="waCrmUrl"
                  placeholder="https://app.weflux.in/api/v1/integrations/crm/webhook/…"
                  value={crmWebhookUrl}
                  onChange={(e) => setCrmWebhookUrl(e.target.value)}
                />
                <p className="text-xs text-muted-foreground">
                  From Weflux &rarr; Integration &rarr; CRM. Every new lead is pushed here so
                  Weflux creates the contact and runs its first-message automation.
                </p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="waCrmSecret">Lead-push signing secret</Label>
                <Input
                  id="waCrmSecret"
                  type="password"
                  placeholder="wfx_crm_…"
                  value={crmWebhookSecret}
                  onChange={(e) => setCrmWebhookSecret(e.target.value)}
                />
                <p className="text-xs text-muted-foreground">
                  Signs the leads we send to Weflux (shown beside the connection in Weflux).
                </p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="waEventSecret">Inbound event signing secret</Label>
                <Input
                  id="waEventSecret"
                  type="password"
                  placeholder="wfx_sub_…"
                  value={eventSigningSecret}
                  onChange={(e) => setEventSigningSecret(e.target.value)}
                />
                <p className="text-xs text-muted-foreground">
                  From Weflux &rarr; Outbound endpoints. Verifies the messages &amp; statuses
                  Weflux sends back to your inbox.
                </p>
              </div>
            </div>
          )}

          {/* Meta-only fields */}
          {isMeta && (
            <>
              <div className="space-y-2">
                <Label htmlFor="waPhoneNumberId">
                  Phone number ID <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="waPhoneNumberId"
                  placeholder="e.g. 123456789012345"
                  value={phoneNumberId}
                  onChange={(e) => setPhoneNumberId(e.target.value)}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="waBusinessAccountId">
                  Business account ID <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="waBusinessAccountId"
                  placeholder="e.g. 123456789012345"
                  value={businessAccountId}
                  onChange={(e) => setBusinessAccountId(e.target.value)}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="waAppSecret">App secret</Label>
                <Input
                  id="waAppSecret"
                  type="password"
                  placeholder="Optional — for webhook signature verification"
                  value={appSecret}
                  onChange={(e) => setAppSecret(e.target.value)}
                />
                <p className="text-xs text-muted-foreground">
                  Meta App Settings &rarr; Basic. Used to verify inbound webhook signatures.
                </p>
              </div>
            </>
          )}

          {/* Verify / webhook secret token — Meta and Weflux. AiSensy has its own
              pair inside the Custom App block above. */}
          {!isAiSensy && (
          <div className="space-y-2">
            <Label htmlFor="waVerifyToken">
              {isWeflux ? "Webhook Secret Token" : "Webhook Verify Token"}{" "}
              <span className="text-destructive">*</span>
            </Label>
            <div className="flex gap-2">
              <Input
                id="waVerifyToken"
                placeholder="veloria_whatsapp_verify"
                value={verifyToken}
                onChange={(e) => setVerifyToken(e.target.value)}
              />
              <Button
                variant="outline"
                size="icon"
                className="shrink-0"
                onClick={() => copyToClipboard(verifyToken, "Token")}
                type="button"
              >
                <Copy className="size-4" />
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              {isWeflux
                ? "A secret string of your choice. It's embedded in the webhook URL below so only weflux can post to your app."
                : "A custom string you also enter in the Meta Developer Console for webhook verification."}
            </p>
          </div>
          )}

          {/* Customer message templates (both providers) */}
          <div className="space-y-4 rounded-lg border border-border/70 bg-muted/20 p-4">
            <div className="space-y-1">
              <div className="text-sm font-semibold">Customer message templates</div>
              <p className="text-xs text-muted-foreground">
                WhatsApp only delivers free text to people who messaged you in the last 24 hours.
                To reach customers at any time, create these templates in{" "}
                {isWeflux ? "Weflux" : "Meta WhatsApp Manager"}, wait for approval, then enter the
                exact approved names here. Leave a name blank to send plain text instead.
              </p>
            </div>
            <div className="grid gap-4 sm:grid-cols-[1fr_9rem]">
              <div className="space-y-2">
                <Label htmlFor="waOtpTemplate">Sign-in code template</Label>
                <Input
                  id="waOtpTemplate"
                  placeholder="e.g. customer_sign_in_code"
                  value={otpTemplateName}
                  onChange={(e) => setOtpTemplateName(e.target.value)}
                />
                <p className="text-xs text-muted-foreground">
                  Sends the 6-digit code customers use to sign in to the customer app. Use an
                  authentication template whose only variable is the code.
                </p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="waOtpLanguage">Template language</Label>
                <Input
                  id="waOtpLanguage"
                  placeholder="en"
                  value={otpTemplateLanguage}
                  onChange={(e) => setOtpTemplateLanguage(e.target.value)}
                />
                <p className="text-xs text-muted-foreground">As approved, e.g. en, en_US or hi.</p>
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="waBookingUpdateTemplate">Booking update template</Label>
              <Input
                id="waBookingUpdateTemplate"
                placeholder="e.g. booking_update"
                value={bookingUpdateTemplateName}
                onChange={(e) => setBookingUpdateTemplateName(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                For booking update messages sent to customers.
              </p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="waGuestInviteTemplate">Invite template</Label>
              <Input
                id="waGuestInviteTemplate"
                placeholder="e.g. event_invite"
                value={guestInviteTemplateName}
                onChange={(e) => setGuestInviteTemplateName(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                For guest invitations, whether a host sends them from the customer app or the team sends them from the guest list.
              </p>
            </div>
          </div>

          {/* Connection Status */}
          {connected && connectionInfo && (
            <div className="flex items-start gap-3 rounded-lg border border-success/20 bg-success/10 p-3">
              <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" />
              <p className="min-w-0 whitespace-pre-line break-words text-sm text-success">{connectionInfo}</p>
            </div>
          )}

          {/* Actions */}
          <div className="flex flex-wrap items-center gap-3">
            <Button onClick={handleSave} disabled={isPending || !canSave}>
              {isPending ? (
                <>
                  <Loader2 className="mr-2 size-4 animate-spin" />
                  Saving...
                </>
              ) : (
                "Save Configuration"
              )}
            </Button>
            <Button
              variant="outline"
              onClick={handleTestConnection}
              disabled={testingConnection || !isConfigured}
            >
              {testingConnection ? (
                <>
                  <Loader2 className="mr-2 size-4 animate-spin" />
                  Testing...
                </>
              ) : (
                <>
                  <Wifi className="mr-2 size-4" />
                  Test Connection
                </>
              )}
            </Button>
            {isConfigured && (
              <Button
                variant="destructive"
                size="sm"
                onClick={handleDelete}
                disabled={isPending}
              >
                Remove configuration
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Webhook URL Card */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Webhook configuration</CardTitle>
          <CardDescription>
            {isAiSensy
              ? "Add this URL to your AiSensy Custom App so incoming messages and delivery statuses reach your inbox."
              : isWeflux
                ? "Add this URL in your weflux workspace so incoming messages and delivery statuses reach your inbox."
                : "Configure this URL in your Meta Developer Console to receive incoming messages and delivery status updates."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label>
              {isWeflux || isAiSensy ? "Webhook URL (includes your secret token)" : "Callback URL"}
            </Label>
            <div className="flex gap-2">
              <Input value={webhookUrl} readOnly className="font-mono text-sm" />
              <Button
                variant="outline"
                size="icon"
                className="shrink-0"
                onClick={() => copyToClipboard(webhookUrl, "Webhook URL")}
                type="button"
              >
                <Copy className="size-4" />
              </Button>
            </div>
          </div>

          {isMeta && (
            <div className="space-y-2">
              <Label>Verify token</Label>
              <div className="flex gap-2">
                <Input value={verifyToken} readOnly className="font-mono text-sm" />
                <Button
                  variant="outline"
                  size="icon"
                  className="shrink-0"
                  onClick={() => copyToClipboard(verifyToken, "Verify Token")}
                  type="button"
                >
                  <Copy className="size-4" />
                </Button>
              </div>
            </div>
          )}

          <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 dark:border-blue-800 dark:bg-blue-950">
            <p className="text-sm text-blue-700 dark:text-blue-300">
              {isAiSensy ? (
                <>
                  <strong>In AiSensy:</strong> open the Custom App&rsquo;s webhook settings, paste
                  the URL above, and subscribe to <code>message.sender.user</code>,{" "}
                  <code>message.created</code> and <code>message.status.updated</code>.
                </>
              ) : isWeflux ? (
                <>
                  <strong>In weflux:</strong> open Webhooks / Developer settings, paste the URL
                  above, and enable the message-received and delivery-status events.
                </>
              ) : (
                <>
                  <strong>Subscribed Fields:</strong> Select <code>messages</code> in the Meta
                  Developer Console webhook settings.
                </>
              )}
            </p>
          </div>
        </CardContent>
      </Card>

      {/* Setup Guide */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">Setup guide</CardTitle>
          <CardDescription>
            {isAiSensy
              ? "Paste the Custom App credentials above, add the webhook URL in AiSensy, then get every template re-approved under AiSensy before switching over."
              : isWeflux
                ? "Connect weflux in a few minutes."
                : "Step-by-step instructions to set up Meta WhatsApp Cloud API."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {isWeflux ? (
            <Accordion type="single" collapsible className="w-full">
              <AccordionItem value="w1">
                <AccordionTrigger className="text-sm">
                  Step 1: Paste your weflux API key
                </AccordionTrigger>
                <AccordionContent className="text-sm text-muted-foreground space-y-2">
                  <p>
                    In your{" "}
                    <a
                      href="https://www.bulkmessagesender.com/"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-blue-600 underline inline-flex items-center gap-1"
                    >
                      weflux workspace <ExternalLink className="size-3" />
                    </a>
                    , open <strong>Settings &rarr; API</strong>, copy your{" "}
                    <code>wfx_live_…</code> key into the field above, and Save.
                  </p>
                </AccordionContent>
              </AccordionItem>
              <AccordionItem value="w2">
                <AccordionTrigger className="text-sm">
                  Step 2: Point weflux&rsquo;s webhook at this app
                </AccordionTrigger>
                <AccordionContent className="text-sm text-muted-foreground space-y-2">
                  <p>
                    In weflux, open the <strong>Webhooks / Developer</strong> settings, add a
                    webhook, and paste the <strong>Webhook URL</strong> shown above (it already
                    contains your secret token). Enable the message-received and delivery-status
                    events.
                  </p>
                </AccordionContent>
              </AccordionItem>
              <AccordionItem value="w3">
                <AccordionTrigger className="text-sm">
                  Step 3: Test & go
                </AccordionTrigger>
                <AccordionContent className="text-sm text-muted-foreground space-y-2">
                  <p>
                    Click <strong>Test Connection</strong> above. Once it&rsquo;s green, every
                    WhatsApp the app sends (OTP logins, lead replies, reminders, review requests)
                    goes through weflux, and customer replies land in your WhatsApp inbox.
                  </p>
                  <p>
                    Template messages must be approved in weflux, and the app&rsquo;s template
                    names must match the ones you create there.
                  </p>
                </AccordionContent>
              </AccordionItem>
            </Accordion>
          ) : (
            <Accordion type="single" collapsible className="w-full">
              <AccordionItem value="step-1">
                <AccordionTrigger className="text-sm">
                  Step 1: Create a Meta Developer App
                </AccordionTrigger>
                <AccordionContent className="text-sm text-muted-foreground space-y-2">
                  <p>
                    Go to{" "}
                    <a
                      href="https://developers.facebook.com/apps/"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-blue-600 underline inline-flex items-center gap-1"
                    >
                      Meta Developer Console <ExternalLink className="size-3" />
                    </a>{" "}
                    and add the <strong>WhatsApp</strong> product.
                  </p>
                </AccordionContent>
              </AccordionItem>
              <AccordionItem value="step-2">
                <AccordionTrigger className="text-sm">
                  Step 2: Phone Number ID & Business Account ID
                </AccordionTrigger>
                <AccordionContent className="text-sm text-muted-foreground space-y-2">
                  <p>
                    In <strong>WhatsApp &rarr; API Setup</strong>, copy the Phone Number ID and
                    the WhatsApp Business Account ID.
                  </p>
                </AccordionContent>
              </AccordionItem>
              <AccordionItem value="step-3">
                <AccordionTrigger className="text-sm">
                  Step 3: Permanent token + webhook
                </AccordionTrigger>
                <AccordionContent className="text-sm text-muted-foreground space-y-2">
                  <p>
                    Generate a permanent token (System Users), then set the Callback URL and
                    Verify Token above in <strong>WhatsApp &rarr; Configuration</strong> and
                    subscribe to <strong>messages</strong>.
                  </p>
                </AccordionContent>
              </AccordionItem>
            </Accordion>
          )}

          <div className="mt-4 flex items-start gap-3 rounded-lg border border-warning/20 bg-warning/10 p-3">
            <AlertCircle className="mt-0.5 size-4 shrink-0 text-warning" />
            <div className="text-sm text-warning space-y-1">
              <p>
                <strong>Important:</strong> Free-text (session) messages only reach customers
                who messaged you in the last 24 hours. Outside that window you must send a
                pre-approved <strong>template</strong>.
              </p>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
