"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  PlusIcon,
  PencilIcon,
  MailIcon,
  PhoneIcon,
  ShieldIcon,
  Loader2Icon,
  UsersIcon,
  KeyRoundIcon,
  CopyIcon,
  CheckIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/layout/page-header";
import {
  ListBody,
  ListCard,
  ListFooter,
  ListSearch,
  ListTab,
  ListTabs,
  ListToolbar,
  LOOK_TOOL,
} from "@/components/ui/list-card";
import { LOOK_BUTTON_MAIN } from "@/lib/ui/workspace-look";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { createUser, updateUser, toggleUserActive, resetUserPassword } from "@/actions/user.actions";
import { useRememberedState } from "@/hooks/use-remembered-state";

// ============================================================
// Types
// ============================================================

interface UserData {
  id: string;
  name: string | null;
  email: string;
  phone: string | null;
  role: string;
  isActive: boolean;
  image: string | null;
  createdAt: Date | string;
}

interface UsersListProps {
  users: UserData[];
  /** The "?" beside the page title. */
  help?: React.ReactNode;
  /** A card shown between the heading and the list (leads left with deactivated users). */
  banner?: React.ReactNode;
}

// ============================================================
// Constants
// ============================================================

const ROLES = [
  { value: "SUPER_ADMIN", label: "Super Admin" },
  { value: "ADMIN", label: "Admin" },
  { value: "SALES_EXEC", label: "Sales Executive" },
  { value: "SALES_HEAD", label: "Sales Head" },
  { value: "EVENT_COORDINATOR", label: "Event Coordinator" },
  { value: "FINANCE", label: "Finance" },
  { value: "STAFF", label: "Staff" },
  { value: "BD_EXECUTIVE", label: "BD Executive" },
  { value: "BD_HEAD", label: "BD Head" },
  { value: "PROJECTS_EXEC", label: "Projects Executive" },
  { value: "PROJECTS_HEAD", label: "Projects Head" },
  { value: "OPERATIONS", label: "Operations" },
  { value: "LEGAL", label: "Legal" },
  { value: "HR_MANAGER", label: "HR Manager" },
  { value: "HR_EXECUTIVE", label: "HR Executive" },
  { value: "MARKETING", label: "Marketing" },
  { value: "AUDITOR", label: "Auditor" },
  { value: "CUSTOMER_RELATIONSHIP_MANAGER", label: "Customer Relationship Manager" },
] as const;

const ROLE_LABELS: Record<string, string> = {
  SUPER_ADMIN: "Super Admin",
  ADMIN: "Admin",
  SALES_EXEC: "Sales Exec",
  SALES_HEAD: "Sales Head",
  EVENT_COORDINATOR: "Coordinator",
  FINANCE: "Finance",
  STAFF: "Staff",
  BD_EXECUTIVE: "BD Exec",
  BD_HEAD: "BD Head",
  PROJECTS_EXEC: "Projects Exec",
  PROJECTS_HEAD: "Projects Head",
  OPERATIONS: "Operations",
  LEGAL: "Legal",
  HR_MANAGER: "HR Manager",
  HR_EXECUTIVE: "HR Exec",
  MARKETING: "Marketing",
  AUDITOR: "Auditor",
  CUSTOMER_RELATIONSHIP_MANAGER: "Relationship Mgr",
  VENUE_OWNER: "Venue owner",
};

const ROLE_COLORS: Record<string, string> = {
  SUPER_ADMIN: "bg-red-100 text-red-700 border-red-200 dark:bg-red-950/50 dark:text-red-300 dark:border-red-800",
  ADMIN: "bg-purple-100 text-purple-700 border-purple-200 dark:bg-purple-950/50 dark:text-purple-300 dark:border-purple-800",
  SALES_EXEC: "bg-blue-100 text-blue-700 border-blue-200 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-800",
  SALES_HEAD: "bg-sky-100 text-sky-700 border-sky-200 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800",
  EVENT_COORDINATOR: "bg-amber-100 text-amber-700 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800",
  FINANCE: "bg-green-100 text-green-700 border-green-200 dark:bg-green-950/50 dark:text-green-300 dark:border-green-800",
  STAFF: "bg-muted text-muted-foreground border-border",
  BD_EXECUTIVE: "bg-cyan-100 text-cyan-700 border-cyan-200 dark:bg-cyan-950/50 dark:text-cyan-300 dark:border-cyan-800",
  BD_HEAD: "bg-teal-100 text-teal-700 border-teal-200 dark:bg-teal-950/50 dark:text-teal-300 dark:border-teal-800",
  PROJECTS_EXEC: "bg-orange-100 text-orange-700 border-orange-200 dark:bg-orange-950/50 dark:text-orange-300 dark:border-orange-800",
  PROJECTS_HEAD: "bg-rose-100 text-rose-700 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800",
  OPERATIONS: "bg-indigo-100 text-indigo-700 border-indigo-200 dark:bg-indigo-950/50 dark:text-indigo-300 dark:border-indigo-800",
  LEGAL: "bg-muted text-muted-foreground border-border",
  HR_MANAGER: "bg-fuchsia-100 text-fuchsia-700 border-fuchsia-200 dark:bg-fuchsia-950/50 dark:text-fuchsia-300 dark:border-fuchsia-800",
  HR_EXECUTIVE: "bg-pink-100 text-pink-700 border-pink-200 dark:bg-pink-950/50 dark:text-pink-300 dark:border-pink-800",
  MARKETING: "bg-orange-100 text-orange-700 border-orange-200 dark:bg-orange-950/50 dark:text-orange-300 dark:border-orange-800",
  AUDITOR: "bg-stone-100 text-stone-700 border-stone-200 dark:bg-stone-950/50 dark:text-stone-300 dark:border-stone-800",
  CUSTOMER_RELATIONSHIP_MANAGER: "bg-teal-100 text-teal-700 border-teal-200 dark:bg-teal-950/50 dark:text-teal-300 dark:border-teal-800",
};

// ============================================================
// UsersList Component
// ============================================================

export function UsersList({ users, help, banner }: UsersListProps) {
  const router = useRouter();
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editingUser, setEditingUser] = React.useState<UserData | null>(null);
  const [isPending, setIsPending] = React.useState(false);
  const [search, setSearch] = useRememberedState("users-list:search", "");
  const [show, setShow] = React.useState<"all" | "active" | "inactive">("all");

  // Reset-password dialog state
  const [resetUser, setResetUser] = React.useState<UserData | null>(null);
  const [resetPassword, setResetPassword] = React.useState("");
  const [resetPending, setResetPending] = React.useState(false);
  const [resetTemp, setResetTemp] = React.useState<string | null>(null); // generated pwd shown once
  const [copied, setCopied] = React.useState(false);

  function openResetDialog(user: UserData) {
    setResetUser(user);
    setResetPassword("");
    setResetTemp(null);
    setCopied(false);
  }

  async function handleReset() {
    if (!resetUser) return;
    if (resetPassword && resetPassword.length < 8) {
      toast.error("Password must be at least 8 characters (or leave blank to auto-generate).");
      return;
    }
    setResetPending(true);
    try {
      const res = await resetUserPassword(resetUser.id, resetPassword ? { newPassword: resetPassword } : undefined);
      if (!res.success) { toast.error(res.error); return; }
      if (res.tempPassword) {
        setResetTemp(res.tempPassword); // keep dialog open to reveal + copy once
      } else {
        toast.success(`Password reset for ${resetUser.name || resetUser.email}.`);
        setResetUser(null);
      }
    } finally {
      setResetPending(false);
    }
  }

  // Form state
  const [name, setName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [role, setRole] = React.useState("STAFF");
  const [phone, setPhone] = React.useState("");

  const isEditing = !!editingUser;

  // Filter users by search
  const filteredUsers = React.useMemo(() => {
    if (!search.trim()) return users;
    const q = search.toLowerCase();
    return users.filter(
      (u) =>
        u.name?.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        ROLE_LABELS[u.role]?.toLowerCase().includes(q)
    );
  }, [users, search]);

  function openCreateDialog() {
    setEditingUser(null);
    setName("");
    setEmail("");
    setPassword("");
    setRole("STAFF");
    setPhone("");
    setDialogOpen(true);
  }

  function openEditDialog(user: UserData) {
    setEditingUser(user);
    setName(user.name || "");
    setEmail(user.email);
    setPassword("");
    setRole(user.role);
    setPhone(user.phone || "");
    setDialogOpen(true);
  }

  async function handleSubmit() {
    if (!name.trim()) {
      toast.error("Name is required");
      return;
    }

    if (!isEditing) {
      if (!email.trim()) {
        toast.error("Email is required");
        return;
      }
      if (!password || password.length < 8) {
        toast.error("Password must be at least 8 characters");
        return;
      }
    }

    setIsPending(true);
    try {
      if (isEditing) {
        const result = await updateUser(editingUser!.id, {
          name: name.trim(),
          role,
          phone: phone.trim() || undefined,
        });
        if (result.success) {
          toast.success("User updated successfully");
          setDialogOpen(false);
          router.refresh();
        } else {
          toast.error(result.error);
        }
      } else {
        const result = await createUser({
          name: name.trim(),
          email: email.trim().toLowerCase(),
          password,
          role,
          phone: phone.trim() || undefined,
        });
        if (result.success) {
          toast.success("User created successfully");
          setDialogOpen(false);
          router.refresh();
        } else {
          toast.error(result.error);
        }
      }
    } catch {
      toast.error("Something went wrong");
    } finally {
      setIsPending(false);
    }
  }

  async function handleToggleActive(user: UserData) {
    try {
      const result = await toggleUserActive(user.id);
      if (result.success) {
        const left = "openLeads" in result ? result.openLeads ?? 0 : 0;
        if (user.isActive && left > 0) {
          toast.success("User deactivated", {
            description: `${left === 1 ? "1 open lead is" : `${left} open leads are`} still with them. Move them from the card at the top of this page.`,
            duration: 10000,
          });
        } else {
          toast.success(user.isActive ? "User deactivated" : "User activated");
        }
        router.refresh();
      } else {
        toast.error(result.error);
      }
    } catch {
      toast.error("Failed to update user status");
    }
  }

  function getInitials(name: string | null): string {
    if (!name) return "??";
    return name
      .split(" ")
      .map((n) => n[0])
      .join("")
      .toUpperCase()
      .slice(0, 2);
  }

  const activeCount = users.filter((u) => u.isActive).length;
  const inactiveCount = users.length - activeCount;
  const shownUsers =
    show === "all" ? filteredUsers : filteredUsers.filter((u) => (show === "active" ? u.isActive : !u.isActive));

  return (
    <>
      <PageHeader
        title="User management"
        help={help}
        description="Manage team members, assign roles, and control access."
      >
        <button type="button" onClick={openCreateDialog} className={LOOK_BUTTON_MAIN}>
          <PlusIcon className="size-4" aria-hidden />
          Add user
        </button>
      </PageHeader>

      {banner}

      <ListCard>
        <ListTabs label="Users by status">
          <ListTab active={show === "all"} onClick={() => setShow("all")} count={users.length}>
            All
          </ListTab>
          <ListTab active={show === "active"} onClick={() => setShow("active")} count={activeCount}>
            Active
          </ListTab>
          <ListTab active={show === "inactive"} onClick={() => setShow("inactive")} count={inactiveCount}>
            Inactive
          </ListTab>
        </ListTabs>
        <ListToolbar>
          <ListSearch
            placeholder="Search name, email or role"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </ListToolbar>
        <ListBody>
          {shownUsers.length === 0 ? (
            <EmptyState
              icon={<UsersIcon />}
              title={search ? "No users match your search" : users.length === 0 ? "No team members yet" : "Nobody here"}
              description={
                search
                  ? "Try another name, email or role."
                  : users.length === 0
                    ? "Add your first user to get started."
                    : "No users have this status."
              }
              action={
                !search && users.length === 0 ? (
                  <button type="button" onClick={openCreateDialog} className={LOOK_BUTTON_MAIN}>
                    <PlusIcon className="size-4" aria-hidden />
                    Add your first user
                  </button>
                ) : undefined
              }
              className="py-12"
            />
          ) : (
            <ul>
              {shownUsers.map((user) => (
                <li
                  key={user.id}
                  className={`flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border py-3 last:border-0 hover:bg-muted/40 md:px-5 ${
                    user.isActive ? "" : "opacity-60"
                  }`}
                >
                  <div className="flex min-w-0 flex-1 basis-[240px] items-center gap-3">
                    <Avatar className="size-10 shrink-0">
                      <AvatarImage src={user.image || undefined} alt={user.name || ""} />
                      <AvatarFallback className="bg-indigo-100 text-xs font-semibold text-indigo-700">
                        {getInitials(user.name)}
                      </AvatarFallback>
                    </Avatar>
                    <div className="min-w-0">
                      <p className="truncate text-[14px] font-semibold leading-snug text-foreground">
                        {user.name || "Unnamed"}
                      </p>
                      <p className="flex items-center gap-1.5 truncate text-[12.5px] text-muted-foreground">
                        <MailIcon className="size-3 shrink-0" aria-hidden />
                        <span className="truncate">{user.email}</span>
                      </p>
                      {user.phone && (
                        <p className="flex items-center gap-1.5 text-[12.5px] text-muted-foreground">
                          <PhoneIcon className="size-3 shrink-0" aria-hidden />
                          <span>{user.phone}</span>
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2 md:w-[190px]">
                    <Badge
                      variant="outline"
                      className={`text-meta ${ROLE_COLORS[user.role] || "bg-muted text-muted-foreground border-border"}`}
                    >
                      <ShieldIcon className="mr-1 size-2.5" />
                      {ROLE_LABELS[user.role] || user.role}
                    </Badge>
                  </div>

                  <label className="flex min-h-10 shrink-0 cursor-pointer items-center gap-2 md:w-[112px]">
                    <Switch checked={user.isActive} onCheckedChange={() => handleToggleActive(user)} />
                    <span
                      className={`text-[12.5px] font-semibold ${user.isActive ? "text-success" : "text-muted-foreground"}`}
                    >
                      {user.isActive ? "Active" : "Inactive"}
                    </span>
                  </label>

                  <div className="flex shrink-0 items-center gap-2 max-md:w-full">
                    <button type="button" onClick={() => openEditDialog(user)} className={LOOK_TOOL}>
                      <PencilIcon className="size-3.5" aria-hidden />
                      Edit
                    </button>
                    <button type="button" onClick={() => openResetDialog(user)} className={LOOK_TOOL}>
                      <KeyRoundIcon className="size-3.5" aria-hidden />
                      Reset password
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </ListBody>
        <ListFooter>
          <span>
            {shownUsers.length === users.length
              ? `${users.length} ${users.length === 1 ? "user" : "users"}`
              : `${shownUsers.length} of ${users.length} users`}
          </span>
        </ListFooter>
      </ListCard>

      {/* Create/Edit Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {isEditing ? "Edit user" : "Add new user"}
            </DialogTitle>
            <DialogDescription>
              {isEditing
                ? "Update user details and role."
                : "Create a new team member account."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="user-name">Full name *</Label>
              <Input
                id="user-name"
                placeholder="e.g., Priya Sharma"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>

            {!isEditing && (
              <div className="space-y-2">
                <Label htmlFor="user-email">Email *</Label>
                <Input
                  id="user-email"
                  type="email"
                  placeholder="e.g., priya@veloriagrand.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
            )}

            {!isEditing && (
              <div className="space-y-2">
                <Label htmlFor="user-password">Password *</Label>
                <Input
                  id="user-password"
                  type="password"
                  placeholder="Min 8 characters"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
            )}

            <div className="space-y-2">
              <Label htmlFor="user-role">Role *</Label>
              <Select value={role} onValueChange={setRole}>
                <SelectTrigger id="user-role">
                  <SelectValue placeholder="Select role" />
                </SelectTrigger>
                <SelectContent>
                  {ROLES.map((r) => (
                    <SelectItem key={r.value} value={r.value}>
                      {r.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="user-phone">Phone</Label>
              <Input
                id="user-phone"
                type="tel"
                placeholder="e.g., +91 98765 43210"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setDialogOpen(false)}
              disabled={isPending}
            >
              Cancel
            </Button>
            <Button onClick={handleSubmit} disabled={isPending}>
              {isPending && (
                <Loader2Icon className="mr-2 size-4 animate-spin" />
              )}
              {isEditing ? "Update user" : "Create user"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Reset Password Dialog */}
      <Dialog open={!!resetUser} onOpenChange={(o) => { if (!o) setResetUser(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Reset password</DialogTitle>
            <DialogDescription>
              {resetUser ? <>For <strong>{resetUser.name || resetUser.email}</strong> ({resetUser.email}).</> : null}
            </DialogDescription>
          </DialogHeader>

          {resetTemp ? (
            // Generated temp password — shown ONCE.
            <div className="space-y-3 py-2">
              <p className="text-sm text-muted-foreground">
                Temporary password set. Share it securely with the user — it won&apos;t be shown again.
                Ask them to change it after signing in.
              </p>
              <div className="flex items-center gap-2 rounded-md border bg-muted/40 p-3">
                <code className="flex-1 select-all font-mono text-sm">{resetTemp}</code>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={async () => {
                    try { await navigator.clipboard.writeText(resetTemp); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* ignore */ }
                  }}
                >
                  {copied ? <CheckIcon className="size-4 text-emerald-500" /> : <CopyIcon className="size-4" />}
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-3 py-2">
              <div className="space-y-1.5">
                <Label htmlFor="reset-pwd">New password</Label>
                <Input
                  id="reset-pwd"
                  type="text"
                  autoComplete="off"
                  placeholder="Leave blank to auto-generate a strong one"
                  value={resetPassword}
                  onChange={(e) => setResetPassword(e.target.value)}
                />
                <p className="text-xs text-muted-foreground">
                  Min 8 characters. Leave blank and we&apos;ll generate a secure temporary password to hand over.
                </p>
              </div>
            </div>
          )}

          <DialogFooter>
            {resetTemp ? (
              <Button onClick={() => setResetUser(null)}>Done</Button>
            ) : (
              <>
                <Button variant="outline" onClick={() => setResetUser(null)} disabled={resetPending}>Cancel</Button>
                <Button onClick={handleReset} disabled={resetPending}>
                  {resetPending && <Loader2Icon className="mr-2 size-4 animate-spin" />}
                  {resetPassword ? "Set password" : "Generate & reset"}
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
