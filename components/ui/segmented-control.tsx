"use client"

import {
  SegmentedControl as SegmentedControlRoot,
  SegmentedControlItem as SegmentedControlItemPart,
} from "@ui-sdk/react/segmented-control"
import type { ComponentProps } from "react"

import { cn } from "@/lib/utils"

function SegmentedControl<T extends string>({
  className,
  ...props
}: ComponentProps<typeof SegmentedControlRoot<T>> & { className?: string }) {
  return (
    <SegmentedControlRoot<T>
      className={cn("inline-flex gap-1 rounded-lg bg-muted p-1", className)}
      {...props}
    />
  )
}

function SegmentedControlItem({
  className,
  ...props
}: ComponentProps<typeof SegmentedControlItemPart> & { className?: string }) {
  return (
    <SegmentedControlItemPart
      className={cn(
        "rounded-md font-medium text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50 data-checked:bg-background data-checked:text-foreground data-checked:shadow-sm pointer-coarse:min-h-11 pointer-coarse:min-w-11",
        className
      )}
      {...props}
    />
  )
}

export { SegmentedControl, SegmentedControlItem }
