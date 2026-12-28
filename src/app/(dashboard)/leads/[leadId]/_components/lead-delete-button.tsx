"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { TrashIcon } from "lucide-react";
import { toast } from "sonner";

import { deleteLead } from "@/actions/lead.actions";
import { DeleteLeadsDialog } from "@/components/crm/delete-leads-dialog";
import { Button } from "@/components/ui/button";

// ============================================================
// LeadDeleteButton
// ============================================================

interface LeadDeleteButtonProps {
  leadId: string;
  leadTitle: string;
  /**
   * Controlled mode (the lead page's "More" menu opens it): with `open` set,
   * no trigger button is drawn. Omitted, it renders its own Delete button.
   */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

export function LeadDeleteButton({ leadId, leadTitle, open, onOpenChange }: LeadDeleteButtonProps) {
  const router = useRouter();
  const [own, setOwn] = React.useState(false);
  const controlled = open !== undefined;

  return (
    <>
      {!controlled && (
        <Button variant="outline" className="text-destructive" onClick={() => setOwn(true)}>
          <TrashIcon className="mr-2 size-4" />
          Delete
        </Button>
      )}
      <DeleteLeadsDialog
        open={controlled ? open : own}
        onOpenChange={controlled ? (onOpenChange ?? (() => {})) : setOwn}
        what={leadTitle}
        onDelete={async (why) => {
          const result = await deleteLead(leadId, why);
          if (!result.success) {
            toast.error(result.error);
            return false;
          }
          toast.success("Lead moved to Trash");
          router.push("/leads");
          router.refresh();
          return true;
        }}
      />
    </>
  );
}
