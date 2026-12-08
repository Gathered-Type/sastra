"use client"

import { useId, type ComponentProps, type ReactNode } from "react"
import {
  Menu,
  MenuCheckboxItem,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuItemIndicator,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
  MenuTrigger,
} from "@ui-sdk/react/menu"
import { CheckIcon, ChevronRightIcon } from "lucide-react"

import { cn } from "@/lib/utils"

const menuSurface = "max-h-(--available-height) origin-(--transform-origin) overflow-x-hidden overflow-y-auto rounded-lg border-0 bg-popover p-1 text-popover-foreground ring-1 ring-foreground/10 outline-none transition-[opacity,scale,translate] duration-100 ease-settle data-starting-style:scale-95 data-starting-style:opacity-0 data-ending-style:scale-95 data-ending-style:opacity-0 data-starting-style:data-[side=bottom]:-translate-y-2 data-starting-style:data-[side=top]:translate-y-2 data-starting-style:data-[side=left]:translate-x-2 data-starting-style:data-[side=right]:-translate-x-2 motion-reduce:transition-opacity"
const menuItem = "relative flex cursor-default items-center gap-1.5 rounded-md px-1.5 py-1 text-sm outline-hidden select-none pointer-coarse:min-h-11 data-highlighted:bg-accent data-highlighted:text-accent-foreground not-data-[variant=destructive]:data-highlighted:**:text-accent-foreground data-inset:pl-7 data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"

function DropdownMenu({ modal = true, ...props }: ComponentProps<typeof Menu>) {
  return <Menu modal={modal} {...props} />
}

function DropdownMenuTrigger({ className, ...props }: ComponentProps<typeof MenuTrigger>) {
  return <MenuTrigger className={cn("pointer-coarse:min-h-11 pointer-coarse:min-w-11", className)} {...props} />
}

function DropdownMenuContent({
  align = "start",
  alignOffset = 0,
  side = "bottom",
  sideOffset = 4,
  className,
  unstyled = false,
  onClick,
  onPointerDown,
  onKeyDown,
  ...props
}: ComponentProps<typeof MenuContent> & { unstyled?: boolean }) {
  return (
    <MenuContent
      align={align}
      alignOffset={alignOffset}
      side={side}
      sideOffset={sideOffset}
      className={cn(unstyled ? "border-0 bg-transparent p-0" : cn(menuSurface, "w-(--anchor-width) min-w-32 shadow-md"), className)}
      onClick={event => { onClick?.(event); event.stopPropagation() }}
      onPointerDown={event => { onPointerDown?.(event); event.stopPropagation() }}
      onKeyDown={event => { onKeyDown?.(event); event.stopPropagation() }}
      {...props}
    />
  )
}

function DropdownMenuLabel({
  className,
  inset,
  ...props
}: ComponentProps<typeof MenuGroupLabel> & { inset?: boolean }) {
  return <MenuGroupLabel data-inset={inset} className={cn("px-1.5 py-1 text-xs font-medium text-muted-foreground data-inset:pl-7", className)} {...props} />
}

function DropdownMenuItem({
  className,
  inset,
  variant = "default",
  unstyled = false,
  onClick,
  onSelect,
  closeOnClick,
  closeOnSelect = closeOnClick,
  ...props
}: Omit<ComponentProps<typeof MenuItem>, "onClick"> & {
  onClick?: () => void
  inset?: boolean
  variant?: "default" | "destructive"
  unstyled?: boolean
  closeOnClick?: boolean
}) {
  return (
    <MenuItem
      data-inset={inset}
      data-variant={variant}
      destructive={variant === "destructive"}
      closeOnSelect={closeOnSelect}
      onSelect={onSelect ?? (onClick ? () => { onClick() } : undefined)}
      className={cn(
        !unstyled && cn(menuItem, "group/dropdown-menu-item data-destructive:text-destructive data-destructive:data-highlighted:bg-destructive/10 data-destructive:data-highlighted:text-destructive dark:data-destructive:data-highlighted:bg-destructive/20 data-destructive:*:[svg]:text-destructive"),
        className
      )}
      {...props}
    />
  )
}

function DropdownMenuSubTrigger({
  className,
  inset,
  children,
  ...props
}: Omit<ComponentProps<typeof MenuSubTrigger>, "children"> & { children?: ReactNode; inset?: boolean }) {
  return (
    <MenuSubTrigger
      data-inset={inset}
      className={cn(menuItem, "data-open:bg-accent data-open:text-accent-foreground", className)}
      {...props}
    >
      {children}
      <ChevronRightIcon aria-hidden className="ml-auto rtl:rotate-180" />
    </MenuSubTrigger>
  )
}

function DropdownMenuSubContent({
  align = "start",
  alignOffset = -3,
  sideOffset = 0,
  className,
  ...props
}: ComponentProps<typeof MenuSubContent>) {
  return (
    <MenuSubContent
      className={cn(menuSurface, "w-auto min-w-24 shadow-lg", className)}
      align={align}
      alignOffset={alignOffset}
      sideOffset={sideOffset}
      {...props}
    />
  )
}

type CheckboxItemProps = Omit<ComponentProps<typeof MenuCheckboxItem>, "value" | "children"> & {
  children?: ReactNode
  unstyled?: boolean
  value?: string
  inset?: boolean
  closeOnClick?: boolean
}

function DropdownMenuCheckboxItem({
  className,
  children,
  inset,
  value,
  unstyled = false,
  closeOnClick,
  closeOnSelect = closeOnClick ?? false,
  ...props
}: CheckboxItemProps) {
  const id = useId()
  return (
    <MenuCheckboxItem
      value={value ?? id}
      data-inset={inset}
      className={cn(!unstyled && cn(menuItem, "pr-8"), className)}
      closeOnSelect={closeOnSelect}
      {...props}
    >
      {!unstyled ? (
        <MenuItemIndicator className="pointer-events-none absolute right-2 flex items-center justify-center">
          <CheckIcon aria-hidden />
        </MenuItemIndicator>
      ) : null}
      {children}
    </MenuCheckboxItem>
  )
}

function DropdownMenuRadioItem({
  className,
  children,
  inset,
  closeOnClick,
  closeOnSelect = closeOnClick,
  ...props
}: Omit<ComponentProps<typeof MenuRadioItem>, "children"> & { children?: ReactNode; inset?: boolean; closeOnClick?: boolean }) {
  return (
    <MenuRadioItem data-inset={inset} className={cn(menuItem, "pr-8", className)} closeOnSelect={closeOnSelect} {...props}>
      <MenuItemIndicator className="pointer-events-none absolute right-2 flex items-center justify-center">
        <CheckIcon aria-hidden />
      </MenuItemIndicator>
      {children}
    </MenuRadioItem>
  )
}

function DropdownMenuSeparator({ className, ...props }: ComponentProps<typeof MenuSeparator>) {
  return <MenuSeparator className={cn("-mx-1 my-1 h-px bg-border", className)} {...props} />
}

function DropdownMenuShortcut({ className, ...props }: ComponentProps<"span">) {
  return (
    <span
      data-slot="dropdown-menu-shortcut"
      className={cn("ml-auto text-xs tracking-widest text-muted-foreground group-data-highlighted/dropdown-menu-item:text-accent-foreground", className)}
      {...props}
    />
  )
}

export {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  MenuGroup as DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuItem,
  DropdownMenuCheckboxItem,
  MenuRadioGroup as DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  MenuSub as DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
}
