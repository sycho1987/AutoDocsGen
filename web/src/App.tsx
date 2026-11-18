import { BrowserRouter, Navigate, Routes, Route, useParams } from "react-router-dom";
import { AuthProvider } from "./auth/AuthContext";
import { HelpProvider } from "./help/HelpContext";
import { AppShell } from "./components/AppShell";
import { LoginPage } from "./pages/LoginPage";
import { ProjectListPage } from "./pages/ProjectListPage";
import { NewProjectPage } from "./pages/NewProjectPage";
import { ProjectHomePage } from "./pages/ProjectHomePage";
import { DocumentEditorPage } from "./pages/DocumentEditorPage";
import { RequirementsPage } from "./pages/RequirementsPage";
import { UsersPage } from "./pages/UsersPage";
import { AuditLogPage } from "./pages/AuditLogPage";

/** 예전 추적표 주소(/projects/:id/traceability)는 요구사항 화면의 추적표 탭으로 보낸다. */
function TraceabilityRedirect() {
  const { projectId = "" } = useParams<{ projectId: string }>();
  return <Navigate to={`/projects/${encodeURIComponent(projectId)}/requirements?tab=trace`} replace />;
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
       <HelpProvider>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route element={<AppShell />}>
            <Route path="/" element={<ProjectListPage />} />
            <Route path="/admin/users" element={<UsersPage />} />
            <Route path="/admin/audit" element={<AuditLogPage />} />
            <Route path="/projects/new" element={<NewProjectPage />} />
            <Route path="/projects/:projectId" element={<ProjectHomePage />} />
            <Route path="/projects/:projectId/traceability" element={<TraceabilityRedirect />} />
            <Route path="/projects/:projectId/requirements" element={<RequirementsPage />} />
            <Route path="/projects/:projectId/documents/:documentId" element={<DocumentEditorPage />} />
          </Route>
        </Routes>
       </HelpProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
