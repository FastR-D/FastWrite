import { statusLabel } from "../../lib/labels";
import { userFacingError } from "../../lib/notifications";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Document, Page, pdfjs } from "react-pdf";
import pdfWorker from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { parseLatexDiagnostics, parseSyncTex, pdfToSource, sourceToPdf, type LatexDiagnostic, type PdfLocation, type SourceLocation, type SyncTexDocument, type WorkspaceTreeNode } from "@fastwrite/shared";
import { Button, Icon, IconButton, Select, TextField, icons } from "../ui";
import { api, ApiClientError } from "../../api/client";
import { fitPdfPageScale, MAX_PDF_SCALE, MIN_PDF_SCALE } from "./pdfScale";
import { compilerLogExcerpt, shouldAutoCompile, type CompileEngine, type CompileFailureContext } from "./compileRepair";
import { compileFeedback } from "./compileFeedback";
import "react-pdf/dist/Page/AnnotationLayer.css";
import "react-pdf/dist/Page/TextLayer.css";

pdfjs.GlobalWorkerOptions.workerSrc = pdfWorker;

export type CompileState = "idle" | "loading" | "compiling" | "success" | "error";
export interface CompileStateReport { state: CompileState; compiledVersion: number | null; renderedPages?: number; failure?: CompileFailureContext; diagnostics: LatexDiagnostic[]; log: string; progress: string }

const COMPILE_ENGINES = [
  { value: "server", label: "服务器" },
  { value: "browser", label: "浏览器 WASM" }
];

interface ServerCompileOutput {
  success: boolean;
  projectVersion: number;
  snapshotId: string;
  pdfBase64?: string;
  syncTexData?: string;
  workspacePaths: string[];
  log: string;
  error?: string;
}

export function PdfPane({ canCompile = true, compileEngine, onCompileEngineChange, projectId, projectVersion, buffersDirty, beforeCompile, mainDocument, tree, sourceLocation, compileRequested, onCompileRequestHandled, onCompileState, onFixWithAgent, onShowProblems, onShowOutput, onSyncToSource }: { canCompile?: boolean; compileEngine: CompileEngine; onCompileEngineChange: (engine: CompileEngine) => void; projectId: string; projectVersion: number; buffersDirty: boolean; beforeCompile: () => Promise<void>; mainDocument: string; tree: WorkspaceTreeNode[]; sourceLocation: SourceLocation | null; compileRequested: boolean; onCompileRequestHandled: () => void; onCompileState: (report: CompileStateReport) => void; onFixWithAgent: (failure: CompileFailureContext) => void; onShowProblems: () => void; onShowOutput: () => void; onSyncToSource: (location: SourceLocation) => void }) {
  const sharedSnapshot = useRef("");
  const compiledVersionRef = useRef<number | null>(null);
  const beforeCompileRef = useRef(beforeCompile);
  beforeCompileRef.current = beforeCompile;
  const paneRef = useRef<HTMLElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const pageRefs = useRef(new Map<number, HTMLDivElement>());
  const abortRef = useRef<AbortController | null>(null);
  const compileRequestStarted = useRef(false);
  const runningRef = useRef(false);
  const pdfUrlRef = useRef<string | null>(null);
  const pageDimensions = useRef(new Map<number, { width: number; height: number }>());
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [pdfError, setPdfError] = useState("");
  const [pageCount, setPageCount] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [scale, setScale] = useState(1);
  const [fitToPanel, setFitToPanel] = useState(true);
  const [state, setState] = useState<CompileState>("idle");
  const [progress, setProgress] = useState("点击编译生成 PDF");
  const [resourcePercent, setResourcePercent] = useState<number | null>(null);
  const [log, setLog] = useState("");
  const [syncTex, setSyncTex] = useState<SyncTexDocument | null>(null);
  const [compiledVersion, setCompiledVersion] = useState<number | null>(null);
  const [lastWasmVersion, setLastWasmVersion] = useState<number | null>(null);
  const [syncHighlight, setSyncHighlight] = useState<PdfLocation | null>(null);
  const [compiledWorkspacePaths, setCompiledWorkspacePaths] = useState<string[]>([]);
  const [fullscreen, setFullscreen] = useState(false);
  const workspacePaths = useMemo(() => compiledWorkspacePaths.length ? compiledWorkspacePaths : flattenWorkspacePaths(tree), [compiledWorkspacePaths, tree]);
  const diagnostics = useMemo(() => parseLatexDiagnostics(log, workspacePaths, mainDocument), [log, mainDocument, workspacePaths]);
  // The WASM compiler can retain failed intermediate passes in its log even when a later pass produces a PDF.
  const visibleDiagnostics = useMemo(() => state === "success" ? diagnostics.filter((diagnostic) => diagnostic.severity !== "error") : diagnostics, [diagnostics, state]);
  const failure = useMemo<CompileFailureContext | undefined>(() => state === "error" ? {
    engine: compileEngine,
    mainDocument,
    summary: progress,
    diagnostics: visibleDiagnostics.map(({ severity, message, path, line }) => ({ severity, message, ...(path ? { path } : {}), ...(line ? { line } : {}) })),
    logExcerpt: compilerLogExcerpt(log || progress)
  } : undefined, [compileEngine, log, mainDocument, progress, state, visibleDiagnostics]);
  const activeSyncTex = !buffersDirty && compiledVersion === projectVersion ? syncTex : null;
  const downloadPdf = useCallback(() => {
    if (!pdfUrl) return;
    const link = document.createElement("a"); link.href = pdfUrl;
    link.download = `${mainDocument.replace(/\.[^/.]+$/, "") || "paper"}.pdf`; link.click();
  }, [mainDocument, pdfUrl]);

  useEffect(() => {
    const updateFullscreen = () => setFullscreen(document.fullscreenElement === paneRef.current);
    document.addEventListener("fullscreenchange", updateFullscreen);
    return () => document.removeEventListener("fullscreenchange", updateFullscreen);
  }, []);


  useEffect(() => () => {
    abortRef.current?.abort();
    runningRef.current = false;
    if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
  }, []);

  const compile = useCallback(async () => {
    if (!canCompile || runningRef.current) return;
    const controller = new AbortController();
    abortRef.current = controller;
    runningRef.current = true;
    setState("loading");
    setProgress("正在准备工作区快照…");
    setResourcePercent(null);
    setLog("");
    setPdfError("");
    if (compileEngine === "browser") setLastWasmVersion(projectVersion);
    try {
      await beforeCompileRef.current();
      controller.signal.throwIfAborted();
      const result = compileEngine === "browser"
        ? await import("../../services/workspaceCompiler").then(({ compileWorkspace }) =>
            compileWorkspace(projectId, controller.signal, ({ detail, percent }) => {
              if (controller.signal.aborted) return;
              setProgress(detail);
              setResourcePercent(percent ?? null);
            }))
        : await compileOnServer(projectId, controller.signal, () => setProgress("编译已加入队列…"));
      controller.signal.throwIfAborted();
      if (compileEngine === "browser") setLastWasmVersion(result.projectVersion);
      setLog(result.log);
      setCompiledWorkspacePaths(result.workspacePaths);
      if (!result.success || !result.pdf) {
        setState("error");
        setProgress(result.error || "编译失败");
        void api.compileResults.record(projectId, { projectVersion: result.projectVersion, status: "error", summary: result.error || "编译失败" }).catch(() => undefined);
        return;
      }
      const nextUrl = URL.createObjectURL(new Blob([new Uint8Array(result.pdf)], { type: "application/pdf" }));
      if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
      pdfUrlRef.current = nextUrl;
      setPdfUrl(nextUrl);
      setPageCount(0);
      pageDimensions.current.clear();
      compiledVersionRef.current = result.projectVersion;
      if ("snapshotId" in result) sharedSnapshot.current = result.snapshotId;
      setCompiledVersion(result.projectVersion);
      const compiledMainDocument = "mainDocument" in result ? result.mainDocument : mainDocument;
      setSyncTex(typeof result.syncTexData === "string" ? parseSyncTex(result.syncTexData, { mainDocument: compiledMainDocument, workspacePaths: result.workspacePaths }) : null);
      const summary = compileEngine === "browser" ? "使用浏览器 WASM 编译成功" : "使用服务器 LaTeX 编译成功";
      await api.compileResults.record(projectId, { projectVersion: result.projectVersion, status: "success", summary }).catch(() => undefined);
      controller.signal.throwIfAborted();
      setState("success");
      setProgress("编译成功");
    } catch (error) {
      if (controller.signal.aborted) return;
      setState("error");
      setProgress(userFacingError(error, "编译失败"));
    } finally {
      if (abortRef.current === controller && !controller.signal.aborted) {
        runningRef.current = false;
        setResourcePercent(null);
      }
    }
  }, [canCompile, compileEngine, mainDocument, projectId, projectVersion]);

  useEffect(() => {
    if (!canCompile || compileEngine !== "browser" || compileRequested || runningRef.current) return;
    if (lastWasmVersion === null) {
      void compile();
      return;
    }
    if (buffersDirty || !shouldAutoCompile(true, lastWasmVersion, projectVersion)) return;
    const timer = window.setTimeout(() => void compile(), 1_200);
    return () => window.clearTimeout(timer);
  }, [canCompile, compileEngine, compileRequested, buffersDirty, compile, lastWasmVersion, projectVersion, state]);

  useEffect(() => {
    if (canCompile && (compileEngine !== "server" || pdfUrlRef.current)) return;
    const controller = new AbortController();
    let running = false;
    const load = async () => {
      if (running || document.visibilityState === "hidden") return;
      running = true;
      const currentCompile = abortRef.current;
      try {
        const result = await api.compiledPreview(projectId, sharedSnapshot.current || undefined, controller.signal);
        if (controller.signal.aborted || (canCompile && (runningRef.current || abortRef.current !== currentCompile))) return;
        if (!result?.pdfBase64) { if (!canCompile && !pdfUrlRef.current) setProgress("等待有编辑权限的成员编译论文"); return; }
        if ((compiledVersionRef.current ?? 0) > result.projectVersion) return;
        const next = URL.createObjectURL(new Blob([new Uint8Array(base64ToBytes(result.pdfBase64))], { type: "application/pdf" }));
        if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
        pdfUrlRef.current = next; sharedSnapshot.current = result.snapshotId; compiledVersionRef.current = result.projectVersion;
        setPdfUrl(next); setPageCount(0); pageDimensions.current.clear(); setCompiledVersion(result.projectVersion);
        setCompiledWorkspacePaths(result.workspacePaths); setLog(result.log);
        setSyncTex(result.syncTexData ? parseSyncTex(result.syncTexData, { mainDocument, workspacePaths: result.workspacePaths }) : null);
        setState("success"); setProgress("项目共享 PDF");
      } catch (error) {
        if (!canCompile && !controller.signal.aborted) {
          if (error instanceof ApiClientError && [401, 403].includes(error.status)) { if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current); pdfUrlRef.current = null; sharedSnapshot.current = ""; compiledVersionRef.current = null; setPdfUrl(null); setCompiledVersion(null); setState("idle"); }
          setProgress(userFacingError(error, "无法加载项目 PDF"));
        }
      }
      finally { running = false; }
    };
    void load();
    const interval = canCompile ? undefined : setInterval(() => { void load(); }, 3_000);
    return () => { controller.abort(); clearInterval(interval); };
  }, [canCompile, compileEngine, projectId, mainDocument]);

  useEffect(() => { onCompileState({ state, compiledVersion, diagnostics: visibleDiagnostics, log, progress, ...(pageCount > 0 ? { renderedPages: pageCount } : {}), ...(failure ? { failure } : {}) }); }, [compiledVersion, failure, log, onCompileState, pageCount, progress, state, visibleDiagnostics]);

  useEffect(() => {
    if (!compileRequested) {
      compileRequestStarted.current = false;
      return;
    }
    if (!canCompile || compileRequestStarted.current) return;
    const timer = window.setTimeout(() => {
      compileRequestStarted.current = true;
      void compile().finally(onCompileRequestHandled);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [canCompile, compile, compileRequested, onCompileRequestHandled]);

  const changeCompileEngine = (value: string) => {
    if ((value !== "server" && value !== "browser") || value === compileEngine) return;
    setLastWasmVersion(null);
    setLog("");
    setState(pdfUrl ? "success" : "idle");
    setProgress(pdfUrl ? "上次编译的 PDF" : "点击编译生成 PDF");
    onCompileEngineChange(value);
  };

  const cancel = () => {
    abortRef.current?.abort();
    runningRef.current = false;
    setState(pdfUrl ? "success" : "idle");
    setProgress("已取消编译");
    setResourcePercent(null);
  };


  const scrollToPage = (page: number) => {
    const safe = Math.max(1, Math.min(pageCount, page));
    pageRefs.current.get(safe)?.scrollIntoView({ behavior: "smooth", block: "start" });
    setCurrentPage(safe);
  };

  const locateSource = () => {
    if (!activeSyncTex || !sourceLocation) return;
    const location = sourceToPdf(activeSyncTex, sourceLocation.path, sourceLocation.line);
    if (!location) {
      setProgress(`未找到对应的 SyncTeX 位置： ${sourceLocation.path}:${sourceLocation.line}。请保存并重新编译，再重试。`);
      return;
    }
    setSyncHighlight(location);
    scrollToPage(location.page);
    window.setTimeout(() => setSyncHighlight((current) => current === location ? null : current), 2400);
  };

  const locatePdfPoint = (event: React.MouseEvent<HTMLDivElement>, page: number) => {
    if (!activeSyncTex) return;
    const canvas = event.currentTarget.querySelector<HTMLCanvasElement>(".react-pdf__Page__canvas");
    const rect = canvas?.getBoundingClientRect();
    const dimensions = pageDimensions.current.get(page);
    if (!rect || !dimensions || !rect.width || !rect.height) return;
    const x = Math.max(0, Math.min(dimensions.width, ((event.clientX - rect.left) / rect.width) * dimensions.width));
    const y = Math.max(0, Math.min(dimensions.height, ((event.clientY - rect.top) / rect.height) * dimensions.height));
    const location = pdfToSource(activeSyncTex, page, x, y);
    if (location) onSyncToSource(location);
    else setProgress(`未找到此位置的源文件，第 ${page}。请保存并重新编译，再重试。`);
  };

  const isRunning = state === "loading" || state === "compiling";
  const applyFitToPanel = useCallback(() => {
    const container = containerRef.current;
    const page = pageDimensions.current.get(1);
    if (!container || !page) return;
    const next = fitPdfPageScale(container.clientWidth, container.clientHeight, page.width, page.height);
    if (next === null) return;
    setScale((current) => Math.abs(current - next) < .002 ? current : next);
  }, []);
  useEffect(() => {
    if (!fitToPanel || !pdfUrl || !containerRef.current) return;
    const observer = new ResizeObserver(() => window.requestAnimationFrame(applyFitToPanel));
    observer.observe(containerRef.current);
    return () => observer.disconnect();
  }, [applyFitToPanel, fitToPanel, pdfUrl]);
  const diagnosticErrors = visibleDiagnostics.filter((diagnostic) => diagnostic.severity === "error").length;
  const diagnosticWarnings = visibleDiagnostics.filter((diagnostic) => diagnostic.severity === "warning").length;
  const diagnosticLabel = diagnosticErrors ? `${diagnosticErrors} 项错误` : diagnosticWarnings ? `${diagnosticWarnings} 项警告` : "编译日志";
  const feedback = compileFeedback({ state, progress, hasPdf: !!pdfUrl, buffersDirty, compiledVersion, projectVersion, previewError: pdfError });
  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void paneRef.current?.requestFullscreen().catch((error: unknown) => setProgress(userFacingError(error, "无法进入 PDF 全屏")));
  };
  return (
    <section ref={paneRef} className="pdf-pane" aria-label="PDF 预览">
      <header className="pdf-toolbar">
        <div className="pdf-toolbar__title"><Icon name={icons.filePdf} /><span>PDF 预览</span></div>
        <div className="pdf-toolbar__controls" aria-label="PDF 操作">
          {pageCount > 0 ? <><TextField id="pdf-current-page" name="pdf-current-page" className="pdf-page-input" aria-label="当前 PDF 页码" value={String(currentPage)} onChange={(value) => scrollToPage(Number(value))} /><span className="pdf-page-count">/ {pageCount}</span><span className="toolbar-separator" /></> : null}
          <IconButton label="缩小" icon={<Icon name={icons.zoomOut} />} disabled={!pdfUrl || scale <= MIN_PDF_SCALE} onClick={() => { setFitToPanel(false); setScale((value) => Math.max(MIN_PDF_SCALE, value - .1)); }} />
          <span className="pdf-toolbar__zoom">{Math.round(scale * 100)}%</span>
          <IconButton label="放大" icon={<Icon name={icons.zoomIn} />} disabled={!pdfUrl || scale >= MAX_PDF_SCALE} onClick={() => { setFitToPanel(false); setScale((value) => Math.min(MAX_PDF_SCALE, value + .1)); }} />
          <span className="toolbar-separator" />
          <IconButton label="适应预览面板" icon={<Icon name={icons.arrowBoth} />} aria-pressed={fitToPanel} disabled={!pdfUrl} onClick={() => { setFitToPanel(true); window.requestAnimationFrame(applyFitToPanel); }} />
          <IconButton label="下载 PDF" icon={<Icon name={icons.cloudDownload} />} disabled={!pdfUrl} onClick={downloadPdf} />
          <IconButton label="在 PDF 中定位编辑器选区" icon={<Icon name={icons.target} />} disabled={!activeSyncTex || !sourceLocation || pageCount === 0} onClick={locateSource} />
          <IconButton label={fullscreen ? "退出 PDF 全屏" : "进入 PDF 全屏"} icon={fullscreen ? <Icon name={icons.screenNormal} /> : <Icon name={icons.screenFull} />} onClick={toggleFullscreen} />
        </div>
      </header>
      <div className={`compile-strip compile-strip--${feedback.tone}`}>
        {resourcePercent !== null ? <div className="compile-strip__meter" role="progressbar" aria-label="编译资源加载" aria-valuemin={0} aria-valuemax={100} aria-valuenow={resourcePercent} style={{ width: `${resourcePercent}%` }} /> : null}
        <span className="compile-strip__summary" role="status" title={feedback.detail}><CompileStatusIcon state={feedback.tone} /><span>{feedback.message}</span></span>
        <div className="compile-strip__actions">
          {canCompile ? <Select className="compile-engine" appearance="toolbar" portal={!fullscreen} aria-label="编译后端" options={COMPILE_ENGINES} value={compileEngine} disabled={isRunning} onChange={changeCompileEngine} /> : null}
          {log || failure ? <Button size="small" variant="secondary" aria-label={diagnosticErrors || diagnosticWarnings || failure ? "查看编译问题" : "查看编译输出"} onClick={diagnosticErrors || diagnosticWarnings || failure ? onShowProblems : onShowOutput}>{diagnosticLabel}</Button> : null}
          {failure ? <Button size="small" variant="ghost" className="compile-fix-agent" aria-label="使用智能助手修复" icon={<Icon name={icons.tools} />} onClick={() => onFixWithAgent(failure)}>助手修复</Button> : null}
          {canCompile ? isRunning ? <Button size="small" variant="ghost" onClick={cancel}>取消</Button> : <Button size="small" variant="secondary" icon={<Icon name={icons.refresh} />} onClick={() => void compile()}>{buffersDirty ? "保存并编译" : pdfUrl ? "重新编译" : "编译"}</Button> : null}
        </div>
      </div>
      <div ref={containerRef} className={`pdf-canvas ${pdfUrl ? "" : "pdf-canvas--empty"}`} role="region" aria-label="PDF 预览" tabIndex={0} onScroll={(event) => {
        const top = event.currentTarget.scrollTop;
        let closest = 1;
        let distance = Number.POSITIVE_INFINITY;
        for (const [page, element] of pageRefs.current) {
          const next = Math.abs(element.offsetTop - top - 12);
          if (next < distance) { distance = next; closest = page; }
        }
        setCurrentPage(closest);
      }}>
        {pdfUrl ? (
          <Document
            file={pdfUrl}
            loading={<PdfLoading label="正在加载 PDF…" />}
            error={<PdfError label={pdfError || "无法显示编译后的 PDF。"} />}
            onLoadSuccess={({ numPages }) => { setPdfError(""); setPageCount(numPages); setCurrentPage(1); }}
            onLoadError={(error) => { const message = userFacingError(error, String(error)); setPdfError(message); setProgress(`PDF 预览失败： ${message}`); setLog((current) => current ? `${current}

PDF 预览错误： ${message}` : `PDF 预览错误： ${message}`); }}
            onSourceError={(error) => { const message = userFacingError(error, String(error)); setPdfError(message); setProgress(`PDF 源文件加载失败： ${message}`); }}
          >
            {Array.from({ length: pageCount }, (_, index) => index + 1).map((page) => (
              <div className="pdf-page" key={page} title={activeSyncTex ? "双击打开源文件" : undefined} onDoubleClick={(event) => locatePdfPoint(event, page)} ref={(element) => { if (element) pageRefs.current.set(page, element); else pageRefs.current.delete(page); }}>
                <Page pageNumber={page} scale={scale} renderTextLayer renderAnnotationLayer onLoadSuccess={(loadedPage) => { const viewport = loadedPage.getViewport({ scale: 1 }); pageDimensions.current.set(page, { width: viewport.width, height: viewport.height }); if (page === 1 && fitToPanel) window.requestAnimationFrame(applyFitToPanel); }} />
                {syncHighlight?.page === page ? <span className="synctex-highlight" style={{ left: syncHighlight.x * scale, top: Math.max(0, syncHighlight.y * scale - 3), width: Math.min(syncHighlight.width * scale, 420), height: syncHighlight.height * scale }} /> : null}
              </div>
            ))}
          </Document>
        ) : (
          <div className="pdf-empty">
            <span className={`pdf-empty__icon ${state === "error" ? "pdf-empty__icon--error" : ""}`}>{state === "error" ? <Icon name={icons.error} /> : <Icon name={icons.filePdf} />}</span>
            <h3>{state === "error" ? "编译失败" : canCompile ? "编译论文" : "共享论文预览"}</h3>
            <p>{state === "error" ? "打开问题面板查看诊断，或使用智能助手协助修复。" : canCompile ? <><code>{mainDocument}</code><br />点击编译，保存源文件并生成论文预览。</> : progress}</p>
            {canCompile ? <Button variant="primary" icon={<Icon name={icons.refresh} />} loading={isRunning} onClick={() => void compile()}>{isRunning ? "正在编译" : "编译 PDF"}</Button> : null}
          </div>
        )}
      </div>
    </section>
  );
}

async function compileOnServer(projectId: string, signal: AbortSignal, onQueued: () => void) {
  const queued = await api.compiler.compileOnServer(projectId, signal);
  signal.throwIfAborted();
  onQueued();
  for (;;) {
    const job = await api.compiler.compileJob(queued.id, signal);
    if (job.status === "completed") {
      const result = job.output as ServerCompileOutput;
      return { ...result, pdf: result.pdfBase64 ? base64ToBytes(result.pdfBase64) : undefined };
    }
    if (job.status === "failed" || job.status === "cancelled") throw new Error(job.error ?? `编译：${statusLabel(job.status)}`);
    await new Promise((resolve) => setTimeout(resolve, 250));
    signal.throwIfAborted();
  }
}

function PdfLoading({ label }: { label: string }) { return <div className="pdf-document-state"><Icon name={icons.refresh} spin /><span>{label}</span></div>; }
function PdfError({ label }: { label: string }) { return <div className="pdf-document-state pdf-document-state--error"><Icon name={icons.error} /><span>{label}</span></div>; }

function CompileStatusIcon({ state }: { state: CompileState | "stale" }) {
  if (state === "error") return <Icon name={icons.error} className="compile-status-icon compile-status-icon--error" aria-label="编译错误" />;
  if (state === "success") return <Icon name={icons.passFilled} className="compile-status-icon" />;
  if (state === "loading" || state === "compiling") return <Icon name={icons.loading} className="compile-status-icon" spin />;
  if (state === "stale") return <Icon name={icons.clockface} className="compile-status-icon" />;
  return <Icon name={icons.filePdf} className="compile-status-icon" />;
}

function flattenWorkspacePaths(nodes: WorkspaceTreeNode[]): string[] {
  return nodes.flatMap((node) => node.type === "file" ? [node.path] : flattenWorkspacePaths(node.children));
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}
