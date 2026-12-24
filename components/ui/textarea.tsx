import { Textarea as TextareaPrimitive } from "@ui-sdk/react/textarea"

import { cn } from "@/lib/utils"

type TextareaProps = React.ComponentProps<"textarea"> &
  Pick<React.ComponentProps<typeof TextareaPrimitive>, "onValueChange">

function Textarea({
  className,
  value,
  defaultValue,
  onSelect,
  onSubmit,
  ...props
}: TextareaProps) {
  return (
    <TextareaPrimitive
      render={onSelect || onSubmit ? <textarea onSelect={onSelect} onSubmit={onSubmit} /> : undefined}
      value={value === undefined ? undefined : String(value)}
      defaultValue={defaultValue === undefined ? undefined : String(defaultValue)}
      data-slot="textarea"
      className={cn(
        "flex field-sizing-content min-h-16 w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-base transition-[border-color,background-color,box-shadow] duration-150 outline-none placeholder:text-muted-foreground hover:not-disabled:not-focus-visible:not-aria-invalid:border-muted-foreground/50 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:bg-input/50 disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/30 dark:disabled:bg-input/80 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40",
        className
      )}
      {...props}
    />
  )
}

export { Textarea }
