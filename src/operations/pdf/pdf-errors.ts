export const ENCRYPTED_PDF_MESSAGE =
  "This PDF is password-protected, and Malaf can't open protected files. Remove the password in your PDF app, then try again.";

export const UNREADABLE_PDF_MESSAGE =
  "This file couldn't be read. It may be damaged or not really a PDF file. Try exporting it again.";

export class PdfRenderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PdfRenderError';
  }
}

export function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === 'AbortError') ||
    (error instanceof Error && error.name === 'AbortError')
  );
}

export function classifyPdfError(error: unknown): Error {
  if (isAbortError(error)) {
    return error instanceof Error ? error : new DOMException('Operation cancelled.', 'AbortError');
  }

  if (error instanceof PdfRenderError) {
    return error;
  }

  const name = error instanceof Error ? error.name : '';
  const message = error instanceof Error ? error.message : String(error ?? '');

  if (/encrypt|password/i.test(name) || /encrypt|password/i.test(message)) {
    return new Error(ENCRYPTED_PDF_MESSAGE);
  }

  if (
    /InvalidPDF|MissingPDF|FormatError/i.test(name) ||
    /Failed to parse PDF|No PDF header|Invalid PDF|XRef|startxref|trailer|UnexpectedEOF|header/i.test(
      message
    )
  ) {
    return new Error(UNREADABLE_PDF_MESSAGE);
  }

  if (message === ENCRYPTED_PDF_MESSAGE || message === UNREADABLE_PDF_MESSAGE) {
    return new Error(message);
  }

  return new Error(UNREADABLE_PDF_MESSAGE);
}
