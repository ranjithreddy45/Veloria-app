import Link from "next/link";
import { FileQuestion, Home } from "lucide-react";

import { LOOK_BUTTON, LOOK_BUTTON_MAIN, LOOK_TITLE } from "@/lib/ui/workspace-look";

// ============================================================
// 404 inside the staff app: a record that is gone, a page that is switched
// off, a mistyped address.
// ------------------------------------------------------------
// Before this file the staff app borrowed the site-wide page
// (src/app/not-found.tsx), which is drawn for the public site: a full-screen
// block with a violet button and two tinted blobs, sitting inside the wine
// shell. This one says the same words and has the same two links, in the
// staff look. The site-wide page is untouched and still serves every other
// part of the product (public site, portals, customer app).
//
// Look only: which addresses are "not found" is decided by the pages, as
// before.
// ============================================================

export default function StaffNotFound() {
  return (
    // data-slot: the "Related work" line under the page is hidden while this
    // screen is up (globals.css, "Related work").
    <div data-slot="staff-not-found" className="mx-auto flex min-h-[60vh] max-w-md flex-col items-center justify-center gap-6 px-4 py-10 text-center">
      <span aria-hidden className="grid size-14 place-items-center rounded-[15px] bg-accent text-primary">
        <FileQuestion className="size-7" />
      </span>

      <div className="space-y-2.5">
        <p className="text-[12.5px] font-medium text-muted-foreground">404</p>
        <h1 className={LOOK_TITLE}>Page not found</h1>
        <p className="text-[14px] leading-[1.5] text-muted-foreground">
          The page you&apos;re looking for doesn&apos;t exist or may have been moved. Let&apos;s get you back on track.
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-center gap-3">
        <Link href="/dashboard" className={LOOK_BUTTON_MAIN}>
          <Home className="size-4" aria-hidden />
          Go to Dashboard
        </Link>
        <Link href="/sign-in" className={LOOK_BUTTON}>
          Sign In
        </Link>
      </div>
    </div>
  );
}
