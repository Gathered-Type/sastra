import { Input as InputPrimitive } from "@ui-sdk/react/input"

import { cn } from "@/lib/utils"

type InputProps = React.ComponentProps<"input"> &
  Pick<React.ComponentProps<typeof InputPrimitive>, "onValueChange">

function Input({ className, value, defaultValue, onSelect, ...props }: InputProps) {
  return (
    <InputPrimitive
      render={onSelect ? <input onSelect={onSelect} /> : undefined}
      value={value === undefined ? undefined : String(value)}
      defaultValue={defaultValue === undefined ? undefined : String(defaultValue)}
      data-slot="input"
      className={cn(
        "h-10 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-base transition-[border-color,background-color,box-shadow] duration-150 outline-none file:inline-flex file:h-6 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground hover:not-disabled:not-focus-visible:not-aria-invalid:border-muted-foreground/50 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/30 dark:disabled:bg-input/80 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40",
        className
      )}
      {...props}
    />
  )
}

export { Input }
