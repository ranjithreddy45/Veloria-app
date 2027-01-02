"use client";

// ============================================================
// Two-factor authentication card — enrol, show recovery codes once,
// regenerate recovery codes, disable. All mutations go through
// src/actions/two-factor.actions.ts and require a current code.
// ============================================================

import { useState, useTransition } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  Check,
  ChevronRight,
  Copy,
  Download,
  KeyRound,
  Loader2,
  RefreshCw,
  ShieldCheck,
  ShieldOff,
  Smartphone,
} from "lucide-react";
import type { LookTone } from "@/lib/ui/workspace-look";
import {
  confirmTwoFactorSetup,
  disableTwoFactor,
  regenerateRecoveryCodes,
  startTwoFactorSetup,
} from "@/actions/two-factor.actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { IconTile, SectionCard } from "@/components/ui/list-card";
import { cn } from "@/lib/utils";
import { LOOK_ROW_NAME, LOOK_ROW_SUB } from "@/lib/ui/workspace-look";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { INDIA_TZ } from "@/lib/india-time";

export interface TwoFactorInitialStatus {
  enabled: boolean;
  enabledAt: string | null;
  lastUsedAt: string | null;
  recoveryCodesLeft: number;
  required: boolean;
}

interface SetupData {
  qrDataUrl: string;
  manualKey: string;
  issuer: string;
  account: string;
}

type CodeDialog = "disable" | "regenerate" | null;

function formatDate(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: INDIA_TZ,
  });
}

const STEP_HEADING =
  "font-serif text-[24px] font-[580] leading-[1.12] tracking-[-0.035em] text-[#301e28] dark:text-foreground sm:text-[26px]";
const STEP_TEXT = "text-[14px] leading-relaxed text-foreground/85";

/** The design's three-step line: Prepare, Verify, Enabled. It shows progress; it is not a control. */
function SetupSteps({ step }: { step: 1 | 2 | 3 }) {
  const names = ["Prepare", "Verify", "Enabled"];
  return (
    <ol
      aria-label="Two-factor setup steps"
      className="flex max-w-full items-center gap-[13px] overflow-x-auto rounded-[13px] border border-border bg-card p-3 [scrollbar-width:none] sm:px-[17px] sm:py-[14px] [&::-webkit-scrollbar]:hidden"
    >
      {names.map((name, i) => {
        const n = i + 1;
        // With two-factor on, every step is behind the person, the last one too.
        const past = n < step || step === 3;
        const current = n === step && !past;
        return (
          <li
            key={name}
            aria-current={current ? "step" : undefined}
            className={cn(
              "flex flex-1 items-center gap-[9px] whitespace-nowrap text-[12px] sm:text-[13px]",
              current ? "font-[690] text-primary" : past ? "font-[600] text-foreground" : "text-[#756e72] dark:text-muted-foreground",
            )}
          >
            <span
              aria-hidden
              className={cn(
                "grid size-[25px] shrink-0 place-items-center rounded-full text-[12px] font-[650]",
                current
                  ? "bg-primary text-primary-foreground"
                  : past
                    ? "bg-[#e6f4ec] text-[#186a50] dark:bg-emerald-950/60 dark:text-emerald-300"
                    : "bg-[#f4f2f1] dark:bg-muted",
              )}
            >
              {past ? <Check className="size-3.5" strokeWidth={2.4} /> : n}
            </span>
            {name}
            {past ? <span className="sr-only"> (done)</span> : null}
            {n < 3 ? <ChevronRight aria-hidden className="ml-auto size-[15px] shrink-0 text-[#bbaab0]" /> : null}
          </li>
        );
      })}
    </ol>
  );
}

function ChecklistItem({
  n, done, tone, title, sub,
}: {
  n: number; done: boolean; tone?: LookTone; title: string; sub: string;
}) {
  return (
    <li className="flex items-start gap-[11px]">
      <IconTile tone={done ? "teal" : tone ?? "grey"}>{done ? <Check strokeWidth={2.4} /> : n}</IconTile>
      <span className="min-w-0">
        <span className={LOOK_ROW_NAME}>
          {title}
          {done ? <span className="sr-only"> (done)</span> : null}
        </span>
        <span className={LOOK_ROW_SUB}>{sub}</span>
      </span>
    </li>
  );
}

export function TwoFactorSettings({
  initialStatus,
  accountEmail,
}: {
  initialStatus: TwoFactorInitialStatus;
  accountEmail: string;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const [status, setStatus] = useState(initialStatus);
  const [setup, setSetup] = useState<SetupData | null>(null);
  const [setupCode, setSetupCode] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [codeDialog, setCodeDialog] = useState<CodeDialog>(null);
  const [dialogCode, setDialogCode] = useState("");
  const [copied, setCopied] = useState(false);

  // ---------------------------------------------------------- enrolment
  function handleStartSetup() {
    startTransition(async () => {
      const result = await startTwoFactorSetup();
      if (!result.success) {
        toast.error(result.error);
        return;
      }
      setSetup(result.data);
      setSetupCode("");
    });
  }

  function handleConfirmSetup(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const code = setupCode.replace(/\s+/g, "");
    if (!/^\d{6}$/.test(code)) {
      toast.error("Enter the 6-digit code shown in your authenticator app.");
      return;
    }
    startTransition(async () => {
      const result = await confirmTwoFactorSetup(code);
      if (!result.success) {
        setSetupCode("");
        toast.error(result.error);
        return;
      }
      setSetup(null);
      setSetupCode("");
      setRecoveryCodes(result.data.recoveryCodes);
      setStatus((s) => ({
        ...s,
        enabled: true,
        enabledAt: new Date().toISOString(),
        recoveryCodesLeft: result.data.recoveryCodes.length,
      }));
      toast.success("Two-factor authentication is on.");
      router.refresh();
    });
  }

  // ------------------------------------------------ disable / regenerate
  function handleCodeDialogSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const code = dialogCode.trim();
    if (!code) {
      toast.error("Enter a current authenticator or recovery code.");
      return;
    }
    const which = codeDialog;
    startTransition(async () => {
      if (which === "disable") {
        const result = await disableTwoFactor(code);
        if (!result.success) {
          setDialogCode("");
          toast.error(result.error);
          return;
        }
        setCodeDialog(null);
        setDialogCode("");
        setRecoveryCodes(null);
        setStatus((s) => ({
          ...s,
          enabled: false,
          enabledAt: null,
          lastUsedAt: null,
          recoveryCodesLeft: 0,
        }));
        toast.success("Two-factor authentication is off.");
        router.refresh();
        return;
      }
      if (which === "regenerate") {
        const result = await regenerateRecoveryCodes(code);
        if (!result.success) {
          setDialogCode("");
          toast.error(result.error);
          return;
        }
        setCodeDialog(null);
        setDialogCode("");
        setRecoveryCodes(result.data.recoveryCodes);
        setStatus((s) => ({ ...s, recoveryCodesLeft: result.data.recoveryCodes.length }));
        toast.success("New recovery codes generated — the old ones no longer work.");
      }
    });
  }

  // ------------------------------------------------------ recovery codes
  async function copyRecoveryCodes() {
    if (!recoveryCodes) return;
    try {
      await navigator.clipboard.writeText(recoveryCodes.join("\n"));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
      toast.success("Recovery codes copied.");
    } catch {
      toast.error("Couldn't copy — select the codes and copy them manually.");
    }
  }

  function downloadRecoveryCodes() {
    if (!recoveryCodes) return;
    const body = [
      "Veloria Grand — two-factor recovery codes",
      `Account: ${accountEmail}`,
      `Generated: ${new Date().toLocaleString("en-IN", { timeZone: INDIA_TZ })}`,
      "",
      "Each code works once. Keep this file somewhere safe and private.",
      "",
      ...recoveryCodes,
      "",
    ].join("\n");
    const blob = new Blob([body], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "veloria-grand-recovery-codes.txt";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  // Where the person is in the three steps of the design: 1 nothing set up,
  // 2 the QR code is on screen, 3 two-factor is on.
  const step: 1 | 2 | 3 = status.enabled ? 3 : setup ? 2 : 1;
  const lowCodes = status.enabled && status.recoveryCodesLeft <= 2;

  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(300px,0.56fr)] lg:gap-5">
      <div className="min-w-0 space-y-4 lg:space-y-5">
        {/* ------------------------------------------------ status card */}
        <SectionCard
          title="Two-factor authentication"
          action={
            <>
              {status.enabled ? <Badge variant="teal" dot>On</Badge> : <Badge variant="grey" dot>Off</Badge>}
              {status.required && !status.enabled ? <Badge variant="gold">Required for your role</Badge> : null}
            </>
          }
        >
          <div className="space-y-[15px] pt-1">
            <SetupSteps step={step} />

            {status.enabled ? (
              <>
                <ShieldCheck aria-hidden className="size-[38px] text-emerald-600 dark:text-emerald-400" strokeWidth={1.8} />
                <h3 className={STEP_HEADING}>Your sign-in is protected</h3>
                <p className={STEP_TEXT}>
                  After your password, you&apos;re asked for a 6-digit code from
                  the authenticator app on your phone. Signing in with Google
                  or a WhatsApp code asks for it too.
                </p>
                <dl className="grid overflow-hidden rounded-[13px] border border-border sm:grid-cols-3 sm:divide-x sm:divide-[color:var(--look-rule,var(--border))] max-sm:divide-y max-sm:divide-[color:var(--look-rule,var(--border))]">
                  <div className="px-[15px] py-3">
                    <dt className="text-[12px] font-[600] text-muted-foreground">Enabled on</dt>
                    <dd className="mt-0.5 text-[13.5px] font-[620] text-foreground">{formatDate(status.enabledAt)}</dd>
                  </div>
                  <div className="px-[15px] py-3">
                    <dt className="text-[12px] font-[600] text-muted-foreground">Last used</dt>
                    <dd className="mt-0.5 text-[13.5px] font-[620] text-foreground">{formatDate(status.lastUsedAt)}</dd>
                  </div>
                  <div className="px-[15px] py-3">
                    <dt className="text-[12px] font-[600] text-muted-foreground">Recovery codes left</dt>
                    <dd className="mt-0.5 text-[13.5px] font-[620] text-foreground">
                      {status.recoveryCodesLeft}
                      {lowCodes ? (
                        <span className="ml-2 text-[12px] font-normal text-amber-700 dark:text-amber-400">
                          Running low: make new ones soon
                        </span>
                      ) : null}
                    </dd>
                  </div>
                </dl>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    disabled={isPending}
                    onClick={() => {
                      setDialogCode("");
                      setCodeDialog("regenerate");
                    }}
                  >
                    <RefreshCw className="size-3.5" />
                    Regenerate recovery codes
                  </Button>
                  <Button
                    variant="outline"
                    disabled={isPending}
                    className="text-destructive hover:text-destructive"
                    onClick={() => {
                      setDialogCode("");
                      setCodeDialog("disable");
                    }}
                  >
                    <ShieldOff className="size-3.5" />
                    Turn off
                  </Button>
                </div>
              </>
            ) : setup ? (
              <form onSubmit={handleConfirmSetup} className="space-y-[15px]">
                <h3 className={STEP_HEADING}>Scan, then type the code</h3>
                <ol className="grid gap-5 md:grid-cols-[auto_1fr] md:items-start">
                  <li className="flex flex-col items-center gap-2">
                    <div className="rounded-[13px] border border-border bg-white p-2">
                      <Image
                        src={setup.qrDataUrl}
                        alt="QR code for your authenticator app"
                        width={224}
                        height={224}
                        unoptimized
                        className="size-[224px]"
                      />
                    </div>
                    <p className="text-[12px] text-muted-foreground">
                      {setup.issuer} · {setup.account}
                    </p>
                  </li>
                  <li className="space-y-4">
                    <div className="space-y-1">
                      <p className="flex items-center gap-2 text-[13.7px] font-[620] text-foreground">
                        <Smartphone className="size-4 text-primary" />
                        1. Scan the QR code
                      </p>
                      <p className="text-[13px] leading-relaxed text-muted-foreground">
                        Open Google Authenticator, Microsoft Authenticator, Authy,
                        1Password or any TOTP app and add an account by scanning.
                      </p>
                    </div>
                    <div className="space-y-1">
                      <p className="text-[13px] font-[600] text-foreground">
                        Can&apos;t scan? Enter this key by hand
                      </p>
                      <code className="block select-all break-all rounded-[9px] border border-border bg-muted/50 px-3 py-2 font-mono text-[13px] tracking-wider">
                        {setup.manualKey}
                      </code>
                      <p className="text-[12px] text-muted-foreground">
                        Time-based · 6 digits · 30 seconds
                      </p>
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor="setup-code" className="text-[13.7px] font-[620]">
                        2. Enter the code the app shows
                      </Label>
                      <Input
                        id="setup-code"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        placeholder="123456"
                        maxLength={7}
                        autoFocus
                        className="h-11 max-w-[220px] text-center text-lede font-semibold tracking-[0.35em]"
                        value={setupCode}
                        onChange={(e) => setSetupCode(e.target.value.replace(/[^\d\s]/g, ""))}
                        disabled={isPending}
                      />
                    </div>
                  </li>
                </ol>
                <div className="flex flex-wrap gap-2">
                  <Button type="submit" disabled={isPending} className="h-[42px] flex-1 sm:flex-none sm:px-6">
                    {isPending ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
                    Verify &amp; turn on
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    className="h-[42px]"
                    disabled={isPending}
                    onClick={() => {
                      setSetup(null);
                      setSetupCode("");
                    }}
                  >
                    Cancel
                  </Button>
                </div>
              </form>
            ) : (
              <>
                <ShieldCheck aria-hidden className="size-[38px] text-foreground" strokeWidth={1.8} />
                <h3 className={STEP_HEADING}>Protect your sign-in</h3>
                <p className={STEP_TEXT}>
                  An authenticator app adds a second step when you sign in, so
                  a stolen password alone can no longer open your account.
                  After your password, you&apos;ll be asked for a 6-digit code
                  from the app on your phone. Signing in with Google or a
                  WhatsApp code asks for it too.
                </p>
                <Button onClick={handleStartSetup} disabled={isPending} className="h-[42px] w-full">
                  {isPending ? <Loader2 className="size-3.5 animate-spin" /> : <ShieldCheck className="size-3.5" />}
                  Start setup
                </Button>
              </>
            )}
          </div>
        </SectionCard>

        {/* ------------------------------------------- recovery codes (once) */}
        {recoveryCodes ? (
          <SectionCard
            className="border-amber-300/70 dark:border-amber-500/30"
            icon={<KeyRound className="text-amber-600 dark:text-amber-400" />}
            title="Save your recovery codes"
            description="This is the only time these codes are shown. Each one signs you in once if you lose access to your authenticator app. Store them somewhere safe: a password manager is ideal."
          >
            <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {recoveryCodes.map((code) => (
                <li
                  key={code}
                  className="select-all rounded-[9px] border border-border bg-muted/50 px-3 py-2 text-center font-mono text-[13px] tracking-wider"
                >
                  {code}
                </li>
              ))}
            </ul>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button variant="outline" onClick={copyRecoveryCodes}>
                {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                {copied ? "Copied" : "Copy"}
              </Button>
              <Button variant="outline" onClick={downloadRecoveryCodes}>
                <Download className="size-3.5" />
                Download .txt
              </Button>
              <Button
                variant="ghost"
                className="ml-auto"
                onClick={() => setRecoveryCodes(null)}
              >
                I&apos;ve saved them
              </Button>
            </div>
          </SectionCard>
        ) : null}
      </div>

      {/* ------------------------------------------------ checklist */}
      <SectionCard title="Sign-in checklist">
        <ol className="space-y-[15px] pt-1">
          <ChecklistItem
            n={1}
            done={step >= 2}
            title="Install an authenticator"
            sub="Google Authenticator, Microsoft Authenticator, Authy or 1Password. Any authenticator app works; no SMS is needed."
          />
          <ChecklistItem
            n={2}
            done={step === 3}
            title="Confirm your code"
            sub="Scan the QR code with the app, then type the 6-digit code it shows."
          />
          <ChecklistItem
            n={3}
            done={false}
            tone={lowCodes ? "gold" : step === 3 ? "teal" : undefined}
            title="Store recovery codes privately"
            sub={
              status.enabled
                ? `${status.recoveryCodesLeft} unused ${status.recoveryCodesLeft === 1 ? "code" : "codes"} left. Each one signs you in once if you lose your phone.${lowCodes ? " Make new ones soon." : ""}`
                : "You get 8 one-time recovery codes in case you lose your phone. They are shown only once."
            }
          />
        </ol>
      </SectionCard>

      {/* ------------------------------------- code prompt (disable/regen) */}
      <Dialog
        open={codeDialog !== null}
        onOpenChange={(open) => {
          if (!open) {
            setCodeDialog(null);
            setDialogCode("");
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <form onSubmit={handleCodeDialogSubmit} className="space-y-4">
            <DialogHeader>
              <DialogTitle>
                {codeDialog === "disable"
                  ? "Turn off two-factor authentication?"
                  : "Regenerate recovery codes"}
              </DialogTitle>
              <DialogDescription>
                {codeDialog === "disable"
                  ? "Your account will be protected by your password alone. Confirm with a current authenticator code or a recovery code."
                  : "All existing recovery codes stop working and 8 new ones are issued. Confirm with a current authenticator code or a recovery code."}
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-1.5">
              <Label htmlFor="dialog-code" className="text-detail font-medium">
                Authentication code
              </Label>
              <Input
                id="dialog-code"
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder="123456"
                maxLength={12}
                autoFocus
                className="h-11 text-center text-lede font-semibold tracking-[0.35em]"
                value={dialogCode}
                onChange={(e) => setDialogCode(e.target.value.toUpperCase())}
                disabled={isPending}
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="ghost"
                disabled={isPending}
                onClick={() => {
                  setCodeDialog(null);
                  setDialogCode("");
                }}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant={codeDialog === "disable" ? "destructive" : "default"}
                disabled={isPending}
              >
                {isPending ? <Loader2 className="size-3.5 animate-spin" /> : null}
                {codeDialog === "disable" ? "Turn off" : "Generate new codes"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
