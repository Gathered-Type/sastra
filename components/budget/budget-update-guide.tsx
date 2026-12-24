"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { GuidedSteps } from "@/components/guidance/guided-steps";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { updateBudgetLine } from "@/lib/budget/actions";
import { lineAmountCents, sumAmountCents } from "@/lib/budget/compute";
import { useBudgetGuide } from "./use-budget-guide";
import type { BudgetLineDTO } from "./budget-manager";

const units = { words: "word", pages: "page", cover: "cover", project: "project", flat: "unit" };

export function BudgetUpdateGuide({ items, projectId, currency }: {
  items: BudgetLineDTO[];
  projectId: string;
  currency: string;
}) {
  const router = useRouter();
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);
  const [cost, setCost] = useState<BudgetLineDTO>();
  const [quantity, setQuantity] = useState("");
  const [rate, setRate] = useState("");
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const format = new Intl.NumberFormat(undefined, { style: "currency", currency });
  const money = (cents: number) => format.format(cents / 100);
  const total = sumAmountCents(items);
  const newAmount = lineAmountCents(quantity, rate);
  const oldAmount = cost ? sumAmountCents([cost]) : 0;
  const unchanged = Number(rate) === Number(cost?.unitPrice) && Number(quantity) === Number(cost?.quantity);
  const needsSize = cost?.isAutoQuantity && Number(quantity) === 0;
  const validQuantity = /^\d{1,12}(\.\d{0,2})?$/.test(quantity);
  const validRate = /^(\d{1,12}(\.\d{0,4})?|\.\d{1,4})$/.test(rate);
  const valid = validRate && validQuantity && Number.isSafeInteger(Math.round(Number(quantity) * 100) * Math.round(Number(rate) * 10000));
  const stale = cost && !items.some(item => item.id === cost.id && item.updatedAt?.getTime() === cost.updatedAt?.getTime());

  function show() {
    setStep(0);
    setCost(undefined);
    setError("");
    setOpen(true);
  }
  useBudgetGuide("update-budget", show);

  function save() {
    if (!cost?.updatedAt || pending || stale || unchanged || !valid) return;
    const updatedAt = cost.updatedAt;
    setError("");
    start(async () => {
      try {
        const saved = await updateBudgetLine(cost.id, {
          unitPrice: Number(rate),
          ...(cost.isAutoQuantity ? {} : { quantity: Number(quantity) }),
        }, { projectId, updatedAt });
        if (!saved) throw new Error("This cost was removed. Choose another cost.");
        router.refresh();
        setOpen(false);
        toast.success(`Updated ${cost.label} to ${money(newAmount)}.`);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "Could not save this cost. Try again.");
        router.refresh();
      }
    });
  }

  return <>
    <Button ref={trigger} id="update-budget" variant="outline" size="sm" className="scroll-mt-32 pointer-coarse:min-h-11" onClick={show}>
      Update budget
    </Button>
    <Dialog open={open} onOpenChange={value => { if (!pending) setOpen(value); }}>
      <DialogContent finalFocus={trigger} showCloseButton={!pending} className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Update budget</DialogTitle>
          <DialogDescription>Change one cost and check the new total before saving.</DialogDescription>
        </DialogHeader>
        <GuidedSteps current={step} onCurrentChange={setStep} finishing={pending} onFinish={save}
          onSkip={() => setOpen(false)} skipLabel="Cancel" confirmLabel="Changes the reviewed project cost"
          steps={[
            {
              key: "choose", label: "Choose a cost", canContinue: !!cost && !stale,
              content: <div className="space-y-3">
                <h3 className="font-medium">Which cost needs to change?</h3>
                <div className="space-y-1.5">
                  {items.filter(item => !["print_ship", "shipping_handling"].includes(item.category)).map(item => (
                    <Button key={item.id} variant="outline" aria-pressed={cost?.id === item.id && !stale}
                      className="h-auto min-h-11 w-full justify-between gap-3 whitespace-normal py-2 text-left aria-pressed:border-primary aria-pressed:bg-primary/10"
                      disabled={!item.updatedAt}
                      onClick={() => {
                        if (item.id === cost?.id && !stale) return;
                        setCost(item);
                        setQuantity(String(Number(item.quantity)));
                        setRate(String(Number(item.unitPrice)));
                        setError("");
                      }}>
                      <span className="min-w-0 break-words">{item.label}</span>
                      <span className="tabular-nums">{money(sumAmountCents([item]))}</span>
                    </Button>
                  ))}
                </div>
                {items.some(item => ["print_ship", "shipping_handling"].includes(item.category)) ?
                  <p className="text-sm text-muted-foreground">Change printing and shipping under Estimated printing cost.</p> : null}
              </div>,
            },
            {
              key: "amount", label: "New amount", canContinue: valid && !unchanged && !stale,
              content: cost && <div className="space-y-4">
                <h3 className="font-medium">{cost.label}</h3>
                {cost.isAutoQuantity ? <p className="text-sm text-muted-foreground">
                  {cost.unit === "words" || cost.unit === "pages"
                    ? `${Number(quantity).toLocaleString()} ${cost.unit} from the project settings. Change the count in Quotation settings.`
                    : "This cost covers the whole project."}
                  {needsSize && <> <a className="inline-flex min-h-11 items-center text-primary underline" href="#quotation-settings" onClick={() => setOpen(false)}>Enter word or page count</a></>}
                </p> : <div className="space-y-2">
                  <Label htmlFor="guide-quantity">Quantity</Label>
                  <Input id="guide-quantity" inputMode="decimal" value={quantity} aria-invalid={!validQuantity}
                    onChange={event => setQuantity(event.target.value)} />
                </div>}
                <div className="space-y-2">
                  <Label htmlFor="guide-rate">{cost.unit === "flat" && Number(quantity) === 1 ? "Cost" : `Price per ${units[cost.unit]}`} ({currency})</Label>
                  <Input id="guide-rate" inputMode="decimal" value={rate} aria-invalid={!validRate} onChange={event => setRate(event.target.value)} />
                </div>
                <p role="status" className="text-sm tabular-nums">{!validQuantity ? "Enter a quantity with up to two decimal places."
                  : !validRate ? "Enter a price of zero or more with up to four decimal places."
                  : !valid ? "The total is too large. Check the quantity and price."
                  : unchanged ? `Current cost ${money(oldAmount)}. Enter a change to continue.`
                  : needsSize ? "The rate will apply once you enter the word or page count." : `New cost ${money(newAmount)}`}</p>
              </div>,
            },
            {
              key: "review", label: "Review", nextLabel: "Save change", canContinue: !stale && valid && !unchanged,
              content: cost && <div className="space-y-4 text-sm">
                <h3 className="font-medium">{cost.label}</h3>
                <dl className="space-y-2 tabular-nums">
                  {[
                    ...(!cost.isAutoQuantity ? [["Quantity", String(Number(cost.quantity)), quantity]] : []),
                    ["Unit price", String(Number(cost.unitPrice)), rate],
                    ["Cost", money(oldAmount), money(newAmount)],
                    ["Budget total", money(total), money(total - oldAmount + newAmount)],
                  ].map(([label, before, after]) => <div key={label} className="flex flex-wrap justify-between gap-2 border-b pb-2">
                    <dt>{label}</dt><dd>{before} → <strong>{after}</strong></dd>
                  </div>)}
                </dl>
                <p className="text-muted-foreground">Check the partner price after saving. Sent proposals stay the same.</p>
                {error && !stale && <p role="alert" className="text-destructive">{error}</p>}
              </div>,
            },
          ]} />
        {stale && <p role="alert" className="text-sm text-destructive">This cost changed. Go back and select it again to see the latest amount.</p>}
      </DialogContent>
    </Dialog>
  </>;
}
