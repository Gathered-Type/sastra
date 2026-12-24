"use client"

import * as React from "react"
import {
  Dialog as Sheet,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@ui-sdk/react/dialog"

import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { resolveDialogFocus } from "@/components/ui/dialog"
import { XIcon } from "lucide-react"

type ContentProps = React.ComponentProps<typeof DialogContent>
type FocusRef = React.RefObject<HTMLElement | null>

function SheetContent({
  className,
  children,
  side = "right",
  showCloseButton = true,
  initialFocus,
  finalFocus,
  "data-slot": slot = "sheet-content",
  render = <div data-slot={slot} />,
  ...props
}: Omit<ContentProps, "className" | "children" | "initialFocus" | "finalFocus"> & {
  className?: string
  children?: React.ReactNode
  "data-slot"?: string
  side?: "top" | "right" | "bottom" | "left"
  showCloseButton?: boolean
  initialFocus?: ContentProps["initialFocus"] | FocusRef
  finalFocus?: ContentProps["finalFocus"] | FocusRef
}) {
  return (
    <>
      <DialogBackdrop className="fixed inset-0 bg-black/10 transition-opacity duration-150 ease-settle data-ending-style:opacity-0 data-starting-style:opacity-0 supports-backdrop-filter:backdrop-blur-xs low-power:bg-black/30 low-power:backdrop-filter-none" />
      <DialogContent
        render={render}
        data-side={side}
        className={cn(
          "fixed inset-auto m-0 flex w-auto flex-col gap-4 overflow-visible border-0 bg-popover bg-clip-padding p-0 text-sm text-popover-foreground shadow-lg transition-[opacity,translate] duration-200 data-ending-style:duration-150 ease-settle data-ending-style:opacity-0 data-starting-style:opacity-0",
          "data-[side=bottom]:inset-x-0 data-[side=bottom]:bottom-0 data-[side=bottom]:h-auto data-[side=bottom]:border-t motion-safe:data-[side=bottom]:data-ending-style:translate-y-10 motion-safe:data-[side=bottom]:data-starting-style:translate-y-10",
          "data-[side=left]:inset-y-0 data-[side=left]:left-0 data-[side=left]:h-full data-[side=left]:w-3/4 data-[side=left]:border-r data-[side=left]:sm:max-w-sm motion-safe:data-[side=left]:data-ending-style:-translate-x-10 motion-safe:data-[side=left]:data-starting-style:-translate-x-10",
          "data-[side=right]:inset-y-0 data-[side=right]:right-0 data-[side=right]:h-full data-[side=right]:w-3/4 data-[side=right]:border-l data-[side=right]:sm:max-w-sm motion-safe:data-[side=right]:data-ending-style:translate-x-10 motion-safe:data-[side=right]:data-starting-style:translate-x-10",
          "data-[side=top]:inset-x-0 data-[side=top]:top-0 data-[side=top]:h-auto data-[side=top]:border-b motion-safe:data-[side=top]:data-ending-style:-translate-y-10 motion-safe:data-[side=top]:data-starting-style:-translate-y-10",
          showCloseButton && "*:data-[slot=sheet-header]:pr-14",
          className
        )}
        initialFocus={resolveDialogFocus(initialFocus)}
        finalFocus={resolveDialogFocus(finalFocus)}
        {...props}
      >
        {children}
        {showCloseButton && (
          <DialogClose
            aria-label="Close"
            render={
              <Button
                variant="ghost"
                className="absolute top-3 right-3"
                size="icon-sm"
              />
            }
          >
            <XIcon aria-hidden="true" />
          </DialogClose>
        )}
      </DialogContent>
    </>
  )
}

function SheetHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sheet-header"
      className={cn("flex flex-col gap-0.5 p-4", className)}
      {...props}
    />
  )
}

function SheetFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="sheet-footer"
      className={cn("mt-auto flex flex-col gap-2 p-4", className)}
      {...props}
    />
  )
}

function SheetTitle({ className, ...props }: React.ComponentProps<typeof DialogTitle>) {
  return (
    <DialogTitle
      className={cn(
        "text-base font-semibold text-foreground",
        className
      )}
      {...props}
    />
  )
}

function SheetDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogDescription>) {
  return (
    <DialogDescription
      className={cn("text-sm text-muted-foreground", className)}
      {...props}
    />
  )
}

export {
  Sheet,
  DialogTrigger as SheetTrigger,
  DialogClose as SheetClose,
  SheetContent,
  SheetHeader,
  SheetFooter,
  SheetTitle,
  SheetDescription,
}
