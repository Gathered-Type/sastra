"use client"

import * as React from "react"
import {
  Select as Root,
  SelectContent as Content,
  SelectGroup as Group,
  SelectGroupLabel as GroupLabel,
  SelectItem as Item,
  SelectItemIndicator as ItemIndicator,
  SelectItemText as ItemText,
  SelectList,
  SelectSeparator as Separator,
  SelectTrigger as Trigger,
  SelectValue as Value,
  type SelectProps,
} from "@ui-sdk/react/select"

import { cn } from "@/lib/utils"
import { ChevronDownIcon, CheckIcon } from "lucide-react"

function Select<T = string, Multiple extends boolean | undefined = false>({
  itemToStringLabel,
  modal = true,
  itemToLabel = itemToStringLabel,
  ...props
}: SelectProps<T, Multiple> & { itemToStringLabel?: (value: T) => string }) {
  return <Root<T, Multiple> {...props as SelectProps<T, Multiple>} itemToLabel={itemToLabel} modal={modal} />
}

function SelectGroup({ className, ...props }: React.ComponentProps<typeof Group>) {
  return (
    <Group
      data-slot="select-group"
      className={cn("scroll-my-1 p-1", className)}
      {...props}
    />
  )
}

function SelectValue<T = string>({
  className,
  children,
  ...props
}: Omit<React.ComponentProps<typeof Value>, "children"> & {
  children?: React.ReactNode | ((value: T | null) => React.ReactNode)
}) {
  return (
    <Value className={cn("flex flex-1 text-left", className)} {...props}>
      {typeof children === "function" ? ({ value }) => children(value as T | null) : children}
    </Value>
  )
}

function SelectTrigger({
  className,
  size = "default",
  children,
  ...props
}: Omit<React.ComponentProps<typeof Trigger>, "children"> & {
  children?: React.ReactNode
  size?: "sm" | "default"
}) {
  return (
    <Trigger
      data-slot="select-trigger"
      data-size={size}
      className={cn(
        "flex w-fit items-center justify-between gap-1.5 rounded-lg border border-input bg-transparent py-2 pr-2 pl-2.5 text-sm whitespace-nowrap transition-colors outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 data-placeholder:text-muted-foreground data-[size=default]:h-8 data-[size=sm]:h-7 data-[size=sm]:rounded-[min(var(--radius-md),10px)] *:data-[slot=select-value]:line-clamp-1 *:data-[slot=select-value]:flex *:data-[slot=select-value]:items-center *:data-[slot=select-value]:gap-1.5 dark:bg-input/30 dark:hover:bg-input/50 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className
      )}
      {...props}
    >
      {children}
      <ChevronDownIcon aria-hidden className="pointer-events-none size-4 text-muted-foreground" />
    </Trigger>
  )
}

function SelectContent({
  className,
  children,
  side = "bottom",
  sideOffset = 4,
  align = "center",
  alignOffset = 0,
  alignItemWithTrigger = true,
  // Keep JSX options registered for labels and typeahead while closed.
  keepMounted = true,
  onClick,
  onPointerDown,
  onKeyDown,
  ...props
}: React.ComponentProps<typeof Content>) {
  return (
    <Content
      side={side}
      sideOffset={sideOffset}
      align={align}
      alignOffset={alignOffset}
      alignItemWithTrigger={alignItemWithTrigger}
      keepMounted={keepMounted}
      data-align-trigger={alignItemWithTrigger}
      className={cn(
        "max-h-(--available-height) w-(--anchor-width) min-w-36 origin-(--transform-origin) overflow-x-hidden overflow-y-auto rounded-lg border-0 bg-popover p-0 text-popover-foreground shadow-md ring-1 ring-foreground/10",
        !alignItemWithTrigger && "transition-[opacity,scale,translate] duration-100 ease-settle data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0 data-starting-style:data-[side=bottom]:-translate-y-2 data-starting-style:data-[side=top]:translate-y-2 data-starting-style:data-[side=left]:translate-x-2 data-starting-style:data-[side=right]:-translate-x-2 motion-reduce:transition-opacity",
        className
      )}
      onClick={event => { onClick?.(event); event.stopPropagation() }}
      onPointerDown={event => { onPointerDown?.(event); event.stopPropagation() }}
      onKeyDown={event => { onKeyDown?.(event); event.stopPropagation() }}
      {...props}
    >
      <SelectList>{children}</SelectList>
    </Content>
  )
}

function SelectLabel({
  className,
  ...props
}: React.ComponentProps<typeof GroupLabel>) {
  return (
    <GroupLabel
      data-slot="select-label"
      className={cn("px-1.5 py-1 text-xs text-muted-foreground", className)}
      {...props}
    />
  )
}

function SelectItem<T = string>({
  className,
  children,
  ...props
}: Omit<React.ComponentProps<typeof Item<T>>, "children"> & { children?: React.ReactNode }) {
  return (
    <Item
      data-slot="select-item"
      className={cn(
        "relative flex w-full cursor-default items-center gap-1.5 rounded-md py-1 pr-8 pl-1.5 text-sm outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground not-data-[variant=destructive]:data-highlighted:**:text-accent-foreground data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 *:[span]:last:flex *:[span]:last:items-center *:[span]:last:gap-2",
        className
      )}
      {...props}
    >
      <ItemText className="flex flex-1 shrink-0 gap-2 whitespace-nowrap">
        {children}
      </ItemText>
      <ItemIndicator className="pointer-events-none absolute right-2 flex size-4 items-center justify-center">
        <CheckIcon aria-hidden className="pointer-events-none" />
      </ItemIndicator>
    </Item>
  )
}

function SelectSeparator({
  className,
  ...props
}: React.ComponentProps<typeof Separator>) {
  return (
    <Separator
      data-slot="select-separator"
      className={cn("pointer-events-none -mx-1 my-1 h-px bg-border", className)}
      {...props}
    />
  )
}

export {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
}
