import { defineConfig, presetWind3 } from 'unocss';

export default defineConfig({
  presets: [presetWind3()],
  content: {
    pipeline: {
      include: [/\.(html|ts)$/],
    },
  },
  theme: {
    colors: {
      ground: 'var(--bg-ground)',
      surface: 'var(--bg-surface)',
      recessed: 'var(--bg-recessed)',
      borderSubtle: 'var(--border-subtle)',
      borderStrong: 'var(--border-strong)',
      ink: 'var(--text-primary)',
      muted: 'var(--text-muted)',
      brand: 'var(--brand-primary)',
      brandHover: 'var(--brand-primary-hover)',
      brandInk: 'var(--brand-primary-ink)',
      brandSoft: 'var(--brand-soft)',
      pdf: 'var(--cat-pdf)',
      pdfBg: 'var(--cat-pdf-bg)',
      image: 'var(--cat-image)',
      imageBg: 'var(--cat-image-bg)',
      markdown: 'var(--cat-markdown)',
      markdownBg: 'var(--cat-markdown-bg)',
      success: 'var(--status-success)',
      successBg: 'var(--status-success-bg)',
      warning: 'var(--status-warning)',
      warningBg: 'var(--status-warning-bg)',
      error: 'var(--status-error)',
      errorBg: 'var(--status-error-bg)',
      stickerMint: 'var(--sticker-mint)',
      stickerMarigold: 'var(--sticker-marigold)',
      stickerInk: 'var(--sticker-ink)',
    },
    fontFamily: {
      display: '"Bricolage Grotesque Variable", "Bricolage Fallback", system-ui, -apple-system, sans-serif',
      sans: '"Figtree Variable", system-ui, -apple-system, sans-serif',
      mono: '"JetBrains Mono Variable", ui-monospace, SFMono-Regular, monospace',
    },
  },
});
