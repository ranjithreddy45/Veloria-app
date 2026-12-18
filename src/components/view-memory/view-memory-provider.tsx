"use client";

// ============================================================
// View memory provider — tells every list in the staff app whose filters it
// is remembering. Mounted once in the dashboard layout with the signed-in
// user's id (known on the server, so it is there on the very first render).
//
// Outside this provider (customer portal, public pages) the hooks below get
// a null user and simply behave like plain React state: nothing is saved.
// ============================================================

import * as React from "react";

interface ViewMemoryContextValue {
  userId: string | null;
}

const ViewMemoryContext = React.createContext<ViewMemoryContextValue>({ userId: null });

export function ViewMemoryProvider({
  userId,
  children,
}: {
  userId: string | null | undefined;
  children: React.ReactNode;
}) {
  const value = React.useMemo(() => ({ userId: userId ?? null }), [userId]);
  return <ViewMemoryContext.Provider value={value}>{children}</ViewMemoryContext.Provider>;
}

export function useViewMemoryUser(): string | null {
  return React.useContext(ViewMemoryContext).userId;
}
