"use client";

import { useRouter } from "next/navigation";
import { TrashIcon } from "lucide-react";
import { toast } from "sonner";

import { deleteLead } from "@/actions/lead.actions";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";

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
  const controlled = open !== undefined;
  const router = useRouter();

  const handleDelete = async () => {
    const result = await deleteLead(leadId);
    if (result.success) {
      toast.success("Lead deleted successfully");
      router.push("/leads");
      router.refresh();
    } else {
      toast.error(result.error);
    }
  };

  return (
    <AlertDialog {...(controlled ? { open, onOpenChange } : {})}>
      {!controlled && (
        <AlertDialogTrigger asChild>
          <Button variant="outline" className="text-destructive">
            <TrashIcon className="mr-2 size-4" />
            Delete
          </Button>
        </AlertDialogTrigger>
      )}
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete Lead</AlertDialogTitle>
          <AlertDialogDescription>
            Are you sure you want to delete the lead{" "}
            <span className="font-medium">{leadTitle}</span>? This action cannot
            be undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={handleDelete}
            className="bg-destructive text-white hover:bg-destructive/90"
          >
            Delete
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
