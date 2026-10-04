// 사용: cd server && npm run seed:demo [-- --no-versions]   (서버가 실행 중이어야 한다. 주소는 API_BASE, 기본 http://localhost:3001)
import { createValidationProject, DEMO_USER_PASSWORD, DEMO_USERS, DemoApi } from "../src/demo/validationProject";

const BASE = process.env.API_BASE ?? "http://localhost:3001";
const EMAIL = process.env.DEMO_EMAIL ?? "dev@autodocsgen.local";
const PASSWORD = process.env.DEMO_PASSWORD ?? "dev1234";

async function main() {
  const login = await fetch(`${BASE}/api/v1/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: EMAIL, password: PASSWORD }) });
  if (!login.ok) throw new Error(`로그인 실패(${login.status}). 서버가 실행 중인지, DEMO_EMAIL/DEMO_PASSWORD가 맞는지 확인하세요.`);
  const token = (await login.json()).accessToken as string;
  const call = async (method: string, path: string, body?: unknown, init?: { form?: FormData }) => {
    const res = await fetch(`${BASE}/api/v1${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(init?.form || body === undefined ? {} : { "content-type": "application/json" }) },
      body: init?.form ?? (body === undefined ? undefined : JSON.stringify(body)),
    });
    if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${await res.text()}`);
    return res.status === 204 ? null : res.json();
  };
  const api: DemoApi = {
    get: (p) => call("GET", p),
    post: (p, b) => call("POST", p, b),
    put: (p, b) => call("PUT", p, b),
    delete: (p) => call("DELETE", p),
    upload: (p, filename, data, mime) => {
      const form = new FormData();
      form.append("file", new Blob([new Uint8Array(data)], { type: mime }), filename);
      return call("POST", p, undefined, { form });
    },
  };
  const result = await createValidationProject(api, { confirmVersions: !process.argv.includes("--no-versions"), log: (m) => console.log(m) });
  console.log(`\n완료: ${BASE}/projects/${result.projectId}`);
  console.log(result);
  console.log(`\n데모 사용자(비밀번호 ${DEMO_USER_PASSWORD}, 첫 로그인 뒤 변경 안내):`);
  for (const u of DEMO_USERS) console.log(`  ${u.email}  ${u.name} · ${u.affiliation} ${u.department} ${u.jobTitle}  [${u.role}]`);
}
main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
