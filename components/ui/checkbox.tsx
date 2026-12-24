"use client"

import { Checkbox as CheckboxPrimitive, CheckboxIndicator } from "@ui-sdk/react/checkbox"

import { cn } from "@/lib/utils"
import { CheckIcon, MinusIcon } from "lucide-react"

type CheckboxPrimitiveProps = React.ComponentProps<typeof CheckboxPrimitive>
type CheckboxChangeDetails = Parameters<NonNullable<CheckboxPrimitiveProps["onCheckedChange"]>>[1]
type CheckboxProps = Omit<CheckboxPrimitiveProps, "checked" | "defaultChecked" | "onCheckedChange"> & {
  checked?: boolean
  defaultChecked?: boolean
  indeterminate?: boolean
  submitOnEnter?: boolean
  onCheckedChange?: (checked: boolean, details: CheckboxChangeDetails) => void
}

function Checkbox({
  className,
  checked,
  indeterminate,
  onCheckedChange,
  onKeyDown,
  submitOnEnter = true,
  ...props
}: CheckboxProps) {
  return (
    <CheckboxPrimitive
      checked={indeterminate ? "indeterminate" : checked}
      onCheckedChange={
        onCheckedChange && ((next, details) => onCheckedChange(next === true, details))
      }
      onKeyDown={submitOnEnter ? onKeyDown : (event) => {
        onKeyDown?.(event)
        if (event.key === "Enter") event.preventDefault()
      }}
      data-slot="checkbox"
      className={cn(
        "group/checkbox peer relative flex size-4 shrink-0 items-center justify-center rounded-[4px] border border-muted-foreground/70 transition-colors outline-none group-has-disabled/field:opacity-50 after:absolute after:-inset-x-3 after:-inset-y-2 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 data-disabled:cursor-not-allowed data-disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 aria-invalid:aria-checked:border-primary dark:bg-input/30 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 data-checked:border-primary data-checked:bg-primary data-checked:text-primary-foreground dark:data-checked:bg-primary data-indeterminate:border-primary data-indeterminate:bg-primary data-indeterminate:text-primary-foreground dark:data-indeterminate:bg-primary",
        className
      )}
      {...props}
    >
      <CheckboxIndicator
        data-slot="checkbox-indicator"
        className="grid place-content-center text-current transition-[opacity,scale] duration-150 ease-settle data-starting-style:opacity-0 data-ending-style:opacity-0 data-ending-style:duration-100 motion-safe:data-starting-style:scale-90 motion-safe:data-ending-style:scale-90 group-focus-visible/checkbox:duration-0 [&>svg]:size-3.5"
      >
        <CheckIcon className="group-data-indeterminate/checkbox:hidden" />
        <MinusIcon className="hidden group-data-indeterminate/checkbox:block" />
      </CheckboxIndicator>
    </CheckboxPrimitive>
  )
}

export { Checkbox }
