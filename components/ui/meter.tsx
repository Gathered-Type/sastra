"use client"

import type { ComponentProps } from "react"
import {
  Meter as MeterPrimitive,
  MeterIndicator as MeterIndicatorPrimitive,
  MeterLabel,
  MeterTrack as MeterTrackPrimitive,
  MeterValue,
} from "@ui-sdk/react/meter"

import { cn } from "@/lib/utils"

function Meter({
  valueText,
  ...props
}: ComponentProps<typeof MeterPrimitive> & { valueText?: string }) {
  return (
    <MeterPrimitive
      getValueLabel={valueText === undefined ? undefined : () => valueText}
      {...props}
    />
  )
}

function MeterTrack({ className, ...props }: ComponentProps<typeof MeterTrackPrimitive>) {
  return (
    <MeterTrackPrimitive
      className={cn("h-2 overflow-hidden rounded-full bg-muted", className)}
      {...props}
    />
  )
}

function MeterIndicator({ className, ...props }: ComponentProps<typeof MeterIndicatorPrimitive>) {
  return (
    <MeterIndicatorPrimitive
      className={cn(
        "h-full rounded-full bg-primary transition-[width] duration-300 motion-reduce:transition-none",
        className
      )}
      {...props}
    />
  )
}

export { Meter, MeterIndicator, MeterLabel, MeterTrack, MeterValue }
