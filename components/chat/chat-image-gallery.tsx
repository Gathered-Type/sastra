"use client";

import { Component, lazy, Suspense, useCallback, useState, type ReactNode } from "react";
import { ImageOff, Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { chatMessageImages, type ChatImage } from "@/lib/chat/images";
import type { Attachment } from "@/lib/files/queries";
import { cn } from "@/lib/utils";

const ChatImageViewer = lazy(() => import("./chat-image-viewer"));

/**
 * A single image's frame matches the image, so a wide screenshot does not sit
 * in a tall box with empty bands above and below. The frame is at most 40rem
 * wide and 28rem tall (the old fixed 10:7 frame), and very wide or very tall
 * images are limited so a preview never becomes a sliver.
 */
const DEFAULT_RATIO = 10 / 7;
const MIN_RATIO = 0.35;
const MAX_RATIO = 5;
// Ratios seen in this session, so a revisited message reserves the right
// frame immediately instead of resizing after the image loads again.
const knownRatios = new Map<string, number>();

function previewRatio(width: number, height: number): number | null {
  if (!(width > 0) || !(height > 0)) return null;
  return Math.min(MAX_RATIO, Math.max(MIN_RATIO, width / height));
}

type Selection = { images: ChatImage[]; index: number; trigger: HTMLElement };

export function ChatImageGallery({ attachments, localImages }: { attachments: Attachment[]; localImages?: File[] }) {
  const images = chatMessageImages(attachments);
  const previews = localImages?.map((file) => ({ file, name: file.name })) ?? images;
  const [selection, setSelection] = useState<Selection | null>(null);
  const grouped = previews.length > 1;
  const visibleImages = previews.slice(0, 4);

  function closeViewer() {
    const trigger = selection?.trigger;
    setSelection(null);
    // Safari does not always focus a button on pointer click. Always return to
    // the actual invoker, or to the composer if polling removed that message.
    const target = trigger?.isConnected
      ? trigger
      : document.querySelector<HTMLTextAreaElement>("[data-chat-composer] textarea");
    target?.focus({ preventScroll: true });
  }

  return (
    <>
      <div
        role={grouped ? "group" : undefined}
        aria-label={grouped ? `${previews.length} images` : undefined}
        className={cn("max-w-full overflow-hidden rounded-lg", grouped && "grid w-112 grid-cols-2 gap-1")}
      >
        {visibleImages.map((image, index) => (
          <ImagePreview
            key={!grouped ? "single" : "attachmentId" in image ? image.attachmentId : `${image.name}-${index}`}
            image={image}
            grouped={grouped}
            featured={previews.length === 3 && index === 0}
            remaining={index === 3 ? previews.length - visibleImages.length : 0}
            onOpen={(trigger) => setSelection({ images, index, trigger })}
          />
        ))}
      </div>
      {selection ? (
        <ViewerErrorBoundary
          fallback={<ViewerNotice failed image={selection.images[selection.index]} onClose={closeViewer} />}
        >
          <Suspense fallback={<ViewerNotice onClose={closeViewer} />}>
            <ChatImageViewer
              images={selection.images}
              initialIndex={selection.index}
              onClose={closeViewer}
            />
          </Suspense>
        </ViewerErrorBoundary>
      ) : null}
    </>
  );
}

function ImagePreview({
  image,
  grouped,
  featured,
  remaining,
  onOpen,
}: {
  image: ChatImage | { file: File; name: string };
  grouped: boolean;
  featured: boolean;
  remaining: number;
  onOpen: (trigger: HTMLElement) => void;
}) {
  const local = "file" in image ? image.file : null;
  const localPreview = useCallback((img: HTMLImageElement | null) => {
    if (!img || !(local instanceof File)) return;
    const url = URL.createObjectURL(local);
    if (/^blob:/.test(url)) img.src = url;
    return () => URL.revokeObjectURL(url);
  }, [local]);
  const [failedSource, setFailedSource] = useState<string | File | null>(null);
  const source = "fileId" in image ? image.src : image.file;
  const [ratio, setRatio] = useState<number | null>(() =>
    "fileId" in image ? knownRatios.get(image.fileId) ?? null : null);
  const frameRatio = ratio ?? DEFAULT_RATIO;

  const measure = (img: HTMLImageElement | null) => {
    if (!img || grouped || !img.complete) return;
    const next = previewRatio(img.naturalWidth, img.naturalHeight);
    if (!next) return;
    if ("fileId" in image) knownRatios.set(image.fileId, next);
    if (next !== ratio) setRatio(next);
  };

  return (
    <button
      data-message-image=""
      type="button"
      disabled={!!local}
      aria-label={local ? image.name : `View image ${image.name}${remaining ? `, ${remaining} more ${remaining === 1 ? "image" : "images"}` : ""}`}
      aria-haspopup={local ? undefined : "dialog"}
      onClick={(event) => onOpen(event.currentTarget)}
      className={cn(
        "relative block max-w-full min-w-0 cursor-zoom-in disabled:cursor-default overflow-hidden bg-background/80 focus-visible:z-10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
        grouped && "aspect-square w-full",
        featured && "col-span-2 aspect-[2/1]"
      )}
      style={
        grouped
          ? undefined
          : // A fixed width sizes the bubble; max-w-full keeps it inside narrow screens.
            { aspectRatio: frameRatio, width: `min(40rem, calc(28rem * ${frameRatio}))` }
      }
    >
      {failedSource !== source ? (
        // Authenticated private images keep using the protected file route.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          ref={local ? localPreview : measure}
          src={"fileId" in image ? image.src : undefined}
          alt={image.name}
          loading={local ? "eager" : "lazy"}
          decoding="async"
          onLoad={(event) => measure(event.currentTarget)}
          onError={() => setFailedSource(source)}
          className={cn(
            // Reserve a frame before private media loads; once the image's
            // shape is known, the frame takes that shape (remembered for the
            // session). The chat follows the newest message through resizes.
            "absolute inset-0 size-full outline outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10",
            grouped ? "object-cover" : "object-contain"
          )}
        />
      ) : (
        <span className="flex min-h-28 h-full flex-col items-center justify-center gap-2 p-3 text-sm text-foreground">
          <ImageOff aria-hidden className="size-5 shrink-0" />
          <span className="line-clamp-2 max-w-full break-all">{image.name}</span>
          {!local && <span className="text-xs">Open image</span>}
        </span>
      )}
      {remaining > 0 ? <span aria-hidden className="absolute inset-0 flex items-center justify-center bg-black/60 text-2xl font-semibold text-white">+{remaining}</span> : null}
    </button>
  );
}

function ViewerNotice({ failed, image, onClose }: {
  failed?: boolean;
  image?: ChatImage;
  onClose: () => void;
}) {
  return (
    <div
      role={failed ? "alert" : "status"}
      className="fixed inset-x-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-70 mx-auto flex w-fit max-w-[calc(100%-2rem)] flex-wrap items-center gap-3 rounded-xl border bg-popover p-3 text-sm text-popover-foreground shadow-md"
    >
      {!failed ? <Loader2 aria-hidden className="size-4 shrink-0 animate-spin motion-reduce:animate-none" /> : null}
      <span>{failed ? "Couldn't open the viewer. Reload this page or open the original." : "Opening image…"}</span>
      {failed && image ? (
        <Button variant="outline" render={<a href={image.src} target="_blank" rel="noreferrer" />}>
          Open original
        </Button>
      ) : null}
      <Button variant="ghost" onClick={onClose}>{failed ? "Dismiss" : "Cancel"}</Button>
    </div>
  );
}

class ViewerErrorBoundary extends Component<
  { children: ReactNode; fallback: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
