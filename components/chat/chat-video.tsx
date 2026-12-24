"use client";

import { useCallback, useId, useState } from "react";
import { ArrowUpCircle, Download, Loader2, Video, VideoOff, X } from "lucide-react";
import { Progress } from "@/components/ui/progress";
import { Button } from "@/components/ui/button";
import { FileLink } from "@/components/files/file-link";
import { formatBytes } from "@/lib/format";
import type { ChatVideoQuality } from "@/lib/chat/video";

export type ChatAttachmentProgress = {
  phase: "preparing" | "uploading" | "finishing";
  index: number;
  progress: number | null;
  height?: number;
  kind?: "voice";
};

export function ChatVideoQualityControl({ quality, disabled, onChange }: {
  quality: ChatVideoQuality; disabled: boolean; onChange: (quality: ChatVideoQuality) => void;
}) {
  const id = useId();
  return <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
    <label htmlFor={id} className="font-medium">Video quality</label>
    <select id={id} value={quality} disabled={disabled}
      onChange={event => onChange(event.target.value as ChatVideoQuality)}
      className="min-h-11 max-w-full rounded-lg border bg-background px-2 text-sm focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-60">
      <option value="standard">Standard · smaller file</option>
      <option value="high">Higher quality · clearer text</option>
      <option value="original">Original · up to 50 MB</option>
    </select>
    <p className="basis-full text-muted-foreground">
      {quality === "original" ? "Sends the original MP4 or MOV file. Some devices may need to download it."
        : "Video is made smaller on your device after Send. Keep this tab open."}
    </p>
  </div>;
}

export function ChatFileProgress({ value, files, onCancel }: {
  value: ChatAttachmentProgress;
  files: File[];
  onCancel: () => void;
}) {
  const preparing = value.phase === "preparing";
  const label = preparing ? value.kind === "voice" ? "Preparing voice message" : "Preparing video"
    : value.phase === "uploading" ? "Uploading" : "Finishing upload";
  const position = files.length > 1 ? ` ${value.index + 1} of ${files.length}` : "";
  const percent = value.progress === null ? null : Math.floor(value.progress * 100);
  const fileName = files[value.index].name;
  return (
    <div className="flex min-h-11 items-center gap-2 px-2 py-1 text-xs" data-chat-file-progress={value.phase}>
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {percent === null
            ? <Loader2 aria-hidden className="size-3.5 animate-spin motion-reduce:animate-none" />
            : <ArrowUpCircle aria-hidden className="size-3.5" />}
          <span role="status" className="flex-1 font-medium">
            {label}{position}{position && <span className="sr-only">, {fileName}</span>}
          </span>
          {percent !== null && <span aria-hidden className="tabular-nums">
            {value.height ? `${value.height}p · ` : ""}{percent}%
          </span>}
        </div>
        {percent !== null && <Progress label={`${label} ${fileName}`} value={percent} />}
      </div>
      {preparing && <Button type="button" variant="ghost" size="icon" className="size-11 rounded-full"
        aria-label="Cancel preparation" title="Cancel preparation" onClick={onCancel}><X /></Button>}
    </div>
  );
}

function LocalVideo({ file }: { file: File }) {
  const [failed, setFailed] = useState(false);
  const preview = useCallback((video: HTMLVideoElement | null) => {
    if (!video) return;
    const url = URL.createObjectURL(file);
    video.src = `${url}#t=0.1`;
    return () => URL.revokeObjectURL(url);
  }, [file]);

  return failed ? (
    <div className="grid aspect-video w-full place-items-center bg-muted">
      <Video aria-hidden className="size-8 text-muted-foreground" />
    </div>
  ) : (
    <video ref={preview} muted playsInline preload="metadata" aria-label={file.name}
      onError={() => setFailed(true)} className="aspect-video w-full bg-black object-contain" />
  );
}

export function ChatVideoPlayer({ source, name, sizeBytes }: {
  source: File | string; name: string; sizeBytes: number;
}) {
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const url = typeof source === "string" ? `/api/files/${source}/download` : null;
  return <figure className="w-96 max-w-full overflow-hidden rounded-xl border bg-background text-foreground">
    {typeof source !== "string" ? <LocalVideo file={source} /> : failed ? <div className="flex min-h-36 flex-col items-center justify-center gap-2 px-4 py-5 text-center text-sm">
      <VideoOff aria-hidden className="size-6 text-muted-foreground" />
      <p>This video could not play. Reload it or download a copy.</p>
      <Button type="button" variant="outline" size="sm" className="min-h-11"
        onClick={() => { setAttempt(current => current + 1); setFailed(false); }}>Reload video</Button>
    </div> : (
      // User-uploaded videos may have no caption track; the message can provide a written description.
      <video key={attempt} controls playsInline preload="metadata" aria-label={name} width={384} height={216}
        src={`${url}?inline=1&attempt=${attempt}`} onError={() => setFailed(true)}
        className="aspect-video h-auto max-h-80 w-full bg-black object-contain" />
    )}
    <figcaption className="flex min-h-14 min-w-0 items-center gap-2 px-3 py-1.5">
      <span className="min-w-0 flex-1">
        <span className="block truncate text-xs font-medium" title={name}>{name}</span>
        <span className="block text-[11px] text-muted-foreground">{formatBytes(sizeBytes)}</span>
      </span>
      {!url ? <Video aria-hidden className="mx-3.5 size-4 text-muted-foreground" /> : <FileLink href={url} aria-label={`Download ${name}`}
        className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring">
        <Download aria-hidden className="size-4" />
      </FileLink>}
    </figcaption>
  </figure>;
}
