"use client";

import * as React from "react";
import { usePathname, useRouter } from "next/navigation";
import { ArrowLeftIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { isStartingPage, notePopState, parentHref, recordVisit, stepsBack } from "@/lib/nav/back-target";
import { useRememberedListHref } from "@/components/view-memory/url-filter-memory";

// The header's Back arrow (rules in src/lib/nav/back-target.ts). Hidden on
// sidebar pages; elsewhere it steps back through the app's own history, or up
// to the parent page when the person arrived from outside.
export function BackButton() {
  const pathname = usePathname();
  const router = useRouter();
  // "Up to the list" lands on the list as the person last filtered it.
  const remembered = useRememberedListHref();

  React.useEffect(() => {
    const onPop = () => notePopState(window.location.pathname);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  React.useEffect(() => {
    recordVisit(pathname);
  }, [pathname]);

  if (isStartingPage(pathname)) return null;

  function goBack() {
    const steps = stepsBack();
    if (steps === 1) router.back();
    else if (steps > 1) window.history.go(-steps); // skip forms already submitted
    else router.push(remembered(parentHref(pathname)));
  }

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      onClick={goBack}
      aria-label="Back"
      title="Back"
      data-testid="header-back"
      className="size-9 min-w-11 shrink-0 rounded-full text-muted-foreground transition-all duration-200 hover:bg-accent hover:text-foreground active:scale-[0.94] sm:size-8 sm:min-w-0"
    >
      <ArrowLeftIcon className="size-[18px]" />
    </Button>
  );
}
