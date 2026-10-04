// 예전에 저장된 /uploads/... 경로도 같은 이미지 API(/assets/...)로 바꿔 요청한다.
export const assetApiPath = (assetUrl: string): string => `/assets/${assetUrl.split("/").pop() ?? ""}`;
