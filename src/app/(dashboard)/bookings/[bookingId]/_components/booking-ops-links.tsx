"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { toast } from "sonner";
import {
  FileTextIcon,
  UtensilsCrossedIcon,
  Loader2Icon,
  FileSignatureIcon,
  ShoppingCartIcon,
  TruckIcon,
} from "lucide-react";

import { LOOK_BUTTON } from "@/lib/ui/workspace-look";
import { createBeo } from "@/actions/beo.actions";
import { createKitchenPlan } from "@/actions/kitchen.actions";

// ============================================================
// Booking → Event Operations quick links
// One-click create (or open) the day-of-event documents tied to a booking:
// the Function Sheet (BEO) and the Kitchen Plan. Covers default to the
// booking's guest count. Shows "View" when a record already exists so we
// don't create duplicates.
// ============================================================

interface Props {
  bookingId: string;
  covers: number;
  beoId: string | null;
  kitchenPlanId: string | null;
  contractId: string | null;
}

export function BookingOpsLinks({ bookingId, covers, beoId, kitchenPlanId, contractId }: Props) {
  const router = useRouter();
  const [busy, setBusy] = useState<null | "beo" | "kitchen">(null);

  async function makeBeo() {
    setBusy("beo");
    try {
      const res = await createBeo({ bookingId, covers });
      if (res.success) {
        toast.success("Function sheet created");
        router.push(`/beo/${res.data.id}`);
      } else {
        toast.error(res.error);
      }
    } catch {
      toast.error("Failed to create function sheet");
    } finally {
      setBusy(null);
    }
  }

  async function makeKitchen() {
    setBusy("kitchen");
    try {
      const res = await createKitchenPlan({ bookingId, covers });
      if (res.success) {
        toast.success("Kitchen plan created");
        router.push(`/kitchen/${res.data.id}`);
      } else {
        toast.error(res.error);
      }
    } catch {
      toast.error("Failed to create kitchen plan");
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      {beoId ? (
        <Link href={`/beo/${beoId}`} className={LOOK_BUTTON}>
          <FileTextIcon className="size-4 text-blue-600 dark:text-blue-400" />
          Function sheet
        </Link>
      ) : (
        <button type="button" className={LOOK_BUTTON} onClick={makeBeo} disabled={busy !== null}>
          {busy === "beo" ? (
            <Loader2Icon className="size-4 animate-spin" />
          ) : (
            <FileTextIcon className="size-4 text-blue-600 dark:text-blue-400" />
          )}
          Create function sheet
        </button>
      )}

      {kitchenPlanId ? (
        <Link href={`/kitchen/${kitchenPlanId}`} className={LOOK_BUTTON}>
          <UtensilsCrossedIcon className="size-4 text-emerald-600 dark:text-emerald-400" />
          Kitchen plan
        </Link>
      ) : (
        <button type="button" className={LOOK_BUTTON} onClick={makeKitchen} disabled={busy !== null}>
          {busy === "kitchen" ? (
            <Loader2Icon className="size-4 animate-spin" />
          ) : (
            <UtensilsCrossedIcon className="size-4 text-emerald-600 dark:text-emerald-400" />
          )}
          Create kitchen plan
        </button>
      )}

      {contractId ? (
        <Link href={`/contracts/${contractId}`} className={LOOK_BUTTON}>
          <FileSignatureIcon className="size-4 text-violet-600 dark:text-violet-400" />
          Contract
        </Link>
      ) : (
        <Link href={`/contracts/new?bookingId=${bookingId}`} className={LOOK_BUTTON}>
          <FileSignatureIcon className="size-4 text-violet-600 dark:text-violet-400" />
          Create contract
        </Link>
      )}

      <Link href={`/procurement?bookingId=${bookingId}`} className={LOOK_BUTTON}>
        <ShoppingCartIcon className="size-4 text-orange-600 dark:text-orange-400" />
        Raise procurement
      </Link>

      <Link href={`/logistics?bookingId=${bookingId}`} className={LOOK_BUTTON}>
        <TruckIcon className="size-4 text-cyan-600 dark:text-cyan-400" />
        Create dispatch
      </Link>
    </>
  );
}
