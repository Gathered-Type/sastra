import { Skeleton } from "@/components/ui/skeleton";

export default function SettingsLoading() {
  return (
    <div role="status" aria-busy="true" aria-label="Loading settings section">
      <div aria-hidden="true" className="max-w-3xl space-y-4">
        <Skeleton className="h-6 w-36 motion-reduce:animate-none" />
        <Skeleton className="h-4 w-72 max-w-full motion-reduce:animate-none" />
        <Skeleton className="h-32 w-full rounded-xl motion-reduce:animate-none" />
        <Skeleton className="h-32 w-full rounded-xl motion-reduce:animate-none" />
      </div>
    </div>
  );
}
