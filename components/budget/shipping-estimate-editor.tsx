"use client";

import { useId, useState, type ReactNode } from "react";
import { ChevronDown, Truck } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  BOOK_PACKING_ALLOWANCE,
  estimateBookShipping,
  type ShippingEstimateInput,
  type ShippingRates,
  type ShippingSpecs,
} from "@/lib/budget/shipping-estimate";

const fields = [
  { name: "widthMm", label: "Trim width (mm)", type: "number" },
  { name: "heightMm", label: "Trim height (mm)", type: "number" },
  { name: "textPages", label: "Inside pages", type: "number" },
  { name: "copies", label: "Copies to ship", type: "number" },
  { name: "textPaper", label: "Inside paper", type: "text", placeholder: "e.g. 95 gsm uncoated" },
  { name: "coverPaper", label: "Cover paper", type: "text", placeholder: "e.g. 280 gsm coated" },
  { name: "binding", label: "Binding", type: "text", placeholder: "e.g. Hardcover" },
  { name: "packedCbm", label: "Known packed volume (m³)", type: "number", placeholder: "Optional" },
] as const;

export function ShippingEstimateEditor({
  initialSpecs,
  rates,
  currency,
  savedCents,
  pending = false,
  addLabel,
  savedLabel,
  onApply,
  savedAction,
}: {
  initialSpecs: ShippingSpecs;
  rates: ShippingRates;
  currency: string;
  savedCents: number | null;
  pending?: boolean;
  addLabel: string;
  savedLabel: string;
  onApply: (input: ShippingEstimateInput) => void;
  savedAction?: ReactNode;
}) {
  const id = useId();
  const [edits, setEdits] = useState<Partial<Record<keyof ShippingSpecs, string>>>({});
  const displayValue = (name: keyof ShippingSpecs) => edits[name] ?? (initialSpecs[name] || "");
  const packedVolume = displayValue("packedCbm");
  const specs: ShippingSpecs = {
    widthMm: Number(displayValue("widthMm")),
    heightMm: Number(displayValue("heightMm")),
    textPages: Number(displayValue("textPages")),
    copies: Number(displayValue("copies")),
    textPaper: String(displayValue("textPaper")),
    coverPaper: String(displayValue("coverPaper")),
    binding: String(displayValue("binding")),
    packedCbm: packedVolume === "" ? undefined : Number(packedVolume),
  };
  const estimate = estimateBookShipping(specs, rates);
  const matchesCurrency = currency.toUpperCase() === rates.currency;
  const ready = estimate && estimate.totalCents > 0 && matchesCurrency;
  const money = (cents: number) => /^[A-Z]{3}$/.test(rates.currency)
    ? new Intl.NumberFormat(undefined, {
        style: "currency", currency: rates.currency, minimumFractionDigits: 2, maximumFractionDigits: 2,
      }).format(cents / 100)
    : `${rates.currency} ${(cents / 100).toFixed(2)}`;
  const volume = estimate?.volumeCbm.toLocaleString(undefined, { maximumFractionDigits: 6 });

  return (
    <details className="group/shipping rounded-xl border bg-card">
      <summary className="flex min-h-12 cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 rounded-xl px-4 py-3 text-sm [&::-webkit-details-marker]:hidden">
        <Truck aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className="font-semibold">Shipping and handling estimate</span>
        <span className="ml-auto text-muted-foreground tabular-nums">
          {pending ? "Saving…" : ready ? money(estimate.totalCents) : "Review details"}
        </span>
        <ChevronDown aria-hidden className="size-4 shrink-0 text-muted-foreground group-open/shipping:rotate-180" />
      </summary>
      <div className="grid gap-4 border-t px-4 py-4">
        <p className="text-sm text-muted-foreground">Use this estimate when your printer quote leaves out shipping and handling.</p>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {fields.map(({ name, label, type, ...rest }) => (
            <div key={name} className="min-w-0 space-y-1.5">
              <Label htmlFor={`${id}-${name}`} className="text-xs">{label}</Label>
              <Input
                id={`${id}-${name}`}
                type={type}
                className="min-h-10 sm:min-h-0"
                step={type === "number" ? "any" : undefined}
                maxLength={type === "text" ? 300 : undefined}
                placeholder={"placeholder" in rest ? rest.placeholder : undefined}
                value={displayValue(name)}
                onChange={(event) => setEdits({ ...edits, [name]: event.target.value })}
              />
            </div>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">
          {packedVolume ? "The packed volume replaces the book size calculation." : (
            <>Estimated book volume includes {BOOK_PACKING_ALLOWANCE * 100}% for packing. {estimate?.assumedTextWeight ? "Inside paper is assumed to weigh 80 grams per square meter. " : ""}Enter the printer’s packed volume when you have it.</>
          )}
        </p>
        {estimate ? (
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-lg bg-muted/50 px-3 py-2.5 text-sm sm:grid-cols-4">
            <div><dt className="text-xs text-muted-foreground">Packed volume</dt><dd className="tabular-nums">{volume} m³</dd></div>
            <div><dt className="text-xs text-muted-foreground">Freight at {money(Math.round(rates.ratePerCbm * 100))}/m³</dt><dd className="tabular-nums">{money(estimate.freightCents)}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Flat handling fee</dt><dd className="tabular-nums">{money(estimate.handlingCents)}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Estimated total</dt><dd className="font-semibold tabular-nums"><output>{money(estimate.totalCents)}</output></dd></div>
          </dl>
        ) : (
          <p className="text-sm text-muted-foreground">Enter a valid trim size, page count, and copy count, or enter the packed volume.</p>
        )}
        {!matchesCurrency ? <p className="text-sm text-muted-foreground">Shipping defaults use {rates.currency}. Use that currency to include the estimate.</p> : null}
        {estimate?.totalCents === 0 && matchesCurrency ? <p className="text-sm text-muted-foreground">Set a shipping rate or handling fee to add this estimate.</p> : null}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Button
            type="button"
            variant={savedCents === null ? "default" : "outline"}
            size="sm"
            className="min-h-10 sm:min-h-0"
            disabled={!ready || pending}
            onClick={() => {
              if (ready) onApply({ specs, expectedTotalCents: estimate.totalCents });
            }}
          >
            {pending ? "Saving estimate…" : savedCents === null ? addLabel : "Update shipping estimate"}
          </Button>
          <span className="text-xs text-muted-foreground tabular-nums" role="status">
            {pending ? "Saving to budget" : savedCents == null ? "" : `${savedLabel} · ${money(savedCents)}`}
          </span>
          {savedCents != null && !pending ? savedAction : null}
        </div>
      </div>
    </details>
  );
}
