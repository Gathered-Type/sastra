"use client"

import { TimeInput as TimeInputPrimitive } from "@ui-sdk/react/time-input"

import { cn } from "@/lib/utils"

function TimeInput({ className, ...props }: React.ComponentProps<typeof TimeInputPrimitive>) {
  return (
    <TimeInputPrimitive
      data-slot="time-input"
      className={cn(
        "flex h-8 w-full min-w-0 cursor-text items-center rounded-lg border border-input bg-transparent px-2.5 text-base tabular-nums transition-colors outline-none focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 data-disabled:cursor-not-allowed data-disabled:opacity-50 data-invalid:border-destructive data-invalid:ring-3 data-invalid:ring-destructive/20 md:text-sm dark:bg-input/30",
        "*:data-[slot=time-input-segment]:rounded-sm *:data-[slot=time-input-segment]:px-0.5 *:data-[slot=time-input-segment]:outline-none *:data-[slot=time-input-segment]:focus:bg-primary *:data-[slot=time-input-segment]:focus:text-primary-foreground *:data-[slot=time-input-segment]:data-empty:text-muted-foreground *:data-[type=literal]:px-0 *:data-[type=literal]:text-muted-foreground",
        // Segments are inputs sized by `size`, which leaves a gap; fit them to two digits.
        "[&>input]:w-[2.6ch] [&>input]:bg-transparent [&>input]:text-center [&>input]:caret-transparent",
        className
      )}
      {...props}
    />
  )
}

export { TimeInput }
