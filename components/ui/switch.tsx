import { Switch as SwitchPrimitive, SwitchThumb } from "@ui-sdk/react/switch";

import { cn } from "@/lib/utils";

function Switch({ className, ...props }: React.ComponentProps<typeof SwitchPrimitive>) {
  return (
    <SwitchPrimitive
      data-slot="switch"
      className={cn(
        "group/switch relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full bg-muted-foreground/65 p-0.5 outline-none transition-colors duration-150 after:absolute after:inset-x-0 after:-inset-y-2.5 focus-visible:ring-3 focus-visible:ring-ring/50 data-checked:bg-primary data-disabled:cursor-not-allowed data-disabled:opacity-50 focus-visible:duration-0",
        className,
      )}
      {...props}
    >
      <SwitchThumb
        data-slot="switch-thumb"
        className="pointer-events-none block size-5 rounded-full bg-white shadow-sm origin-left transition-transform duration-150 ease-settle data-checked:origin-right data-checked:translate-x-5 group-focus-visible/switch:duration-0 motion-safe:group-active/switch:scale-x-110"
      />
    </SwitchPrimitive>
  );
}

export { Switch };
