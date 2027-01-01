"use client";

// ============================================================
// ModuleChip: a module's coloured chip, derived from the route.
// ------------------------------------------------------------
// The new page look has no chip beside the title, so PageHeader no longer
// draws one. What still uses this file:
//   - the CLASSIC PageHeader (`<PageHeader classic>`), kept for the pages the
//     owner had already signed off with it, and its skeleton;
//   - a few record pages that build their own heading row.
//
// A small client island so PageHeader can stay a server component: only this
// chip reads the URL. The glyph and hue come from src/config/modules.ts via
// the current pathname (longest prefix wins), so no page picks its own chip.
// The override is a string key (serialisable from a server component), or
// `false` to suppress the chip.
//
// Hidden below sm: on a phone the title starts at the 16px gutter, so the
// title, description and actions keep one left edge.
//
// ModuleEyebrow is the same lookup for the classic header's eyebrow line: a
// classic page that passes no `eyebrow` gets its module's name there. Where
// that name would only repeat the title ("RESOURCES" over "Resources") it
// names the module's sidebar section instead ("DELIVERY & OPS");
// moduleEyebrowText in src/config/modules.ts picks the text. Either way it is
// one short line, which keeps the title where the classic skeleton expects it.
// The new header has no automatic eyebrow.
// ============================================================

import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { IconChip } from "@/components/ui/icon-chip";
import { MODULES, isModuleKey, moduleEyebrowText, resolveModule, type ModuleKey } from "@/config/modules";

export interface ModuleChipProps {
  /** Force a module (e.g. a page outside its module's URL tree), or `false` for no chip. */
  module?: ModuleKey | false;
  className?: string;
}

/** The module for a route: an explicit key wins, `false` means none. */
function useModuleKey(override: ModuleKey | false | undefined): ModuleKey | null {
  const pathname = usePathname();
  if (override === false) return null;
  // An unknown key (a stale string from a call site) falls back to the route
  // rather than rendering nothing.
  return isModuleKey(override) ? override : resolveModule(pathname);
}

export function ModuleChip({ module: override, className }: ModuleChipProps) {
  const key = useModuleKey(override);
  if (!key) return null;
  const mod = MODULES[key];

  return (
    <span
      data-slot="module-chip"
      data-module={key}
      aria-hidden
      className={cn("hidden shrink-0 sm:flex", className)}
    >
      <IconChip icon={mod.icon} hue={mod.hue} size="lg" tone="solid" />
    </span>
  );
}

export interface ModuleEyebrowProps extends ModuleChipProps {
  /** The page title under the eyebrow, so the eyebrow never just repeats it. */
  title?: string;
}

/**
 * The classic PageHeader's default eyebrow: the module's name as src/config/modules.ts
 * spells it (the eyebrow class uppercases it on screen), or its sidebar
 * section where the name equals `title` (moduleEyebrowText). Renders nothing
 * where the route has no module (the hub, the external portals) or the page
 * passes `module={false}`.
 */
export function ModuleEyebrow({ module: override, title, className }: ModuleEyebrowProps) {
  const key = useModuleKey(override);
  if (!key) return null;
  return (
    <div data-slot="module-eyebrow" className={className}>
      {moduleEyebrowText(key, title)}
    </div>
  );
}
