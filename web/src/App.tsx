import { createBrowserRouter, createRoutesFromElements, Outlet, Route, RouterProvider } from "react-router-dom";
import { AuthProvider } from "./auth/AuthContext";
import { HelpProvider } from "./help/HelpContext";
import { UnsavedChangesProvider } from "./components/UnsavedChangesProvider";
import { AppShell } from "./components/AppShell";
import { LoginPage } from "./pages/LoginPage";
import { ProjectListPage } from "./pages/ProjectListPage";
import { NewProjectPage } from "./pages/NewProjectPage";
import { ProjectHomePage } from "./pages/ProjectHomePage";
import { DocumentEditorPage } from "./pages/DocumentEditorPage";
import { RequirementsPage } from "./pages/RequirementsPage";
import { UsersPage } from "./pages/UsersPage";
import { AuditLogPage } from "./pages/AuditLogPage";
import { LlmSettingsPage } from "./pages/LlmSettingsPage";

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
        <Route path="/admin/users" element={<UsersPage />} />
        <Route path="/admin/audit" element={<AuditLogPage />} />
        <Route path="/admin/llm" element={<LlmSettingsPage />} />
        <Route path="/projects/new" element={<NewProjectPage />} />
        <Route path="/projects/:projectId" element={<ProjectHomePage />} />
        <Route path="/projects/:projectId/requirements" element={<RequirementsPage />} />
        <Route path="/projects/:projectId/documents/:documentId" element={<DocumentEditorPage />} />
      </Route>
    </Route>
  )
);

export default function App() {
  return <RouterProvider router={router} />;
}
