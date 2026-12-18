"use client";

import * as React from "react";

const NowContext = React.createContext<Date>(new Date(0));

/**
 * One clock for every timer on the page. The first paint uses the server's
 * time, so server and browser draw the same words; then it follows the clock.
 */
export function NowProvider({ serverNow, children }: { serverNow: string; children: React.ReactNode }) {
  const [now, setNow] = React.useState(() => new Date(serverNow));
  React.useEffect(() => {
    const tick = () => setNow(new Date());
    tick();
    const id = window.setInterval(tick, 20_000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);
  return <NowContext.Provider value={now}>{children}</NowContext.Provider>;
}

export function useNow(): Date {
  return React.useContext(NowContext);
}
