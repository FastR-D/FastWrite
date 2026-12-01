import { startActivityTracking } from "./lib/activity-tracker";
import { lazy, Suspense, useEffect, useState } from "react";
import { FASTWRITE_SAVE_EVENT, isSaveShortcut } from "./lib/keyboard";
import { FastCASRegistrationDialog } from "./components/FastCASRegistrationDialog";
import { api } from "./api/client";
import { WorkbenchNotifications } from "./components/workbench/WorkbenchNotifications";
import { WorkspaceLoading } from "./components/workspace/WorkspaceLoading";
import { loadProductFont } from "./styles/product-font";

const ProjectsPage = lazy(() => import("./pages/ProjectsPage").then((module) => ({ default: module.ProjectsPage })));
const WorkspacePage = lazy(() => import("./pages/WorkspacePage").then((module) => ({ default: module.WorkspacePage })));
const GalleryPage = lazy(() => import("./pages/GalleryPage").then((module) => ({ default: module.GalleryPage })));
const SharedReviewPage = lazy(() => import("./pages/SharedReviewPage").then((module) => ({ default: module.SharedReviewPage })));
const AccessRequestPage = lazy(() => import("./pages/AccessRequestPage").then((module) => ({ default: module.AccessRequestPage })));
const AdminPage = lazy(() => import("./pages/AdminPage").then((module) => ({ default: module.AdminPage })));

function routeFromLocation(): { name: "admin" } | { name: "projects" } | { name: "gallery" } | { name: "workspace"; projectId: string } | { name: "shared"; token: string } | { name: "access-request"; projectId: string } {
  if (/^\/projects\/?$/.test(window.location.pathname)) {
    window.history.replaceState(window.history.state, "", `/panel${window.location.search}${window.location.hash}`);
  }
  if (window.location.pathname === "/admin") return { name: "admin" };
  if (window.location.pathname === "/components") return { name: "gallery" };
  const shared = window.location.pathname.match(/^\/shared\/([^/]+)\/?$/);
  if (shared?.[1]) return { name: "shared", token: decodeURIComponent(shared[1]) };
  const accessRequest = window.location.pathname.match(/^\/request-access\/([^/]+)\/?$/);
  if (accessRequest?.[1]) return { name: "access-request", projectId: decodeURIComponent(accessRequest[1]) };
  const match = window.location.pathname.match(/^\/projects\/([^/]+)\/?$/);
  if (match?.[1]) return { name: "workspace", projectId: decodeURIComponent(match[1]) };
  return { name: "projects" };
}

export function App() {
  const [route, setRoute] = useState(routeFromLocation);
  useEffect(() => {
    if (route.name !== "workspace") return loadProductFont();
  }, [route.name]);
  useEffect(() => startActivityTracking({
    context: () => { const identity = localStorage.getItem("fastwrite.session-token"); return identity ? {identity,module:location.pathname.startsWith('/projects/')?'editor':'portal'} : null; },
    report: async delta => { const token = localStorage.getItem("fastwrite.session-token"); if (token) await fetch('/api/telemetry/activity',{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify(delta),keepalive:true}); },
  }), []);
  const [authenticationReady, setAuthenticationReady] = useState(() => {
    const parameters = new URLSearchParams(window.location.search);
    return import.meta.env.VITE_FASTWRITE_DEVELOPMENT_ADMIN !== "true" && !["oidc", "cas", "fastcas"].some((provider) => parameters.get(provider) === "complete");
  });
  useEffect(() => {
    const parameters = new URLSearchParams(window.location.search);
    if (import.meta.env.VITE_FASTWRITE_DEVELOPMENT_ADMIN === "true") {
      void fetch("/api/auth/dev-session", { method: "POST" }).then(async response => {
        if (!response.ok) throw new Error("开发管理员登录失败");
        const session = await response.json() as { token: string };
        localStorage.setItem("fastwrite.session-token", session.token);
      }).catch(error => console.error(error)).finally(() => setAuthenticationReady(true));
      return;
    }
    if (parameters.get("oidc") !== "complete" && parameters.get("cas") !== "complete" && parameters.get("fastcas") !== "complete") return;
    void api.auth.refresh().then((session) => {
      localStorage.setItem("fastwrite.session-token", session.token);
      window.history.replaceState(null, "", `${window.location.pathname}${window.location.hash}`);
      window.dispatchEvent(new PopStateEvent("popstate"));
    }).catch(() => window.history.replaceState(null, "", `${window.location.pathname}${window.location.hash}`))
      .finally(() => setAuthenticationReady(true));
  }, []);
  useEffect(() => {
    const update = () => setRoute(routeFromLocation());
    window.addEventListener("popstate", update);
    return () => window.removeEventListener("popstate", update);
  }, []);
  useEffect(() => {
    const save = (event: KeyboardEvent) => {
      if (!isSaveShortcut(event)) return;
      event.preventDefault();
      event.stopPropagation();
      const dialog = event.target instanceof Element ? event.target.closest('[role="dialog"]') : null;
      if (dialog) {
        const command = dialog.querySelector<HTMLButtonElement>("button[data-save-command]");
        if (command && !command.disabled) command.click();
        return;
      }
      window.dispatchEvent(new Event(FASTWRITE_SAVE_EVENT));
    };
    window.addEventListener("keydown", save, { capture: true });
    return () => window.removeEventListener("keydown", save, { capture: true });
  }, []);
  if (!authenticationReady) return <main className="app-loading" aria-live="polite">正在完成登录…</main>;
  const page = route.name === "admin" ? <AdminPage /> : route.name === "workspace" ? <WorkspacePage key={route.projectId} projectId={route.projectId} /> : route.name === "shared" ? <SharedReviewPage token={route.token} /> : route.name === "access-request" ? <AccessRequestPage projectId={route.projectId} /> : route.name === "gallery" ? <GalleryPage /> : <ProjectsPage />;
  return <><Suspense fallback={route.name === "workspace" ? <WorkspaceLoading /> : <main className="app-loading" aria-live="polite">正在加载 FastWrite…</main>}>{page}</Suspense><FastCASRegistrationDialog /><WorkbenchNotifications /></>;
}
