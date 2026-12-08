"use client";

import { Combobox } from "@/components/ui/combobox";
import { Input } from "@/components/ui/input";

export type PickerOption = {
  id: string;
  label: string;
  detail?: string | null;
  disabled?: boolean;
};

export function SearchablePicker<Option extends PickerOption>({
  options, value, onChange, id, label, describedBy, placeholder, empty, disabled,
}: {
  options: Option[];
  value: Option | null;
  onChange: (option: Option | null) => void;
  id?: string;
  label: string;
  describedBy?: string;
  placeholder: string;
  empty: string;
  disabled?: boolean;
}) {
  return (
    <Combobox
      options={options}
      value={value}
      disabled={disabled}
      getLabel={option => option.label}
      onValueChange={onChange}
      empty={empty}
      inputProps={{
        id,
        "aria-label": label,
        "aria-describedby": describedBy,
        placeholder,
        render: <Input className="min-h-11 pr-11" />,
      }}
      triggerLabel={`Show options for ${label}`}
      triggerClassName="rounded-r-lg"
      contentClassName="overscroll-contain"
      optionClassName="py-2"
      renderOption={option => (
        <span className="min-w-0 wrap-anywhere">
          <span className="block">{option.label}</span>
          {option.detail ? <span className="block text-xs text-muted-foreground">{option.detail}</span> : null}
        </span>
      )}
    />
  );
}
