import { useEffect, useSyncExternalStore, type RefObject } from "react";

// 찾은 글자 강조. 화면의 DOM을 바꾸지 않고(React가 그린 글자 노드를 건드리지 않게) 브라우저의 CSS 강조 기능
// (CSS Custom Highlight, `::highlight(find-hit)`, base.css)으로 칠한다. 이 기능이 없는 브라우저에서는 강조만 빠진다.
// 강조할 글자는 한곳(setFindTerm)에서 정하고, 앱 틀(AppShell)이 본문 영역에 칠한다.
//  - 프로젝트 홈의 찾기 결과로 가면 주소의 ?find=가 정하고, 편집기의 "이 문서에서 찾기"는 직접 정한다.

const HIGHLIGHT = "find-hit";
// 같은 검색어로 다른 결과를 골라도 그 위치로 다시 스크롤하도록, 정할 때마다 번호를 올린다(스냅숏은 "번호\0검색어").
let snapshot = "0\u0000";
let seq = 0;
const listeners = new Set<() => void>();

/** 찾기와 같은 규칙(2~100자)만 칠한다(주소에 한 글자를 넣어 본문 전체를 칠하게 하지 못하게). */
export function setFindTerm(next: string) {
  const term = next.trim().length >= 2 && next.length <= 100 ? next.trim() : "";
  seq += 1;
  snapshot = `${seq}\u0000${term}`;
  listeners.forEach((l) => l());
}

function useFindSnapshot(): string {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => snapshot
  );
}

/** 한 번에 칠하는 곳의 상한 */
const MAX_RANGES = 1000;

function rangesOf(root: HTMLElement, needle: string): Range[] {
  const ranges: Range[] = [];
  const lower = needle.toLowerCase();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = (node.nodeValue ?? "").toLowerCase();
    for (let at = text.indexOf(lower); at >= 0; at = text.indexOf(lower, at + lower.length)) {
      // 소문자로 바꾸면 길이가 달라지는 글자(예: İ)가 있으면 위치가 어긋날 수 있어 범위를 넘으면 건너뛴다.
      const len = node.nodeValue?.length ?? 0;
      if (at + lower.length > len) break;
      const r = document.createRange();
      r.setStart(node, at);
      r.setEnd(node, at + lower.length);
      ranges.push(r);
      if (ranges.length >= MAX_RANGES) return ranges;
    }
  }
  return ranges;
}

/** container 안의 찾은 글자를 칠한다. 내용이 늦게 그려져도 따라가고(MutationObserver), 처음 찾은 곳으로 한 번 스크롤한다. */
export function useFindHighlight(container: RefObject<HTMLElement | null>, ready = true) {
  const snap = useFindSnapshot();
  useEffect(() => {
    const needle = snap.slice(snap.indexOf("\u0000") + 1);
    const root = container.current;
    const registry = typeof CSS !== "undefined" ? (CSS as unknown as { highlights?: Map<string, unknown> }).highlights : undefined;
    if (!root || !registry || typeof Highlight === "undefined") return;
    if (!needle) {
      registry.delete(HIGHLIGHT);
      return;
    }
    let scrolled = false;
    let timer: number | undefined;
    const apply = () => {
      const ranges = rangesOf(root, needle);
      registry.set(HIGHLIGHT, new Highlight(...ranges));
      // 스크롤은 본문 쪽 첫 일치로(찾기 결과 목록·목차 안의 글자는 칠하기만 한다)
      const target = ranges.find((r) => !r.startContainer.parentElement?.closest(".search-results, nav"));
      if (!scrolled && target) {
        scrolled = true;
        target.startContainer.parentElement?.scrollIntoView({ block: "center" });
      }
    };
    apply();
    const observer = new MutationObserver(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(apply, 100);
    });
    observer.observe(root, { subtree: true, childList: true, characterData: true });
    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
      registry.delete(HIGHLIGHT);
    };
    // ready: 본문 영역이 나중에 그려지면(로그인 확인 중에는 없다) 그때 다시 칠한다.
  }, [container, snap, ready]);
}
