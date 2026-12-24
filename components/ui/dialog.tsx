"use client"

import * as React from "react"
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent as DialogContentPrimitive,
  DialogDescription as DialogDescriptionPrimitive,
  DialogTitle as DialogTitlePrimitive,
  DialogTrigger,
} from "@ui-sdk/react/dialog"

import { cn } from "@/lib/utils"
import { appViewport } from "@/lib/pwa/app-viewport"
import { Button } from "@/components/ui/button"
import { XIcon } from "lucide-react"

type ContentProps = React.ComponentProps<typeof DialogContentPrimitive>
type FocusRef = React.RefObject<HTMLElement | null>

function resolveDialogFocus<T>(target: T | FocusRef): T | (() => HTMLElement | null) {
  if (target && typeof target === "object" && "current" in target) {
    return () => target.current
  }
  return target
}

function DialogContent({
  className,
  children,
  showCloseButton = true,
  initialFocus,
  finalFocus,
  ref,
  ...props
}: Omit<ContentProps, "className" | "children" | "initialFocus" | "finalFocus"> & {
  className?: string
  children?: React.ReactNode
  showCloseButton?: boolean
  initialFocus?: ContentProps["initialFocus"] | FocusRef
  finalFocus?: ContentProps["finalFocus"] | FocusRef
}) {
  const [element, setElement] = React.useState<HTMLElement | null>(null)
  const contentRef = React.useCallback((node: HTMLDivElement | null) => {
    setElement(node)
    if (typeof ref === "function") ref(node)
    else if (ref) ref.current = node
  }, [ref])
  React.useLayoutEffect(() => {
    if (!element) return
    const viewport = window.visualViewport
    let frame = 0
    const update = () => {
      if (viewport && Math.abs(viewport.scale - 1) > 0.01) return
      const { height, offsetTop } = appViewport()
      element.style.setProperty("--dialog-viewport-height", `${height}px`)
      element.style.setProperty("--dialog-center", `${offsetTop + height / 2}px`)
    }
    const schedule = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(update)
    }
    update()
    viewport?.addEventListener("resize", schedule)
    viewport?.addEventListener("scroll", schedule)
    window.addEventListener("resize", schedule)
    return () => {
      cancelAnimationFrame(frame)
      viewport?.removeEventListener("resize", schedule)
      viewport?.removeEventListener("scroll", schedule)
      window.removeEventListener("resize", schedule)
    }
  }, [element])
  return (
    <>
      <DialogBackdrop className="fixed inset-0 bg-black/10 transition-opacity duration-150 data-ending-style:duration-100 ease-settle data-starting-style:opacity-0 data-ending-style:opacity-0 supports-backdrop-filter:backdrop-blur-xs low-power:bg-black/30 low-power:backdrop-filter-none" />
      <DialogContentPrimitive
        ref={contentRef}
        className={cn(
          "fixed inset-auto top-(--dialog-center,50%) left-1/2 m-0 grid min-h-0 max-h-[calc(var(--dialog-viewport-height,100dvh)-2rem)] w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-4 overflow-y-auto overscroll-contain rounded-xl bg-popover p-4 text-sm text-popover-foreground ring-1 ring-foreground/10 outline-none shadow-lg transition-[opacity,scale] duration-200 data-ending-style:duration-150 ease-settle data-starting-style:opacity-0 data-ending-style:opacity-0 motion-safe:data-starting-style:scale-[0.98] motion-safe:data-ending-style:scale-[0.98] sm:max-w-sm",
          showCloseButton && "*:data-[slot=dialog-header]:pr-10",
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
                className="absolute top-2 right-2"
                size="icon-sm"
              />
            }
          >
            <XIcon aria-hidden="true" />
          </DialogClose>
        )}
      </DialogContentPrimitive>
    </>
  )
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("flex flex-col gap-2", className)}
      {...props}
    />
  )
}

function DialogFooter({
  className,
  showCloseButton = false,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  showCloseButton?: boolean
}) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "-mx-4 -mb-4 flex flex-col-reverse gap-2 rounded-b-xl border-t bg-muted/50 p-4 sm:flex-row sm:justify-end",
        className
      )}
      {...props}
    >
      {children}
      {showCloseButton && (
        <DialogClose render={<Button variant="outline" />}>
          Close
        </DialogClose>
      )}
    </div>
  )
}

function DialogTitle({ className, ...props }: React.ComponentProps<typeof DialogTitlePrimitive>) {
  return (
    <DialogTitlePrimitive
      className={cn(
        "text-base leading-snug font-semibold",
        className
      )}
      {...props}
    />
  )
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogDescriptionPrimitive>) {
  return (
    <DialogDescriptionPrimitive
      className={cn(
        "text-sm text-muted-foreground *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground",
        className
      )}
      {...props}
    />
  )
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  resolveDialogFocus,
}
