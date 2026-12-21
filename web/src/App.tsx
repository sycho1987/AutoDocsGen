import { lazy, Suspense, type ComponentType, type ReactNode } from "react";
import { createBrowserRouter, createRoutesFromElements, Outlet, Route, RouterProvider } from "react-router-dom";
import { AuthProvider } from "./auth/AuthContext";
import { HelpProvider } from "./help/HelpContext";
import { UnsavedChangesProvider } from "./components/UnsavedChangesProvider";
import { AppShell } from "./components/AppShell";
import { LoginPage } from "./pages/LoginPage";
import { ProjectListPage } from "./pages/ProjectListPage";

// 첫 화면(로그인·프로젝트 목록) 밖의 화면은 열 때 불러온다(첫 묶음을 줄인다).
function page<K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K) {
  return lazy(() => load().then((m) => ({ default: m[name] })));
}
const NewProjectPage = page(() => import("./pages/NewProjectPage"), "NewProjectPage");
const ProjectHomePage = page(() => import("./pages/ProjectHomePage"), "ProjectHomePage");
const DocumentEditorPage = page(() => import("./pages/DocumentEditorPage"), "DocumentEditorPage");
const RequirementsPage = page(() => import("./pages/RequirementsPage"), "RequirementsPage");
const UsersPage = page(() => import("./pages/UsersPage"), "UsersPage");
const AuditLogPage = page(() => import("./pages/AuditLogPage"), "AuditLogPage");
const LlmSettingsPage = page(() => import("./pages/LlmSettingsPage"), "LlmSettingsPage");

function Lazy({ children }: { children: ReactNode }) {
  return <Suspense fallback={<p role="status" className="hint">화면을 불러오는 중...</p>}>{children}</Suspense>;
}

// 데이터 라우터(createBrowserRouter)를 쓴다: 저장하지 않은 입력이 있을 때 화면 이동을 막는 useBlocker가 이 라우터에서만 동작한다.
function Root() {
  return (
    <AuthProvider>
      <HelpProvider>
        <UnsavedChangesProvider>
          <Outlet />
        </UnsavedChangesProvider>
      </HelpProvider>
    </AuthProvider>
  );
}

const router = createBrowserRouter(
  createRoutesFromElements(
    <Route element={<Root />}>
      <Route path="/login" element={<LoginPage />} />
      <Route element={<AppShell />}>
        <Route path="/" element={<ProjectListPage />} />
        <Route path="/admin/users" element={<Lazy><UsersPage /></Lazy>} />
        <Route path="/admin/audit" element={<Lazy><AuditLogPage /></Lazy>} />
        <Route path="/admin/llm" element={<Lazy><LlmSettingsPage /></Lazy>} />
        <Route path="/projects/new" element={<Lazy><NewProjectPage /></Lazy>} />
        <Route path="/projects/:projectId" element={<Lazy><ProjectHomePage /></Lazy>} />
        <Route path="/projects/:projectId/requirements" element={<Lazy><RequirementsPage /></Lazy>} />
        <Route path="/projects/:projectId/documents/:documentId" element={<Lazy><DocumentEditorPage /></Lazy>} />
      </Route>
    </Route>
  )
);

export default function App() {
  return <RouterProvider router={router} />;
}
