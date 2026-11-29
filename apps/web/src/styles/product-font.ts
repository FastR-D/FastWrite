// Load product typography without delaying the application or editor startup.
const href = 'https://cdn.jsdelivr.net/npm/@lobehub/webfont-harmony-sans-sc-mini@1.0.1/css/index.css'
if (typeof document !== 'undefined' && !document.querySelector('link[data-product-font]')) {
  const stylesheet = document.createElement('link')
  stylesheet.rel = 'stylesheet'
  stylesheet.href = href
  stylesheet.crossOrigin = 'anonymous'
  stylesheet.dataset.productFont = 'harmony-sans'
  document.head.append(stylesheet)
}
