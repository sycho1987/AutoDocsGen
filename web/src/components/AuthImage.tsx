import { useEffect, useState } from "react";
import { fetchBlobUrl } from "../api/client";
import { assetApiPath } from "../lib/assets";

// 로그인이 필요한 이미지(업로드 이미지)를 보여 준다. <img src>는 인증 헤더를 보낼 수 없으므로 토큰으로 받아 blob 주소로 표시한다.

export function AuthImage({ assetUrl, alt }: { assetUrl: string; alt: string }) {
  const [state, setState] = useState<{ url: string; src: string | null } | null>(null);
  useEffect(() => {
    let revoked: string | null = null;
    let cancelled = false;
    fetchBlobUrl(assetApiPath(assetUrl))
      .then((src) => {
        if (cancelled) URL.revokeObjectURL(src);
        else {
          revoked = src;
          setState({ url: assetUrl, src });
        }
      })
      .catch(() => !cancelled && setState({ url: assetUrl, src: null }));
    return () => {
      cancelled = true;
      if (revoked) URL.revokeObjectURL(revoked);
    };
  }, [assetUrl]);
  const src = state?.url === assetUrl ? state.src : undefined;
  if (src === undefined) return <span className="hint">이미지를 불러오는 중...</span>;
  if (src === null) return <span className="hint">이미지를 불러오지 못했습니다.</span>;
  return <img src={src} alt={alt} />;
}
