"use client"

import * as React from "react"
import {
  Tooltip as TooltipPrimitive,
  TooltipArrow,
  TooltipContent as TooltipContentPrimitive,
  TooltipTrigger,
} from "@ui-sdk/react/tooltip"

import { cn } from "@/lib/utils"

const TooltipDelay = React.createContext<number | undefined>(undefined)

function TooltipProvider({
  delay = 0,
  children,
}: {
  delay?: number
  children?: React.ReactNode
}) {
  return <TooltipDelay value={delay}>{children}</TooltipDelay>
}

function Tooltip(props: React.ComponentProps<typeof TooltipPrimitive>) {
  const delay = React.useContext(TooltipDelay)
  return <TooltipPrimitive delay={delay} {...props} />
}

function TooltipContent({
  className,
  side = "top",
  sideOffset = 4,
  align = "center",
  alignOffset = 0,
  children,
  hidden,
  ...props
}: Omit<React.ComponentProps<typeof TooltipContentPrimitive>, "className" | "children"> & {
  className?: string
  children?: React.ReactNode
}) {
  if (hidden) return null

  return (
    <TooltipContentPrimitive
      align={align}
      alignOffset={alignOffset}
      side={side}
      sideOffset={sideOffset}
      className={cn(
        "inline-flex w-fit max-w-xs origin-(--transform-origin) items-center gap-1.5 overflow-visible rounded-md bg-foreground px-3 py-1.5 text-xs text-background has-data-[slot=kbd]:pr-1.5 **:data-[slot=kbd]:relative **:data-[slot=kbd]:isolate **:data-[slot=kbd]:z-10 **:data-[slot=kbd]:rounded-sm",
        "transition-[opacity,scale,translate] duration-150 ease-settle data-instant:duration-0 data-starting-style:opacity-0 data-ending-style:opacity-0 motion-safe:data-starting-style:scale-95 motion-safe:data-ending-style:scale-95",
        "motion-safe:data-starting-style:data-[side=bottom]:-translate-y-2 motion-safe:data-starting-style:data-[side=left]:translate-x-2 motion-safe:data-starting-style:data-[side=right]:-translate-x-2 motion-safe:data-starting-style:data-[side=top]:translate-y-2",
        className
      )}
      {...props}
    >
      {children}
      {/* UI SDK sets only the offset along the edge (top or left). Center the
          arrow on the edge facing the trigger so it never sits over the text. */}
      <TooltipArrow className="pointer-events-none size-2.5 rotate-45 rounded-[2px] bg-foreground data-[side=bottom]:-top-1.25 data-[side=left]:-right-1.25 data-[side=right]:-left-1.25 data-[side=top]:-bottom-1.25" />
    </TooltipContentPrimitive>
  )
}

export { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider }
