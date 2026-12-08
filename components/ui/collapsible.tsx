"use client"

import {
  Collapsible,
  CollapsiblePanel as CollapsiblePanelPart,
  CollapsibleTrigger as CollapsibleTriggerPart,
} from "@ui-sdk/react/collapsible"
import type { ComponentProps } from "react"

import { cn } from "@/lib/utils"

function CollapsibleTrigger({
  className,
  ...props
}: ComponentProps<typeof CollapsibleTriggerPart> & { className?: string }) {
  return (
    <CollapsibleTriggerPart
      className={cn("pointer-coarse:min-h-11 pointer-coarse:min-w-11", className)}
      {...props}
    />
  )
}

function CollapsiblePanel({
  animateHeight = true,
  className,
  ...props
}: ComponentProps<typeof CollapsiblePanelPart> & { animateHeight?: boolean; className?: string }) {
  return (
    <CollapsiblePanelPart
      className={cn(
        "transition-opacity duration-200 ease-settle data-[starting-style]:opacity-0 data-[ending-style]:opacity-0",
        animateHeight && "flow-root h-(--collapsible-panel-height) overflow-clip transition-[height,opacity] data-[starting-style]:h-0 data-[ending-style]:h-0 motion-reduce:transition-opacity",
        className
      )}
      {...props}
    />
  )
}

export { Collapsible, CollapsiblePanel, CollapsibleTrigger }
