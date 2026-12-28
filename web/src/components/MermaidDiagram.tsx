import { useEffect, useId, useState } from "react";
import { MERMAID_CONFIG } from "../lib/mermaidConfig";

// Mermaid는 크므로(첫 화면 묶음의 절반 이상) 도식을 처음 그릴 때 불러온다.
let loading: Promise<typeof import("mermaid").default> | null = null;
function loadMermaid() {
  loading ??= import("mermaid").then(({ default: mermaid }) => {
    mermaid.initialize(MERMAID_CONFIG);
    return mermaid;
  });
  return loading;
}

type RenderResult = { source: string; svg?: string; error?: string };

export function MermaidDiagram({ source }: { source: string }) {
  const id = useId().replace(/:/g, "-");
  // 렌더 결과를 어떤 source에 대한 것인지와 함께 저장해, source가 바뀌면 이전 결과는 자동으로 무시된다(effect 안에서 동기 setState 없음).
  const [result, setResult] = useState<RenderResult | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadMermaid()
      .then((mermaid) => mermaid.render(`mermaid-${id}`, source))
      .then(({ svg }) => {
        if (!cancelled) setResult({ source, svg });
      })
      .catch((err) => {
        if (!cancelled) setResult({ source, error: err instanceof Error ? err.message : String(err) });
      });
    return () => {
      cancelled = true;
    };
  }, [source, id]);

  const current = result?.source === source ? result : null;
  if (current?.error) {
    return <div role="alert" className="banner banner-danger">다이어그램을 그리지 못했습니다: {current.error}</div>;
  }
  if (!current?.svg) {
    return <div className="hint">다이어그램 그리는 중...</div>;
  }
  // eslint-disable-next-line react/no-danger
  return <div className="mermaid-diagram" dangerouslySetInnerHTML={{ __html: current.svg }} />;
}
