"use client";

import { NodeViewWrapper, type ReactNodeViewProps } from "@tiptap/react";
import { WikiPrivateVideo } from "./wiki-private-video";

export function WikiVideoNodeView({ node }: ReactNodeViewProps) {
  return (
    <NodeViewWrapper as="figure" className="wiki-media-frame" data-wiki-video="" contentEditable={false}>
      <WikiPrivateVideo mediaId={String(node.attrs.mediaId ?? "")} />
      {node.attrs.caption ? <figcaption>{String(node.attrs.caption)}</figcaption> : null}
    </NodeViewWrapper>
  );
}
