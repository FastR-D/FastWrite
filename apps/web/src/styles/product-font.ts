function loadFont(name: string, href: string) {
  if (document.querySelector(`link[data-product-font="${name}"]`)) return;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.media = "print";
  link.href = href;
  link.crossOrigin = "anonymous";
  link.dataset.productFont = name;
  link.addEventListener("load", () => { link.media = "all"; }, { once: true });
  link.addEventListener("error", () => link.remove(), { once: true });
  document.head.append(link);
}

export const loadProductFont = () => loadFont("harmony-sans", "https://cdn.jsdelivr.net/npm/@lobehub/webfont-harmony-sans-sc-mini@1.0.1/css/index.css");
export const loadWorkspaceFont = () => loadFont("noto-sans-sc", "https://cdn.jsdelivr.net/npm/@fontsource-variable/noto-sans-sc@5.3.1/wght.css");
