import type { WorkspaceTreeNode } from "@fastwrite/shared";
import { api } from "../api/client";
import { cancelCompiler, compileLatex, subscribeCompilerProgress, type BrowserCompileResult, type CompilerProgress } from "./latexCompiler";

export type WorkspaceCompileResult = BrowserCompileResult & { workspacePaths: string[]; projectVersion: number; mainDocument: string };

export async function compileWorkspace(projectId: string, signal: AbortSignal, onProgress: (progress: CompilerProgress) => void): Promise<WorkspaceCompileResult> {
  const { mainDocument, version: projectVersion } = await api.projects.get(projectId, signal);
  const tree = await api.projects.tree(projectId, signal);
  const files = flattenFiles(tree);
  onProgress({ stage: "workspace", detail: `正在读取 ${files.length} 个工作区文件…` });
  const main = await api.projects.readFile(projectId, mainDocument, signal);
  const additionalFiles: Record<string, string | Uint8Array> = {};

  await Promise.all(files.filter((file) => file.path !== mainDocument).map(async (file) => {
    if (file.kind === "text") {
      const text = await api.projects.readFile(projectId, file.path, signal);
      addCompileFile(additionalFiles, file.path, mainDocument, text.content);
      return;
    }
    const response = await fetch(`/api/projects/${projectId}/asset?path=${encodeURIComponent(file.path)}`, { signal });
    if (!response.ok) throw new Error(`无法读取“${file.path}”进行编译`);
    addCompileFile(additionalFiles, file.path, mainDocument, new Uint8Array(await response.arrayBuffer()));
  }));

  signal.throwIfAborted();
  const unsubscribe = subscribeCompilerProgress(onProgress);
  signal.addEventListener("abort", cancelCompiler, { once: true });
  try {
    onProgress({ stage: "compiler", detail: "正在启动 LaTeX 编译器…" });
    return { ...await compileLatex(main.content, additionalFiles, signal), workspacePaths: files.map((file) => file.path), projectVersion, mainDocument };
  } finally {
    unsubscribe();
    signal.removeEventListener("abort", cancelCompiler);
  }
}

/**
 * Siglum compiles the selected source as its root document. Imported projects
 * often keep that document in a folder (for example `paper/main.tex`) and use
 * paths relative to that folder. Keep the original workspace path for absolute
 * references and add a root alias for files beside the main document.
 */
export function addCompileFile(files: Record<string, string | Uint8Array>, path: string, mainDocument: string, content: string | Uint8Array): void {
  files[path] = content;
  const separator = mainDocument.lastIndexOf("/");
  if (separator < 0) return;
  const mainDirectory = mainDocument.slice(0, separator + 1);
  if (!path.startsWith(mainDirectory)) return;
  const relativePath = path.slice(mainDirectory.length);
  if (relativePath && !(relativePath in files)) files[relativePath] = content;
}

function flattenFiles(nodes: WorkspaceTreeNode[]): Array<Extract<WorkspaceTreeNode, { type: "file" }>> {
  const files: Array<Extract<WorkspaceTreeNode, { type: "file" }>> = [];
  for (const node of nodes) {
    if (node.type === "file") files.push(node);
    else files.push(...flattenFiles(node.children));
  }
  return files;
}
