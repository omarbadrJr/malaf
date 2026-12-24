export type OperationId =
  | 'image-compress'
  | 'image-convert'
  | 'image-resize'
  | 'image-crop'
  | 'image-rotate'
  | 'image-flip'
  | 'pdf-merge'
  | 'pdf-split'
  | 'pdf-reorder'
  | 'pdf-delete-pages'
  | 'pdf-rotate'
  | 'pdf-to-images'
  | 'pdf-to-markdown'
  | 'images-to-pdf'
  | 'markdown-to-pdf'
  | 'markdown-to-html'
  | 'html-to-markdown'
  | 'archive-zip';

export type OperationState =
  | 'idle'
  | 'preparing'
  | 'processing'
  | 'finalizing'
  | 'success'
  | 'error'
  | 'cancelled';

export interface OperationProgress {
  ratio: number | null;
  label: string;
  detail?: string;
}

export interface OperationSnapshot<TResult = unknown> {
  state: OperationState;
  progress: OperationProgress;
  result?: TResult;
  error?: string;
}

export interface OperationContext {
  signal: AbortSignal;
  reportProgress: (progress: OperationProgress) => void;
}

export type OperationRunner<TInput, TResult> = (
  input: TInput,
  ctx: OperationContext
) => Promise<TResult>;
