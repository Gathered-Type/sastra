"use client";

import { InputClear, InputGroup } from "@ui-sdk/react/input";
import { Search, X } from "lucide-react";

import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

type SearchInputProps = Pick<
  React.ComponentProps<typeof Input>,
  "id" | "name" | "placeholder" | "aria-label" | "aria-description" | "onKeyDown"
> & {
  clearLabel?: string;
  className?: string;
} & (
  | { value: string; onValueChange: (value: string) => void; defaultValue?: never }
  | { defaultValue: string; value?: never; onValueChange?: never }
);

export function SearchInput({
  className,
  clearLabel = "Clear search",
  ...props
}: SearchInputProps) {
  return (
    <InputGroup className="group/search relative block min-w-0">
      <Search
        aria-hidden
        className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground transition-colors group-focus-within/search:text-foreground"
      />
      <Input
        type="search"
        autoComplete="off"
        enterKeyHint="search"
        className={cn(
          "h-11 pl-9 data-filled:pr-11 [&::-webkit-search-cancel-button]:hidden",
          className,
        )}
        {...props}
      />
      <InputClear
        aria-label={clearLabel}
        className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-lg text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <X aria-hidden className="size-4" />
      </InputClear>
    </InputGroup>
  );
}
