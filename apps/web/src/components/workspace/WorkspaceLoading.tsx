import { BrandMark } from "../BrandMark";

export function WorkspaceLoading() {
  return (
    <main className="workspace-loading" role="status" aria-live="polite">
      <BrandMark />
      <div>
        <strong>正在打开论文</strong>
        <span>正在加载工作区…</span>
      </div>
    </main>
  );
}
