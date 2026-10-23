import { useEffect, useMemo, useRef, useState } from "react";
import { Modal } from "./Modal";
import type { HwpPages } from "../lib/rhwp";

// 한글(HWP·HWPX) 파일 미리보기: 한글 프로그램 없이 브라우저에서 쪽을 넘겨 본다(rhwp, WASM은 처음 열 때 불러온다).
// 그린 SVG는 <img>로만 보여 준다(문서에서 온 글이 화면의 스크립트로 해석되지 않게).
export function HwpPreview({ title, load, onClose }: { title: string; load: () => Promise<Uint8Array>; onClose: () => void }) {
  const [pages, setPages] = useState<HwpPages | null>(null);
  const [index, setIndex] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const loadRef = useRef(load);

  useEffect(() => {
    let alive = true;
    let opened: HwpPages | null = null;
    (async () => {
      try {
        const [bytes, { openHwp }] = await Promise.all([loadRef.current(), import("../lib/rhwp")]);
        opened = await openHwp(bytes);
        if (alive) setPages(opened);
        else opened.close();
      } catch (err) {
        if (alive) setError(err instanceof Error && err.message ? `미리보기를 만들지 못했습니다: ${err.message}` : "미리보기를 만들지 못했습니다.");
      }
    })();
    return () => {
      alive = false;
      opened?.close();
    };
  }, []);

  // 쪽 그림은 렌더링 중에 만든다(data: 주소라 따로 해제할 것이 없다).
  const page = useMemo(() => {
    if (!pages) return null;
    try {
      return { url: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(pages.renderPage(index))}`, error: null };
    } catch {
      return { url: null, error: `${index + 1}쪽을 그리지 못했습니다.` };
    }
  }, [pages, index]);

  const last = (pages?.pageCount ?? 1) - 1;
  return (
    <Modal title={title} onClose={onClose} panelStyle={{ width: "min(960px, 94vw)", maxHeight: "94vh", overflowY: "auto" }}>
      <p className="hint mb-3">한글 프로그램 없이 보는 미리보기입니다(rhwp). 글꼴이 없으면 비슷한 글꼴로 그려 줄 나눔이 한글과 조금 다를 수 있습니다.</p>
      {(error ?? page?.error) && (
        <div role="alert" className="banner banner-danger mb-3">
          {error ?? page?.error}
        </div>
      )}
      {!pages && !error && <p role="status">불러오는 중…</p>}
      {pages && (
        <>
          <div className="row gap-3 mb-3" role="group" aria-label="쪽 넘기기">
            <button type="button" className="btn btn-tertiary" disabled={index <= 0} onClick={() => setIndex((i) => Math.max(0, i - 1))}>
              이전 쪽
            </button>
            <span role="status" aria-live="polite">
              {index + 1} / {pages.pageCount}쪽
            </span>
            <button type="button" className="btn btn-tertiary" disabled={index >= last} onClick={() => setIndex((i) => Math.min(last, i + 1))}>
              다음 쪽
            </button>
          </div>
          {page?.url && <img src={page.url} alt={`${title} ${index + 1}쪽`} className="hwp-page" />}
        </>
      )}
    </Modal>
  );
}
