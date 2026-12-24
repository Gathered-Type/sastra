"use client";

import { Field, FieldLabel } from "@/components/ui/field";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

type Props = {
  label: string;
  value: string;
  placeholder?: string;
  options: { id: string; name: string }[];
  onChange: (value: string) => void;
  triggerId?: string;
  inline?: boolean;
  disabled?: boolean;
};

export function MappingSelect({ label, value, options, onChange, placeholder, triggerId, inline, disabled }: Props) {
  return <Field className={inline ? "grid min-w-0 gap-1.5 @md/mapping:grid-cols-2 @md/mapping:items-center" : "min-w-0 gap-1.5"}>
    <FieldLabel className="break-words">{label}</FieldLabel>
    <Select value={value || null} disabled={disabled} placeholder={placeholder} onValueChange={v => { if (v) onChange(v); }}>
      <SelectTrigger id={triggerId} className="min-h-11 w-full min-w-0 whitespace-normal data-[size=default]:h-auto">
        <SelectValue className="min-w-0 break-words" />
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false}>
        {options.map(option => <SelectItem key={option.id} value={option.id} className="whitespace-normal break-words">{option.name}</SelectItem>)}
      </SelectContent>
    </Select>
  </Field>;
}

// Both the project and template queries return phases in publishing order.
export function publishingStages(phases: Props["options"], mapping: Record<string, string>) {
  const mapped = new Set(Object.values(mapping));
  const last = phases.findLastIndex(p => mapped.has(p.id));
  return [{ id: "manual", name: "Manage manually" }, ...phases.slice(last + 1)];
}
