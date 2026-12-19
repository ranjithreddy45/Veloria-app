import type { Prisma } from "@prisma/client";

/**
 * Booking a visit from a lead saves the visit AND a show-around task, so it is
 * on the host's calendar. The task carries the visit's link, and is not updated
 * when the visit is moved or cancelled. Anything that counts or lists visits
 * reads the visit, and only the show-arounds that stand on their own.
 */
export const OWN_SHOW_AROUND = {
  taskType: "SHOW_AROUND",
  OR: [{ description: null }, { NOT: { description: { contains: "Manage: /visit/" } } }],
} satisfies Prisma.TaskWhereInput;
