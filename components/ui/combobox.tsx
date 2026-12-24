"use client";

import type { ComponentProps, ReactNode } from "react";
import {
  Combobox as Root,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxItemIndicator,
  ComboboxList,
  ComboboxTrigger,
  type ComboboxProps as RootProps,
} from "@ui-sdk/react/combobox";
import { Check, ChevronsUpDown } from "lucide-react";
import { cn } from "@/lib/utils";

type Option = { id: string; disabled?: boolean };

type ComboboxProps<T extends Option> = Omit<Extract<RootProps<T>, { multiple?: false }>, "children" | "items" | "itemToLabel" | "itemToValue" | "isItemEqualToValue"> & {
  options: readonly T[];
  getLabel: (option: T) => string;
  empty: string;
  inputProps: ComponentProps<typeof ComboboxInput>;
  triggerLabel: string;
  controlClassName?: string;
  triggerClassName?: string;
  contentClassName?: string;
  optionClassName?: string;
  renderOption?: (option: T) => ReactNode;
  showIndicator?: boolean;
};

export function Combobox<T extends Option>({
  options,
  getLabel,
  empty,
  inputProps,
  triggerLabel,
  controlClassName,
  triggerClassName,
  contentClassName,
  optionClassName,
  renderOption = getLabel,
  showIndicator = true,
  onValueChange,
  ...props
}: ComboboxProps<T>) {
  const items = options.map(option => ({ value: option, label: getLabel(option), disabled: option.disabled }));

  return (
    <Root<T>
      items={items}
      itemToValue={option => option.id}
      itemToLabel={getLabel}
      isItemEqualToValue={(a, b) => a.id === b.id}
      onValueChange={(option, details) => {
        if (option?.disabled) details.cancel();
        else onValueChange?.(option, details);
      }}
      {...props}
    >
      <div className={cn("relative min-w-0", controlClassName)}>
        <ComboboxInput {...inputProps} />
        <ComboboxTrigger
          type="button"
          aria-label={triggerLabel}
          className={cn("absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-r-md text-muted-foreground outline-none transition-colors hover:text-foreground data-open:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50", triggerClassName)}
        >
          <ChevronsUpDown aria-hidden className="size-4" />
        </ComboboxTrigger>
      </div>
      <ComboboxContent
        sideOffset={4}
        className={cn("popup-motion overscroll-contain max-h-[min(18rem,var(--available-height))] w-(--anchor-width) max-w-[calc(100vw-2rem)] overflow-y-auto rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md", contentClassName)}
        onClick={event => event.stopPropagation()}
        onPointerDown={event => event.stopPropagation()}
        onKeyDown={event => event.stopPropagation()}
      >
        <ComboboxEmpty className="p-3 text-sm text-muted-foreground">{empty}</ComboboxEmpty>
        <ComboboxList>
          {({ items: visibleItems }) => (visibleItems as typeof items).map(({ value, label, disabled }) => (
            <ComboboxItem
              key={value.id}
              value={value}
              label={label}
              disabled={disabled}
              className={cn("flex min-h-11 items-center justify-between gap-3 rounded-sm px-3 py-2.5 text-sm outline-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-disabled:text-muted-foreground", optionClassName)}
            >
              {renderOption(value)}
              {showIndicator ? <ComboboxItemIndicator><Check aria-hidden className="size-4 shrink-0" /></ComboboxItemIndicator> : null}
            </ComboboxItem>
          ))}
        </ComboboxList>
      </ComboboxContent>
    </Root>
  );
}
