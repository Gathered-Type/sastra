"use client";

import type { ComponentProps } from "react";
import {
  Command,
  CommandEmpty as CommandEmptyPart,
  CommandGroup as CommandGroupPart,
  CommandGroupLabel as CommandGroupLabelPart,
  CommandInput as CommandInputPart,
  CommandItem as CommandItemPart,
  CommandList as CommandListPart,
  CommandStatus,
} from "@ui-sdk/react/command";
import { Search } from "lucide-react";

import { cn } from "@/lib/utils";

type Styled<Part extends React.ElementType> = Omit<ComponentProps<Part>, "className"> & { className?: string };

function CommandInput({ className, ...props }: Styled<typeof CommandInputPart>) {
  return (
    <div className="relative">
      <Search aria-hidden className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted-foreground" />
      {/* 16px text keeps iOS from zooming the page when the field takes focus. */}
      <CommandInputPart
        autoComplete="off"
        enterKeyHint="go"
        className={cn("h-13 w-full bg-transparent pr-12 pl-11 text-base outline-none placeholder:text-muted-foreground", className)}
        {...props}
      />
    </div>
  );
}

function CommandList({ className, ...props }: Styled<typeof CommandListPart>) {
  return <CommandListPart className={cn("overscroll-contain outline-none", className)} {...props} />;
}

function CommandEmpty({ className, ...props }: Styled<typeof CommandEmptyPart>) {
  return <CommandEmptyPart className={cn("text-center text-sm empty:hidden", className)} {...props} />;
}

function CommandGroup({ className, ...props }: Styled<typeof CommandGroupPart>) {
  return <CommandGroupPart className={cn("py-1.5", className)} {...props} />;
}

function CommandGroupLabel({ className, ...props }: Styled<typeof CommandGroupLabelPart>) {
  return <CommandGroupLabelPart className={cn("px-3 py-1.5 text-xs font-medium text-muted-foreground", className)} {...props} />;
}

function CommandItem({ className, ...props }: Styled<typeof CommandItemPart>) {
  return (
    <CommandItemPart
      className={cn(
        "flex min-h-11 w-full scroll-my-2 items-center gap-3 rounded-lg px-3 py-2 text-left text-sm outline-none data-highlighted:bg-accent data-highlighted:text-accent-foreground",
        className
      )}
      {...props}
    />
  );
}

export { Command, CommandEmpty, CommandGroup, CommandGroupLabel, CommandInput, CommandItem, CommandList, CommandStatus };
