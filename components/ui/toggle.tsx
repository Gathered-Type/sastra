"use client"

import { Toggle as TogglePrimitive } from "@ui-sdk/react/toggle"
import type { VariantProps } from "class-variance-authority"
import type { ComponentProps } from "react"

import { buttonVariants } from "@/components/ui/button"
import { cn } from "@/lib/utils"

function Toggle({
  className,
  variant = "ghost",
  size,
  ...props
}: ComponentProps<typeof TogglePrimitive> &
  VariantProps<typeof buttonVariants> & { className?: string }) {
  return (
    <TogglePrimitive
      className={cn(
        variant && buttonVariants({ variant, size }),
        "pointer-coarse:min-h-11 pointer-coarse:min-w-11",
        className
      )}
      {...props}
    />
  )
}

export { Toggle }
