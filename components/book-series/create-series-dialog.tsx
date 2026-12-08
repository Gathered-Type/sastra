"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createBookSeries } from "@/lib/book-series/actions";

export function CreateSeriesDialog({ project, secondary = false }: { project?: { id: string; title: string }; secondary?: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [requestId, setRequestId] = useState("");
  const [error, setError] = useState("");
  const [pending, startTransition] = useTransition();

  return <Dialog open={open} onOpenChange={next => { if (!pending) setOpen(next); }}>
    <DialogTrigger render={<Button variant={secondary ? "outline" : "default"} />}><Plus className="size-4" />Create series</DialogTrigger>
    <DialogContent showCloseButton={!pending}>
      <DialogHeader>
        <DialogTitle>Create book series</DialogTitle>
        <DialogDescription>{project ? `${project.title} will be added to this series.` : "Raise funds for several book projects together."}</DialogDescription>
      </DialogHeader>
      <form className="grid gap-4" onSubmit={event => {
        event.preventDefault();
        if (pending) return;
        setError("");
        const key = requestId || crypto.randomUUID();
        setRequestId(key);
        startTransition(async () => {
          try {
            const result = await createBookSeries({ requestId: key, name, projectId: project?.id });
            if (result.error || !result.seriesId) {
              setError(result.error ?? "Could not create the series. Try again.");
              return;
            }
            setOpen(false);
            toast.success("Book series created.");
            router.push(`/book-series/${result.seriesId}`);
          } catch {
            setError("Could not create the series. Try again.");
          }
        });
      }}>
        <div className="grid gap-2">
          <Label htmlFor="new-series-name">Series name</Label>
          <Input id="new-series-name" value={name} required maxLength={160} onChange={event => setName(event.target.value)} disabled={pending} />
        </div>
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={pending} onClick={() => setOpen(false)}>Cancel</Button>
          <Button type="submit" disabled={pending || !name.trim()}>{pending ? "Creating series…" : "Create series"}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}
