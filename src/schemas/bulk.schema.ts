import { z } from "zod";

export const bulkUpdateContactsSchema = z.object({
  ids: z.array(z.string()).min(1, "Select at least one contact"),
  data: z.object({
    type: z.enum(["INDIVIDUAL", "CORPORATE"]).optional(),
    tags: z.array(z.string()).optional(),
    isActive: z.boolean().optional(),
  }),
});

export const bulkDeleteSchema = z.object({
  ids: z.array(z.string()).min(1, "Select at least one record"),
});

export const bulkUpdateLeadsSchema = z.object({
  ids: z.array(z.string()).min(1, "Select at least one lead"),
  data: z.object({
    // Not LOST: that needs a reason, which bulkChangeLeadStatus asks for.
    status: z
      .enum(["NEW", "CONTACTED", "QUALIFIED", "PROPOSAL_SENT", "NEGOTIATION", "WON"])
      .optional(),
    assignedToId: z.string().optional(),
    source: z
      .enum(["WEBSITE", "REFERRAL", "SOCIAL_MEDIA", "WALK_IN", "PHONE_INQUIRY", "EMAIL", "EVENT", "PARTNER", "ADVERTISEMENT", "FACEBOOK_ADS", "GOOGLE_ADS", "INDIAMART", "JUSTDIAL", "OTHER"])
      .optional(),
  }),
});

export const bulkAssignLeadsSchema = z.object({
  ids: z.array(z.string()).min(1, "Select at least one lead"),
  assignedToId: z.string().min(1, "Select an assignee"),
});

export const bulkEnrollCadenceSchema = z.object({
  ids: z.array(z.string()).min(1, "Select at least one lead"),
  cadenceId: z.string().min(1, "Select a cadence"),
});

export const bulkChangeLeadStatusSchema = z.object({
  ids: z.array(z.string()).min(1, "Select at least one lead"),
  status: z.enum(["NEW", "CONTACTED", "QUALIFIED", "PROPOSAL_SENT", "NEGOTIATION", "WON", "LOST"]),
  /** Required with LOST: a value from LOST_REASONS (crm/lost-reasons). */
  lostReason: z.string().optional(),
  lostNote: z.string().optional(),
});

export type BulkUpdateContactsInput = z.infer<typeof bulkUpdateContactsSchema>;
export type BulkDeleteInput = z.infer<typeof bulkDeleteSchema>;
export type BulkUpdateLeadsInput = z.infer<typeof bulkUpdateLeadsSchema>;
export type BulkAssignLeadsInput = z.infer<typeof bulkAssignLeadsSchema>;
export type BulkEnrollCadenceInput = z.infer<typeof bulkEnrollCadenceSchema>;
export type BulkChangeLeadStatusInput = z.infer<typeof bulkChangeLeadStatusSchema>;
