"use client"

import {
  Radio as RadioPrimitive,
  RadioGroup as RadioGroupPrimitive,
  RadioIndicator,
} from "@ui-sdk/react/radio"

import { cn } from "@/lib/utils"

type RadioGroupProps<T extends string> = React.ComponentProps<typeof RadioGroupPrimitive<T>> & {
  orientation?: "horizontal" | "vertical"
}

function RadioGroup<T extends string = string>({
  className,
  orientation,
  ...props
}: RadioGroupProps<T>) {
  return (
    <RadioGroupPrimitive
      data-slot="radio-group"
      aria-orientation={orientation}
      data-orientation={orientation}
      className={cn("gap-2", orientation === "horizontal" ? "flex flex-row" : "grid", className)}
      {...props}
    />
  )
}

function RadioGroupItem({
  className,
  variant = "default",
  onKeyDown,
  ...props
}: React.ComponentProps<typeof RadioPrimitive> & { variant?: "default" | "sr-only" }) {
  return (
    <RadioPrimitive
      data-slot="radio-group-item"
      className={cn(
        variant === "sr-only" ? "sr-only" : "peer relative flex size-4 shrink-0 items-center justify-center rounded-full border border-muted-foreground/70 transition-colors outline-none group-has-disabled/field:opacity-50 after:absolute after:-inset-x-3 after:-inset-y-2 pointer-coarse:after:-inset-4 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 data-disabled:cursor-not-allowed data-disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 aria-invalid:aria-checked:border-primary dark:bg-input/30 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 data-checked:border-primary data-checked:bg-primary data-checked:text-primary-foreground dark:data-checked:bg-primary",
        className
      )}
      onKeyDown={(event) => {
        onKeyDown?.(event)
        if (event.key === "Enter") event.preventDefault()
      }}
      {...props}
    >
      <RadioIndicator
        data-slot="radio-group-indicator"
        className="size-1.5 rounded-full bg-current"
      />
    </RadioPrimitive>
  )
}

export { RadioGroup, RadioGroupItem }
