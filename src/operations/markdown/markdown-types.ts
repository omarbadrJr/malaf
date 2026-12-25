export type MarkdownHtmlMode = 'standalone' | 'fragment';

export interface MarkdownToHtmlOptions {
  mode: MarkdownHtmlMode;
  includeStyles: boolean;
  title?: string;
}

export interface MarkdownToHtmlInput {
  markdown: string;
  sourceName?: string;
  options: MarkdownToHtmlOptions;
}

export interface MarkdownToHtmlResult {
  blob: Blob;
  filename: string;
  html: string;
  inputBytes: number;
  outputBytes: number;
  wordCount: number;
}

export type HtmlHeadingStyle = 'atx' | 'setext';
export type HtmlBulletMarker = '-' | '*' | '+';
export type HtmlCodeBlockStyle = 'fenced' | 'indented';

export interface HtmlToMarkdownOptions {
  headingStyle: HtmlHeadingStyle;
  bulletListMarker: HtmlBulletMarker;
  codeBlockStyle: HtmlCodeBlockStyle;
  preserveLinks: boolean;
}

export interface HtmlToMarkdownInput {
  html: string;
  sourceName?: string;
  options: HtmlToMarkdownOptions;
}

export interface HtmlToMarkdownResult {
  blob: Blob;
  filename: string;
  markdown: string;
  inputBytes: number;
  outputBytes: number;
  lineCount: number;
}

export type PdfPageSize = 'a4' | 'letter';
export type PdfMarginPreset = 'narrow' | 'normal' | 'wide';
export type PdfFontScale = 'compact' | 'standard' | 'large';

export interface MarkdownToPdfOptions {
  pageSize: PdfPageSize;
  margins: PdfMarginPreset;
  fontScale: PdfFontScale;
  includePageNumbers: boolean;
  backgroundColor?: string;
  outputFilename?: string;
  title?: string;
}

export interface MarkdownLocalImage {
  bytes: Uint8Array;
}

export interface MarkdownToPdfInput {
  markdown: string;
  sourceName?: string;
  options: MarkdownToPdfOptions;
  localImages?: ReadonlyMap<string, MarkdownLocalImage>;
}

export interface PdfInlineMathImage {
  bytes: Uint8Array;
  widthPt: number;
  heightPt: number;
  valignPt: number;
}

export interface MarkdownToPdfResult {
  blob: Blob;
  filename: string;
  pageCount: number;
  inputBytes: number;
  outputBytes: number;
  substitutedGlyphCount: number;
  skippedExternalImageCount: number;
  skippedLocalImageCount: number;
  mermaidRenderedCount: number;
  mermaidFailedCount: number;
  mathRenderedCount: number;
  mathFailedCount: number;
}

export interface TextStats {
  words: number;
  characters: number;
  lines: number;
  bytes: number;
}

export interface PdfInlineSpan {
  text: string;
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
  strike?: boolean;
  link?: boolean;
  href?: string;
  math?: boolean;
  mathImage?: PdfInlineMathImage;
}

export interface PdfListItemBlock {
  marker: string;
  spans: PdfInlineSpan[];
  children: PdfListItemBlock[];
}

export type PdfBlock =
  | { kind: 'heading'; level: 1 | 2 | 3 | 4 | 5 | 6; spans: PdfInlineSpan[] }
  | { kind: 'paragraph'; spans: PdfInlineSpan[] }
  | { kind: 'code'; language: string; text: string }
  | { kind: 'math'; tex: string; image?: PdfInlineMathImage }
  | { kind: 'blockquote'; spans: PdfInlineSpan[] }
  | { kind: 'list'; ordered: boolean; items: PdfListItemBlock[] }
  | { kind: 'table'; headers: PdfInlineSpan[][]; rows: PdfInlineSpan[][][] }
  | { kind: 'image'; alt: string; src: string }
  | { kind: 'hr' };
