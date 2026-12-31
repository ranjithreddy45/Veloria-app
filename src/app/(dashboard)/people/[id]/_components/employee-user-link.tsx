"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Link2, Link2Off, Loader2, ShieldCheck, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  diagnoseLoginEmail, getLinkableUsers, linkEmployeeUser, unlinkEmployeeUser, type LinkableUser,
} from "@/actions/hr-employee.actions";
import { cn } from "@/lib/utils";
import { LOOK_CARD } from "@/lib/ui/workspace-look";

// ============================================================
// Login ↔ employee link panel.
// Employee.userId is what every self-service surface resolves on — attendance,
// leave, payslips, help desk. Until it's set the employee is told "your account
// isn't linked to an employee record yet". Only hr:admin may change it.
// ============================================================

interface Props {
  employeeId: string;
  employeeName: string;
  linkedUser: { id: string; email: string; role: string; isActive: boolean } | null;
  canAdmin: boolean;
}

export function EmployeeUserLink({ employeeId, employeeName, linkedUser, canAdmin }: Props) {
  const router = useRouter();
  const [users, setUsers] = React.useState<LinkableUser[] | null>(null);
  const [picked, setPicked] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  // "Why isn't the login I expect in the list?" — email diagnosis.
  const [checkEmail, setCheckEmail] = React.useState("");
  const [checking, setChecking] = React.useState(false);
  const [diagnosis, setDiagnosis] = React.useState<{
    status: "NOT_FOUND" | "DEACTIVATED" | "LINKED" | "AVAILABLE";
    message: string;
    userId?: string;
  } | null>(null);

  async function doCheck() {
    if (!checkEmail.trim()) { toast.error("Type the login email to check."); return; }
    setChecking(true);
    setDiagnosis(null);
    try {
      const res = await diagnoseLoginEmail(checkEmail);
      if (!res.success) { toast.error(res.error); return; }
      setDiagnosis(res.data);
    } finally { setChecking(false); }
  }

  async function linkDiagnosed(userId: string) {
    setBusy(true);
    try {
      const res = await linkEmployeeUser(employeeId, userId);
      if (!res.success) { toast.error(res.error); return; }
      toast.success(`Login linked — ${employeeName} can now use self-service.`);
      router.refresh();
    } finally { setBusy(false); }
  }

  React.useEffect(() => {
    if (canAdmin && !linkedUser && users === null) {
      getLinkableUsers(employeeId).then(setUsers).catch(() => setUsers([]));
    }
  }, [canAdmin, linkedUser, users, employeeId]);

  async function doLink() {
    if (!picked) { toast.error("Pick a login to link."); return; }
    setBusy(true);
    try {
      const res = await linkEmployeeUser(employeeId, picked);
      if (!res.success) { toast.error(res.error); return; }
      toast.success(`Login linked — ${employeeName} can now use self-service.`);
      router.refresh();
    } finally { setBusy(false); }
  }

  async function doUnlink() {
    setBusy(true);
    try {
      const res = await unlinkEmployeeUser(employeeId);
      if (!res.success) { toast.error(res.error); return; }
      toast.success("Login unlinked. Self-service access removed.");
      setUsers(null);
      router.refresh();
    } finally { setBusy(false); }
  }

  return (
    <div className={`${LOOK_CARD} flex flex-col text-card-foreground gap-0 p-4`}>
      <div className="mb-3 flex items-center gap-2">
        <span className="flex size-8 items-center justify-center rounded-lg bg-violet-500/12 text-violet-600 dark:bg-violet-400/15 dark:text-violet-300">
          <ShieldCheck className="size-4" />
        </span>
        <div>
          <p className="text-body font-semibold">Login account</p>
          <p className="text-meta text-muted-foreground">
            Required for attendance, leave, payslips and the help desk.
          </p>
        </div>
      </div>

      {linkedUser ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border/60 bg-muted/20 px-3 py-2">
          <div className="min-w-0">
            <p className="truncate text-body font-medium">{linkedUser.email}</p>
            <p className="text-meta text-muted-foreground">
              {linkedUser.role}
              {!linkedUser.isActive && " · deactivated"}
            </p>
          </div>
          {canAdmin && (
            <Button variant="outline" size="sm" onClick={doUnlink} disabled={busy} className="gap-1.5">
              {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Link2Off className="size-3.5" />} Unlink
            </Button>
          )}
        </div>
      ) : (
        <div className="space-y-2.5">
          <div className="flex items-start gap-2 rounded-lg border border-warning/25 bg-warning/10 px-3 py-2 text-detail text-warning">
            <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
            <span>No login linked — this employee can&rsquo;t check in, apply for leave, or see payslips.</span>
          </div>

          {canAdmin ? (
            <div className="flex flex-wrap items-center gap-2">
              <Select value={picked} onValueChange={setPicked}>
                <SelectTrigger className="w-full sm:w-72">
                  <SelectValue placeholder={users === null ? "Loading logins…" : "Select a login account"} />
                </SelectTrigger>
                <SelectContent>
                  {(users ?? []).map((u) => (
                    <SelectItem key={u.id} value={u.id}>
                      {u.email}
                      {u.name ? ` — ${u.name}` : ""}
                    </SelectItem>
                  ))}
                  {users !== null && users.length === 0 && (
                    <div className="px-2 py-1.5 text-detail text-muted-foreground">
                      No unlinked active logins available.
                    </div>
                  )}
                </SelectContent>
              </Select>
              <Button size="sm" onClick={doLink} disabled={busy || !picked} className="gap-1.5">
                {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Link2 className="size-3.5" />} Link login
              </Button>

              {/* Missing from the list? The dropdown can only show what
                * qualifies; this says WHY a specific email doesn't. */}
              <div className="w-full space-y-1.5 pt-1">
                <p className="text-meta text-muted-foreground">
                  Can&rsquo;t find the login you expect? Check the email:
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    type="email"
                    value={checkEmail}
                    onChange={(e) => { setCheckEmail(e.target.value); setDiagnosis(null); }}
                    placeholder="name@company.com"
                    className="h-8 w-full text-body sm:w-72"
                  />
                  <Button variant="outline" size="sm" onClick={doCheck} disabled={checking}>
                    {checking ? <Loader2 className="size-3.5 animate-spin" /> : "Check"}
                  </Button>
                </div>
                {diagnosis && (
                  <div
                    className={cn(
                      "flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-detail",
                      diagnosis.status === "AVAILABLE"
                        ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                        : "border-warning/25 bg-warning/10 text-warning"
                    )}
                  >
                    <span className="min-w-0">{diagnosis.message}</span>
                    {diagnosis.status === "AVAILABLE" && diagnosis.userId && (
                      <Button
                        size="sm"
                        onClick={() => linkDiagnosed(diagnosis.userId!)}
                        disabled={busy}
                        className="gap-1.5"
                      >
                        {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Link2 className="size-3.5" />}
                        Link this login
                      </Button>
                    )}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <p className="text-detail text-muted-foreground">Ask an HR admin to link this employee&rsquo;s login.</p>
          )}
        </div>
      )}
    </div>
  );
}
