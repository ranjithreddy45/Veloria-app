import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { Slot } from "radix-ui"

import { cn } from "@/lib/utils"
import { LOOK_BADGE_DOT, LOOK_TONES } from "@/lib/ui/workspace-look"

// Shape: --look-r-badge (7px), --look-badge-px (9px) and --look-badge-py (3px)
// are set inside the staff content area (globals.css, "Interactive design") and
// unset everywhere else, where the fallbacks are the pill it has always been.
// The pastel tones (teal … grey) and `dot` are the design's status badge.
// A tone carries its own type size: inside cn() tailwind-merge drops `text-meta`
// beside the tone's text colour, which left these badges at the size of
// whatever held them (14px in a card, 13px in a table).
const TONE_TYPE = "text-[11.75px] leading-[1.4] font-[610]"
const badgeVariants = cva(
  "inline-flex items-center justify-center rounded-[var(--look-r-badge,9999px)] border border-transparent px-[var(--look-badge-px,0.625rem)] py-[var(--look-badge-py,0.125rem)] text-meta font-semibold tracking-[-0.005em] tabular-nums w-fit whitespace-nowrap shrink-0 [&>svg]:size-3 gap-1 [&>svg]:pointer-events-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive transition-[color,box-shadow] overflow-hidden",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground [a&]:hover:bg-primary/90",
        secondary:
          "bg-secondary text-secondary-foreground [a&]:hover:bg-secondary/90",
        destructive:
          "bg-destructive/12 text-destructive [a&]:hover:bg-destructive/20 dark:bg-destructive/20 dark:text-destructive-foreground",
        success:
          "bg-success/12 text-success [a&]:hover:bg-success/20 dark:bg-success/20",
        warning:
          "bg-warning/15 text-warning [a&]:hover:bg-warning/25 dark:bg-warning/20",
        outline:
          "border-border text-foreground [a&]:hover:bg-accent [a&]:hover:text-accent-foreground",
        ghost: "[a&]:hover:bg-accent [a&]:hover:text-accent-foreground",
        link: "text-primary underline-offset-4 [a&]:hover:underline",
        // The design's seven pastel families (src/lib/ui/workspace-look.ts).
        teal: `${TONE_TYPE} ${LOOK_TONES.teal}`,
        purple: `${TONE_TYPE} ${LOOK_TONES.purple}`,
        blue: `${TONE_TYPE} ${LOOK_TONES.blue}`,
        gold: `${TONE_TYPE} ${LOOK_TONES.gold}`,
        pink: `${TONE_TYPE} ${LOOK_TONES.pink}`,
        red: `${TONE_TYPE} ${LOOK_TONES.red}`,
        grey: `${TONE_TYPE} ${LOOK_TONES.grey}`,
      },
    },
    defaultVariants: {
      variant: "default",
    },
  }
)

function Badge({
  className,
  variant = "default",
  asChild = false,
  dot = false,
  children,
  ...props
}: React.ComponentProps<"span"> &
  VariantProps<typeof badgeVariants> & {
    asChild?: boolean
    /** A small dot before the words, in the badge's own colour (a status badge). Not with `asChild`. */
    dot?: boolean
  }) {
  const Comp = asChild ? Slot.Root : "span"

  return (
    <Comp
      data-slot="badge"
      data-variant={variant}
      className={cn(badgeVariants({ variant }), dot && "gap-1.5", className)}
      {...props}
    >
      {dot && !asChild ? (
        <>
          <span aria-hidden data-part="dot" className={LOOK_BADGE_DOT} />
          {children}
        </>
      ) : (
        children
      )}
    </Comp>
  )
}

export { Badge, badgeVariants }
