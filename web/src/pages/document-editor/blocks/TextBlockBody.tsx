import { useState } from "react";
import type { ContentBlock } from "../../../api/types";

export function TextBlockBody({
  block,
  busy,
  onSave,
}: {
  block: ContentBlock;
  busy: boolean;
  onSave: (markdown: string) => void;
}) {
  const [markdown, setMarkdown] = useState((block.latestRevision?.payload as { markdown?: string })?.markdown ?? "");
  return (
    <div className="stack mt-2">
      <textarea className="textarea" value={markdown} onChange={(e) => setMarkdown(e.target.value)} />
      <div>
        <button className="btn btn-primary" disabled={busy} onClick={() => onSave(markdown)}>
          저장
        </button>
      </div>
    </div>
  );
}
