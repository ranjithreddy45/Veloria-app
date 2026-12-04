import type { LeadStatus } from "@prisma/client";

/**
 * Lead statuses the first-response SLA clock watches: open leads nobody has
 * reached yet. Both "not connected" statuses belong here: marking a lead Not
 * Connected used to take it out of every SLA sweep, which (once "No answer"
 * stopped counting as a first response) would have been a way to silence the
 * clock without reaching the customer.
 */
export const SLA_WATCHED_STATUSES: LeadStatus[] = ["NEW", "NOT_CONNECTED", "CONTACT_NOT_CONNECTED", "CONTACTED"];
