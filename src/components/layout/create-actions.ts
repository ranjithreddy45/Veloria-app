import { CalendarCheck, FileText, UserPlus, Users, type LucideIcon } from "lucide-react";

/**
 * What "Create" offers, in one place: the top bar's Create button (a tablet up)
 * and the phone bottom bar's centre button show the same list.
 */
export const CREATE_ACTIONS: { href: string; label: string; icon: LucideIcon }[] = [
  { href: "/leads/new", label: "Enquiry / Lead", icon: UserPlus },
  { href: "/quotations/new", label: "Quotation", icon: FileText },
  { href: "/bookings/new", label: "Booking", icon: CalendarCheck },
  { href: "/contacts/new", label: "Contact", icon: Users },
  { href: "/invoices/new", label: "Invoice", icon: FileText },
];
