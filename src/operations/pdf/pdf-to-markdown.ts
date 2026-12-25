import { assertNotAborted } from '../image/shared.ts';
import { validateFileType } from '../shared/file-validation.ts';
import { sanitizeDownloadFilename } from '../shared/download.ts';
import type { OperationContext } from '../shared/operation-types.ts';
import { ALLOWED_PDF_EXTS, ALLOWED_PDF_MIMES } from './pdf-math.ts';
import { destroyPdfJsDocument, openPdfJsDocument } from './pdfjs-client.ts';

export interface PdfToMarkdownInput {
  file: File;
}

export interface PdfToMarkdownResult {
  blob: Blob;
  filename: string;
  markdown: string;
  pageCount: number;
  lineCount: number;
  originalBytes: number;
  outputBytes: number;
}

// ---------------------------------------------------------------------------
// Character folding (selective — never blanket NFKC, which flattens x² to x2
// and ℝ to R). Only Mathematical Alphanumeric Symbols (U+1D400–U+1D7FF, the
// Cambria Math encoding Word/PowerPoint embed) fold to ASCII, plus an explicit
// map for glyphs whose ToUnicode is wrong or non-searchable in the source.
// ---------------------------------------------------------------------------

const SYMBOL_MAP: Readonly<Record<string, string>> = {
  '−': '-', // minus sign
  '∗': '*', // asterisk operator
  'ඍ': '∑', // Sinhala letter Word maps ∑ to
  'ŋ': 'η', // eng, Word's eta
  'ቐ': '{',
  '൞': '}',
  '➢': '-',
  '❑': '-',
  '\uf0b7': '-',
  '\uf0a7': '-',
  '\u00a0': ' ',
};

export function foldPdfText(text: string): string {
  let out = '';
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp >= 0x1d400 && cp <= 0x1d7ff) {
      // Math alphanumeric / math Greek: NFKC of this single char is the
      // plain letter/digit/Greek it decorates.
      out += ch.normalize('NFKC');
    } else if (cp >= 0x2080 && cp <= 0x2089) {
      out += `_${String.fromCodePoint(cp - 0x2080 + 0x30)}`;
    } else if (cp >= 0x2090 && cp <= 0x209c) {
      out += `_${'aeoxəhklmnpst'[cp - 0x2090] ?? ch}`;
    } else {
      out += SYMBOL_MAP[ch] ?? ch;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// MathML (embedded by Word as MSFT_MathML / equation-*.xml attachments) →
// LaTeX. Small recursive converter for the presentation-MathML subset Office
// emits; unknown elements degrade to their children's text, never vanish.
// ---------------------------------------------------------------------------

const MO_MAP: Readonly<Record<string, string>> = {
  '≤': '\\le ', '≥': '\\ge ', '≠': '\\ne ', '×': '\\times ', '·': '\\cdot ',
  '∑': '\\sum ', '∏': '\\prod ', '∫': '\\int ', '∞': '\\infty ', '∈': '\\in ',
  '∉': '\\notin ', '∀': '\\forall ', '∃': '\\exists ', '→': '\\to ',
  '←': '\\leftarrow ', '⇒': '\\Rightarrow ', '⇔': '\\Leftrightarrow ',
  'α': '\\alpha ', 'β': '\\beta ', 'γ': '\\gamma ', 'δ': '\\delta ',
  'ε': '\\epsilon ', 'θ': '\\theta ', 'λ': '\\lambda ', 'μ': '\\mu ',
  'π': '\\pi ', 'σ': '\\sigma ', 'τ': '\\tau ', 'φ': '\\phi ',
  'ω': '\\omega ', 'Δ': '\\Delta ', 'Σ': '\\Sigma ', 'Ω': '\\Omega ',
  '∂': '\\partial ', '∇': '\\nabla ', '√': '\\sqrt ', '±': '\\pm ',
  '≈': '\\approx ', '∝': '\\propto ', '−': '-', '∗': '*',
};

function safeFromCodePoint(cp: number, fallback: string): string {
  return Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff
    ? String.fromCodePoint(cp)
    : fallback;
}

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-fA-F]+);/g, (raw, h: string) => safeFromCodePoint(parseInt(h, 16), raw))
    .replace(/&#(\d+);/g, (raw, d: string) => safeFromCodePoint(parseInt(d, 10), raw))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
}

interface MathNode { tag: string; children: MathNode[]; text: string }

function parseMathMl(xml: string): MathNode | null {
  const root: MathNode = { tag: 'root', children: [], text: '' };
  const stack: MathNode[] = [root];
  const re =
    /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<(\/?)([a-zA-Z][\w:.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    const top = stack[stack.length - 1];
    if (!top) break;
    if (m[5] !== undefined) {
      top.text += decodeXmlEntities(m[5]);
    } else if (m[2] !== undefined) {
      if (m[1] === '/') {
        if (stack.length > 1) stack.pop();
      } else {
        const localTag = (m[2].split(':').pop() ?? m[2]).toLowerCase();
        const node: MathNode = { tag: localTag, children: [], text: '' };
        top.children.push(node);
        if (m[4] !== '/') stack.push(node);
      }
    }
  }
  return root.children[0] ?? null;
}

function mathNodeToLatex(node: MathNode): string {
  const kids = node.children.map(mathNodeToLatex);
  const own = foldPdfText(node.text).trim();
  switch (node.tag) {
    case 'math': case 'mrow': case 'mstyle': case 'mpadded': case 'semantics':
      return kids.join('') || own;
    case 'mi': case 'mn': case 'mo': case 'mtext': {
      const t = own || kids.join('');
      return MO_MAP[t] ?? t;
    }
    case 'msub': return `${(kids[0] ?? '').trimEnd()}_{${kids[1] ?? ''}}`;
    case 'msup': return `${(kids[0] ?? '').trimEnd()}^{${kids[1] ?? ''}}`;
    case 'msubsup': return `${(kids[0] ?? '').trimEnd()}_{${kids[1] ?? ''}}^{${kids[2] ?? ''}}`;
    case 'mfrac': return `\\frac{${kids[0] ?? ''}}{${kids[1] ?? ''}}`;
    case 'msqrt': return `\\sqrt{${kids.join('')}}`;
    case 'mroot': return `\\sqrt[${kids[1] ?? ''}]{${kids[0] ?? ''}}`;
    case 'munder': return `${(kids[0] ?? '').trimEnd()}_{${kids[1] ?? ''}}`;
    case 'mover': return `${(kids[0] ?? '').trimEnd()}^{${kids[1] ?? ''}}`;
    case 'munderover': return `${(kids[0] ?? '').trimEnd()}_{${kids[1] ?? ''}}^{${kids[2] ?? ''}}`;
    case 'mfenced': return `(${kids.join(', ')})`;
    case 'mtable': return kids.join(' \\\\ ');
    case 'mtr': return kids.join(' & ');
    case 'mtd': return kids.join('');
    case 'mspace': return ' ';
    case 'annotation': case 'annotation-xml': return '';
    default: return kids.join('') || own;
  }
}

export function mathMlToLatex(xml: string): string {
  const tree = parseMathMl(xml);
  if (!tree) return '';
  return mathNodeToLatex(tree).replace(/\s+/g, ' ').trim();
}

/** Spoken-math alt text (PowerPoint Formula /Alt) → readable inline math. */
export function cleanFormulaAlt(alt: string): string {
  let t = alt.replace(/\r/g, '\n').replace(/[ \t]+/g, ' ');
  t = t
    .replace(/\b(bold|italic)\b ?/g, '')
    .replace(/\bsub(?:\s*,\s*|\s+)((?:(?!\bsub\b)[\s\S])*?)\s*\bend subscript\b/g, '_{$1}')
    .replace(/\bsub(?:\s*,\s*|\s+)([^\s,;)}]+)/g, '_{$1}')
    .replace(/\bend subscript\b/g, '}')
    .replace(/to the ([a-z0-9]+)/g, '^{$1}')
    .replace(/\bplus\b/g, '+')
    .replace(/\bequals\b/g, '=')
    .replace(/\belement of\b/g, '∈')
    .replace(/\bcap ([A-Z])/g, '$1')
    .replace(/\s*,\s*/g, ', ')
    .replace(/,\s*([+=])/g, ' $1')
    .replace(/[ \t]+/g, ' ')
    .replace(/ _\{/g, '_{')
    .replace(/\{ /g, '{')
    .replace(/ \}/g, '}')
    .trim();
  return foldPdfText(t);
}

// ---------------------------------------------------------------------------
// Structure tree: Formula nodes carry inline MathML (Word) and/or alt text
// (Word + PowerPoint). Their marked-content ids match beginMarkedContentProps
// items in getTextContent({ includeMarkedContent: true }).
// ---------------------------------------------------------------------------

export interface PdfFormula {
  latex: string;
  alt: string;
}

export interface PdfStructInfo {
  formulas: Map<string, PdfFormula>;
  roles: Map<string, number>;
}

export function collectStructInfo(tree: unknown): PdfStructInfo {
  const info: PdfStructInfo = { formulas: new Map(), roles: new Map() };
  const collectContentIds = (nodes: readonly unknown[], formula: PdfFormula): void => {
    for (const child of nodes) {
      if (typeof child !== 'object' || child === null) continue;
      const c = child as { type?: unknown; id?: unknown; role?: unknown; children?: unknown };
      if (c.type === 'content' && typeof c.id === 'string') {
        info.formulas.set(c.id, formula);
      } else if (c.role !== 'Formula' && Array.isArray(c.children)) {
        collectContentIds(c.children, formula);
      }
    }
  };
  const walk = (node: unknown): void => {
    if (typeof node !== 'object' || node === null) return;
    const n = node as { role?: unknown; alt?: unknown; mathML?: unknown; children?: unknown };
    if (typeof n.role === 'string') {
      info.roles.set(n.role, (info.roles.get(n.role) ?? 0) + 1);
      if (n.role === 'Formula' && Array.isArray(n.children)) {
        let latex = typeof n.mathML === 'string' ? mathMlToLatex(n.mathML) : '';
        if (!latex.replace(/[{}$_^\\ ]/g, '')) latex = ''; // empty MathML shell → alt fallback
        const alt = typeof n.alt === 'string' ? cleanFormulaAlt(n.alt) : '';
        collectContentIds(n.children, { latex, alt });
      }
    }
    if (Array.isArray(n.children)) n.children.forEach(walk);
  };
  walk(tree);
  return info;
}

// ---------------------------------------------------------------------------
// Position-aware page extraction.
// ---------------------------------------------------------------------------

interface RawItem {
  str?: unknown; hasEOL?: unknown; type?: unknown; id?: unknown; tag?: unknown;
  transform?: unknown; width?: unknown; height?: unknown;
}

interface PlacedItem {
  text: string;
  x: number; y: number; width: number; height: number;
  script: 'sub' | 'super' | null;
  formula: boolean;
}

export interface PdfPageExtraction {
  text: string;
  warnings: string[];
  artifactText: string;
  formulaCount: number;
  mathMlCount: number;
}

function num(v: unknown, fallback = 0): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

export function extractPdfPage(
  items: readonly unknown[],
  struct?: PdfStructInfo,
  imageCount = 0
): PdfPageExtraction {
  const placed: PlacedItem[] = [];
  const warnings: string[] = [];
  let artifactText = '';
  let formulaCount = 0;
  let mathMlCount = 0;

  // Marked-content stack: Artifact (header/footer) is dropped + reported;
  // a Formula id is replaced by its MathML LaTeX / alt, glyphs skipped.
  const stack: Array<{ tag: string; formula: PdfFormula | null }> = [];
  const formulaState = new Map<PdfFormula, { emitted: PlacedItem | null }>();

  // PowerPoint marks whole body text boxes as Artifact; Word marks only the
  // header/footer. Drop artifacts only when they are short (header/footer
  // sized); a long artifact is body content and must be kept.
  let artifactChars = 0;
  {
    const tags: string[] = [];
    for (const raw of items) {
      if (typeof raw !== 'object' || raw === null) continue;
      const it = raw as RawItem;
      if (it.type === 'beginMarkedContent' || it.type === 'beginMarkedContentProps') {
        tags.push(typeof it.tag === 'string' ? it.tag : '');
      } else if (it.type === 'endMarkedContent') tags.pop();
      else if (typeof it.str === 'string' && tags.includes('Artifact')) artifactChars += it.str.length;
    }
  }
  const dropArtifact = artifactChars > 0 && artifactChars <= 160;
  if (artifactChars > 160) {
    warnings.push('Content marked as artifact contained body text and was kept.');
  }

  for (const raw of items) {
    if (typeof raw !== 'object' || raw === null) continue;
    const item = raw as RawItem;
    if (item.type === 'beginMarkedContent' || item.type === 'beginMarkedContentProps') {
      const id = typeof item.id === 'string' ? item.id : null;
      stack.push({
        tag: typeof item.tag === 'string' ? item.tag : '',
        formula: id ? (struct?.formulas.get(id) ?? null) : null,
      });
      continue;
    }
    if (item.type === 'endMarkedContent') {
      stack.pop();
      continue;
    }
    if (typeof item.str !== 'string') continue;

    const inArtifact = stack.some((s) => s.tag === 'Artifact');
    let activeFormula: PdfFormula | null = null;
    for (let i = stack.length - 1; i >= 0; i -= 1) {
      const f = stack[i]?.formula ?? null;
      if (f) {
        activeFormula = f;
        break;
      }
    }
    const transform = Array.isArray(item.transform) ? item.transform : [];
    const x = num(transform[4]);
    const y = num(transform[5]);
    const height = num(item.height) || Math.abs(num(transform[3]));
    const width = num(item.width);

    if (inArtifact && dropArtifact && !activeFormula) {
      artifactText += item.str;
      continue;
    }
    if (activeFormula) {
      const state = formulaState.get(activeFormula);
      if (!state) {
        formulaCount += 1;
        let text = '';
        if (activeFormula.latex) {
          mathMlCount += 1;
          text = `$${activeFormula.latex}$`;
        } else if (activeFormula.alt) {
          text = activeFormula.alt.includes('\n') ? activeFormula.alt : `$${activeFormula.alt}$`;
        } else {
          warnings.push('A formula had no MathML or alt text; its glyphs were extracted as plain text below.');
        }
        if (text) {
          const placedItem: PlacedItem = {
            text,
            x,
            y,
            width,
            height: height || 12,
            script: null,
            formula: true,
          };
          placed.push(placedItem);
          formulaState.set(activeFormula, { emitted: placedItem });
          continue;
        }
        formulaState.set(activeFormula, { emitted: null });
        // Empty formula fallback: fall through so glyph 1 AND glyphs 2..N are extracted.
      } else if (state.emitted) {
        // Remaining glyphs of an emitted formula (same or sibling MCID):
        // expand the emitted item's horizontal span so gap/column detection sees real width.
        const emitted = state.emitted;
        if (
          (width > 0 || item.str.trim() !== '') &&
          Math.abs(y - emitted.y) <= Math.max(24, emitted.height * 2)
        ) {
          const right = Math.max(emitted.x + emitted.width, x + width);
          if (x < emitted.x) emitted.x = x;
          emitted.width = right - emitted.x;
        }
        continue;
      }
      // state.emitted === null → fall through to glyph extraction for glyphs 2..N.
    }
    if (!item.str) continue;
    placed.push({
      text: foldPdfText(item.str.replace(/\u00a0/g, ' ')),
      x, y, width, height: height || 12, script: null, formula: false,
    });
  }

  // Formulas present in the structure tree but never matched to marked
  // content (defensive): append their alt/LaTeX so nothing is silently lost.
  if (struct && struct.formulas.size > 0 && formulaCount === 0) {
    warnings.push('This page has structured formulas that could not be matched to text; equations were extracted as plain glyphs.');
  }

  const text = layoutLines(placed, warnings);

  if (imageCount > 0) {
    warnings.push(
      `This page contains ${imageCount} image${imageCount === 1 ? '' : 's'} that ${imageCount === 1 ? 'was' : 'were'} not converted (tables or diagrams pasted as pictures have no extractable text).`
    );
  }
  if (struct?.roles.has('Table')) {
    warnings.push('This page contains a structured table; check cell order in the output.');
  }
  if (artifactText.trim()) {
    warnings.push(`Removed marked header/footer artifact: "${foldPdfText(artifactText).replace(/\s+/g, ' ').trim()}"`);
  }

  return { text, warnings, artifactText: artifactText.trim(), formulaCount, mathMlCount };
}

function layoutLines(placed: PlacedItem[], warnings: string[]): string {
  if (placed.length === 0) return '';
  const sorted = [...placed].sort((a, b) => b.y - a.y || a.x - b.x);
  interface GroupedLine {
    items: PlacedItem[];
    refY: number;
    refH: number;
  }
  const lines: GroupedLine[] = [];
  for (const item of sorted) {
    const cur = lines[lines.length - 1];
    if (cur) {
      const maxH = Math.max(item.height, cur.refH);
      let tol: number;
      if (cur.refH < 0.82 * item.height) {
        // `cur` started with smaller leading items (e.g. superscript above baseline);
        // allow the taller baseline item below it to join.
        tol = Math.max(2, 0.58 * item.height);
      } else if (item.height < 0.82 * cur.refH) {
        // `item` is smaller and below `cur` (e.g. subscript); keep tighter so
        // the next line's superscript isn't pulled up into this line.
        tol = Math.max(2, 0.42 * cur.refH);
      } else {
        tol = Math.max(2, 0.45 * maxH);
      }
      if (Math.abs(item.y - cur.refY) <= tol) {
        cur.items.push(item);
        if (item.height > cur.refH && cur.refY - item.y > 0.2 * item.height) {
          cur.refY = item.y;
          cur.refH = item.height;
        }
        continue;
      }
    }
    lines.push({ items: [item], refY: item.y, refH: item.height });
  }

  let suspectColumns = 0;
  const outLines: string[] = [];
  let prevY: number | null = null;
  let prevHeight = 12;

  for (const group of lines) {
    const line = group.items;
    line.sort((a, b) => a.x - b.x || a.y - b.y);
    const heightPool = line.filter((i) => !i.formula && /[A-Za-z0-9]/.test(i.text));
    const pool = heightPool.length > 0 ? heightPool : line;
    const weighted = pool
      .map((i) => ({ h: i.height, w: Math.max(1, i.text.trim().length) }))
      .sort((a, b) => a.h - b.h);
    const totalWeight = weighted.reduce((sum, entry) => sum + entry.w, 0);
    const targetWeight = totalWeight * 0.75;
    let accWeight = 0;
    let baseHeight = weighted[weighted.length - 1]?.h ?? 12;
    for (const entry of weighted) {
      accWeight += entry.w;
      if (accWeight > targetWeight) {
        baseHeight = entry.h;
        break;
      }
    }
    const baseItems = pool.filter(
      (i) => i.height >= 0.85 * baseHeight && i.height <= 1.25 * baseHeight
    );
    const baseY =
      baseItems.length > 0
        ? baseItems.reduce((s, i) => s + i.y, 0) / baseItems.length
        : (line[0]?.y ?? 0);

    // Script detection: smaller than the line and offset from its baseline.
    for (const item of line) {
      if (item.formula) continue;
      const dy = item.y - baseY;
      if (item.height < 0.82 * baseHeight && dy < -0.06 * baseHeight) item.script = 'sub';
      else if (item.height < 0.82 * baseHeight && dy > 0.22 * baseHeight) item.script = 'super';
    }

    let text = '';
    let prev: PlacedItem | null = null;
    for (const item of line) {
      let piece = item.text;
      if (item.script && piece.trim()) {
        const t = piece.trim();
        piece = t.length === 1 ? `${item.script === 'sub' ? '_' : '^'}${t}` : `${item.script === 'sub' ? '_' : '^'}{${t}}`;
      }
      if (prev) {
        const gap = item.x - (prev.x + prev.width);
        if (gap > 2.2 * baseHeight) suspectColumns += 1;
        const needsSpace =
          !text.endsWith(' ') && !piece.startsWith(' ') && piece.trim() !== '' &&
          !/^[.,;:!?%)\]}]/.test(piece) && !/[(\[{]$/.test(text) && !(/\d\.$/.test(text) && /^\d/.test(piece)) &&
          (gap > 0.16 * baseHeight ||
            // glued equation→prose boundaries with ~zero gap: "x_1and", "=number"
            ((prev.script !== null || prev.formula) && /^[a-z]{2,}/.test(piece)) ||
            (item.formula && /[A-Za-z0-9)]$/.test(text)) ||
            (/[=+*<>]$/.test(text) && /^[A-Za-z]/.test(piece)));
        if (needsSpace) text += ' ';
      }
      text += piece;
      prev = item;
    }

    text = fixLineArtifacts(text.replace(/[ \t]+/g, ' ').trim());
    if (!text) continue;

    if (prevY !== null && prevY - baseY > 1.9 * Math.max(prevHeight, baseHeight)) {
      outLines.push('');
    }
    outLines.push(text);
    prevY = baseY;
    prevHeight = baseHeight;
  }

  if (suspectColumns >= 4) {
    warnings.push('This page may have multiple columns or a table; reading order was reconstructed by position and may interleave.');
  }
  return outLines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

function fixLineArtifacts(text: string): string {
  let t = text
    .replace(/(\w) _ (\w)/g, '$1 - $2') // minus encoded as underscore
    .replace(/(^|\s)=([A-Za-z]{4,})/g, '$1= $2');
  // Swapped parenthesis ToUnicode: ")or Maximize(" → "(or Maximize)"
  const opens = (t.match(/\(/g) ?? []).length;
  const closes = (t.match(/\)/g) ?? []).length;
  if (opens > 0 && opens === closes) {
    t = t.replace(/(^|\s)\)([A-Za-z][^()]*)\((?=\s|[.,;:!?]|$)/g, '$1($2)');
  }
  return t;
}

/** Back-compat: plain positioned extraction without structure info. */
export function extractPdfPageText(items: readonly unknown[]): string {
  const hasPositions = items.some(
    (i) => typeof i === 'object' && i !== null && Array.isArray((i as RawItem).transform)
  );
  if (hasPositions) return extractPdfPage(items).text;
  // Legacy synthetic items (str/hasEOL only): keep stream-order behaviour.
  const lines: string[] = [];
  let current = '';
  for (const raw of items) {
    if (typeof raw !== 'object' || raw === null) continue;
    const item = raw as RawItem;
    if (typeof item.str !== 'string') continue;
    current += foldPdfText(item.str.replace(/\u00a0/g, ' '));
    if (item.hasEOL === true) {
      lines.push(current.trimEnd());
      current = '';
    }
  }
  if (current) lines.push(current.trimEnd());
  return lines.join('\n').trim();
}

export function buildPdfMarkdown(
  pageTexts: readonly string[],
  pageWarnings?: readonly (readonly string[])[],
  footerWarnings?: readonly string[]
): string {
  const sections = pageTexts.flatMap((pageText, index) => {
    const text = pageText.trim();
    const warnings = pageWarnings?.[index] ?? [];
    if (!text && warnings.length === 0) return [];
    const parts: string[] = [];
    if (text) parts.push(text);
    if (warnings.length > 0) parts.push(`> ⚠ ${warnings.join('\n> ⚠ ')}`);
    return [`## Page ${index + 1}\n\n${parts.join('\n\n')}`];
  });
  if (sections.length === 0) return '';
  if (footerWarnings && footerWarnings.length > 0) {
    sections.push(`> ⚠ ${footerWarnings.join('\n> ⚠ ')}`);
  }
  return `${sections.join('\n\n')}\n`;
}

export function buildPdfMarkdownFilename(sourceName: string): string {
  const baseName = sourceName.replace(/\.pdf$/i, '').trim() || 'document';
  return `${sanitizeDownloadFilename(baseName, 'document')}.md`;
}

export async function convertPdfToMarkdown(
  input: PdfToMarkdownInput,
  ctx: OperationContext
): Promise<PdfToMarkdownResult> {
  assertNotAborted(ctx.signal);
  const typeCheck = validateFileType(input.file, ALLOWED_PDF_MIMES, ALLOWED_PDF_EXTS);
  if (!typeCheck.ok) throw new Error(typeCheck.message);

  ctx.reportProgress({ ratio: null, label: 'Extracting PDF text…' });
  const bytes = new Uint8Array(await input.file.arrayBuffer());
  assertNotAborted(ctx.signal);

  const pdfDoc = await openPdfJsDocument(bytes);
  try {
    if (!Number.isInteger(pdfDoc.numPages) || pdfDoc.numPages < 1) {
      throw new Error('This PDF has no pages to convert.');
    }

    const { OPS } = await import('pdfjs-dist');
    const imageOps = new Set<number>([OPS.paintImageXObject, OPS.paintInlineImageXObject]);

    const pageTexts: string[] = [];
    const pageWarnings: string[][] = [];
    const warningKindCounts = new Map<string, number>();
    let suppressedWarnings = 0;

    for (let pageNumber = 1; pageNumber <= pdfDoc.numPages; pageNumber += 1) {
      assertNotAborted(ctx.signal);
      const page = await pdfDoc.getPage(pageNumber);
      try {
        const [content, tree, ops] = await Promise.all([
          page.getTextContent({ includeMarkedContent: true }),
          page.getStructTree().catch(() => null),
          page.getOperatorList().catch(() => null),
        ]);
        assertNotAborted(ctx.signal);
        // Image XObject paint ops (pdf.js OPS: paintImageXObject=85,
        // paintInlineImageXObject=86, paintImageMaskXObject=83 in 6.x —
        // count via fnArray against the exported constants when present).
        let imageCount = 0;
        if (ops) {
          for (const fn of ops.fnArray) {
            if (imageOps.has(fn)) imageCount += 1;
          }
        }
        const struct = tree ? collectStructInfo(tree) : undefined;
        const result = extractPdfPage(content.items, struct, imageCount);
        pageTexts.push(result.text);
        // Cap repeated identical warnings (121-slide decks repeat the same
        // artifact/image note every page); first 3 occurrences stay inline.
        pageWarnings.push(result.warnings.filter((w) => {
          const kind = w.replace(/\d+/g, '#');
          const seen = warningKindCounts.get(kind) ?? 0;
          warningKindCounts.set(kind, seen + 1);
          if (seen < 3) return true;
          suppressedWarnings += 1;
          return false;
        }));
      } finally {
        page.cleanup();
      }
      ctx.reportProgress({
        ratio: pageNumber / pdfDoc.numPages,
        label: `Extracting page ${pageNumber} of ${pdfDoc.numPages}…`,
      });
    }

    const footerWarnings =
      suppressedWarnings > 0
        ? [
            `${suppressedWarnings} repeated warning${suppressedWarnings === 1 ? '' : 's'} on later pages were omitted.`,
          ]
        : undefined;
    const markdown = buildPdfMarkdown(pageTexts, pageWarnings, footerWarnings);
    if (!pageTexts.some((t) => t.trim())) {
      throw new Error(
        'This PDF has no selectable text. Scanned pages are images and need text recognition (OCR) in a PDF app before conversion.'
      );
    }

    const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
    const lineCount = markdown.trimEnd().split(/\r?\n/).length;
    ctx.reportProgress({ ratio: 1, label: 'Ready' });
    return {
      blob,
      filename: buildPdfMarkdownFilename(input.file.name),
      markdown,
      pageCount: pdfDoc.numPages,
      lineCount,
      originalBytes: input.file.size,
      outputBytes: blob.size,
    };
  } finally {
    await destroyPdfJsDocument(pdfDoc);
  }
}
