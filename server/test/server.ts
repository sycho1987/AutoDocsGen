import http from "http";
import { app } from "../src/app";

// 테스트용 서버: 한 번만 127.0.0.1에 띄워 두고 모든 supertest 요청이 이 서버를 쓴다.
// supertest에 app을 그대로 넘기면 요청마다 임시 서버가 와일드카드(::) 포트로 뜨는데, macOS에서는 같은 번호의 127.0.0.1 전용 포트
// (PDF·도식 렌더링에 쓰는 Chrome의 디버깅 포트)가 있으면 그쪽으로 연결되어 "Chrome이 보낸 빈 404"가 돌아오는 경우가 있었다
// (본문 없는 text/html 404, X-Powered-By 없음). 127.0.0.1 전용으로 한 번 띄우면 OS가 이미 쓰는 포트를 피해 준다.
export const testServer = http.createServer(app).listen(0, "127.0.0.1");
testServer.unref();
