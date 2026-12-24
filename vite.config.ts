import UnoCSS from 'unocss/vite';
import { defineConfig, type Plugin } from 'vite';

const CLEAN_TOOL_ROUTES = [
  '/compress-image',
  '/crop-image',
  '/resize-image',
  '/convert-image',
  '/merge-pdf',
  '/split-pdf',
  '/reorder-pdf',
  '/pdf-to-images',
  '/pdf-to-markdown',
  '/images-to-pdf',
  '/markdown-to-pdf',
  '/markdown-to-html',
  '/markdown-editor',
  '/html-to-markdown',
  '/privacy',
  '/supported-formats',
  '/help',
] as const;

function rewriteCleanRoute(url: string | undefined): string | undefined {
  if (!url) return url;
  const queryIdx = url.indexOf('?');
  const rawPath = queryIdx >= 0 ? url.slice(0, queryIdx) : url;
  const normalizedPath = rawPath.length > 1 && rawPath.endsWith('/') ? rawPath.slice(0, -1) : rawPath;
  const query = queryIdx >= 0 ? url.slice(queryIdx) : '';

  for (const route of CLEAN_TOOL_ROUTES) {
    if (normalizedPath === route) {
      return `${route}.html${query}`;
    }
  }
  return url;
}

function cleanToolRoutesPlugin(): Plugin {
  const middleware = (
    req: { url?: string },
    _res: unknown,
    next: () => void
  ): void => {
    req.url = rewriteCleanRoute(req.url);
    next();
  };

  return {
    name: 'vite-file-clean-tool-routes',
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
}

export default defineConfig({
  plugins: [UnoCSS(), cleanToolRoutesPlugin()],
  build: {
    outDir: 'dist',
    assetsInlineLimit: 0,
    rollupOptions: {
      input: {
        main: 'index.html',
        compressImage: 'compress-image.html',
        cropImage: 'crop-image.html',
        resizeImage: 'resize-image.html',
        convertImage: 'convert-image.html',
        mergePdf: 'merge-pdf.html',
        splitPdf: 'split-pdf.html',
        reorderPdf: 'reorder-pdf.html',
        pdfToImages: 'pdf-to-images.html',
        pdfToMarkdown: 'pdf-to-markdown.html',
        imagesToPdf: 'images-to-pdf.html',
        markdownToPdf: 'markdown-to-pdf.html',
        markdownToHtml: 'markdown-to-html.html',
        markdownEditor: 'markdown-editor.html',
        htmlToMarkdown: 'html-to-markdown.html',
        privacy: 'privacy.html',
        supportedFormats: 'supported-formats.html',
        help: 'help.html',
        notFound: '404.html',
      },
    },
  },
});
