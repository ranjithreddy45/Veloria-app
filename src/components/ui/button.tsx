import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { Slot } from "radix-ui"

import { cn } from "@/lib/utils"

// Corners: --look-r-btn / --look-r-btn-sm are 10px / 8px inside the staff
// content area (globals.css, "Interactive design") and unset everywhere else,
// where the fallbacks are what rounded-xl and rounded-lg were (16px, 12px).
const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-[var(--look-r-btn,1rem)] text-body font-medium tracking-[-0.01em] transition-press active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4 shrink-0 [&_svg]:shrink-0 outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive",
  {
    variants: {
      variant: {
        default:
          "button-sheen text-primary-foreground hover:brightness-[1.04]",
        gradient:
          "button-sheen text-primary-foreground hover:brightness-[1.04]",
        destructive:
          "bg-destructive text-white shadow-[inset_0_1px_0_oklch(1_0_0/15%),0_1px_2px_oklch(0_0_0/10%)] hover:brightness-105 focus-visible:ring-destructive/30",
        outline:
          "border border-border bg-card/70 text-foreground backdrop-blur-sm shadow-[0_1px_0_oklch(1_0_0/40%)_inset,0_1px_2px_oklch(0_0_0/4%)] hover:bg-muted/60 hover:border-border dark:bg-input/30 dark:border-input dark:hover:bg-input/50 dark:shadow-none",
        secondary:
          "bg-secondary text-secondary-foreground border border-border/70 shadow-[0_1px_1px_oklch(0_0_0/3%)] hover:bg-secondary/70",
        ghost:
          "text-foreground/80 hover:bg-accent hover:text-accent-foreground dark:hover:bg-accent/50",
        link: "text-primary underline-offset-4 hover:underline",
      },
      size: {
        default: "h-9 px-4 py-2 has-[>svg]:px-3",
        xs: "h-6 gap-1 rounded-[var(--look-r-btn-sm,0.75rem)] px-2 text-xs has-[>svg]:px-1.5 [&_svg:not([class*='size-'])]:size-3",
        sm: "h-8 rounded-[var(--look-r-btn-sm,0.75rem)] gap-1.5 px-3 has-[>svg]:px-2.5",
        lg: "h-10 rounded-[var(--look-r-btn,1rem)] px-6 has-[>svg]:px-4",
        icon: "size-9",
        "icon-xs": "size-6 rounded-[var(--look-r-btn-sm,0.75rem)] [&_svg:not([class*='size-'])]:size-3",
        "icon-sm": "size-8 rounded-[var(--look-r-btn-sm,0.75rem)]",
        "icon-lg": "size-10",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function Button({
  className,
  variant = "default",
  size = "default",
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
  }) {
  const Comp = asChild ? Slot.Root : "button"

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
