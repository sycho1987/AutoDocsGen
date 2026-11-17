import { BrowserRouter, Routes, Route } from "react-router-dom";
import { AuthProvider } from "./auth/AuthContext";
import { HelpProvider } from "./help/HelpContext";
import { AppShell } from "./components/AppShell";
import { LoginPage } from "./pages/LoginPage";
import { ProjectListPage } from "./pages/ProjectListPage";
import { NewProjectPage } from "./pages/NewProjectPage";
import { ProjectHomePage } from "./pages/ProjectHomePage";
import { DocumentEditorPage } from "./pages/DocumentEditorPage";
import { TraceabilityPage } from "./pages/TraceabilityPage";
import { RequirementsPage } from "./pages/RequirementsPage";
import { UsersPage } from "./pages/UsersPage";
import { AuditLogPage } from "./pages/AuditLogPage";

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
            <Route path="/projects/:projectId/traceability" element={<TraceabilityPage />} />
            <Route path="/projects/:projectId/requirements" element={<RequirementsPage />} />
            <Route path="/projects/:projectId/documents/:documentId" element={<DocumentEditorPage />} />
          </Route>
        </Routes>
       </HelpProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
