import type {
  BridgeFileAttachmentMeta,
  BridgeFileChunkResponse,
  ExtensionRequest,
  ExtensionResponse,
} from '@gemini-mcp/shared';
import { findComposerContainer, isVisible, sleep } from './dom-utils.js';

export const FILE_CHUNK_BYTES = 4 * 1024 * 1024;

export interface FileUploadResult {
  ok: boolean;
  uploadedFiles: string[];
  error?: string;
}

const ATTACHMENT_PREVIEW_SELECTOR = [
  '[data-test-id*="file-preview" i]',
  '[data-testid*="file-preview" i]',
  '[data-test-id*="uploaded-file" i]',
  '[data-testid*="uploaded-file" i]',
  '[data-test-id*="attachment" i]',
  '[data-testid*="attachment" i]',
  '[data-test-id*="image-preview" i]',
  '[data-testid*="image-preview" i]',
  'uploader-file-preview',
  'file-preview',
  '.file-preview',
  '.attachment-preview',
  '.uploaded-file',
].join(', ');

const UPLOAD_SPINNER_SELECTOR = [
  '[role="progressbar"]',
  '[aria-busy="true"]',
  'mat-progress-spinner',
  'mat-progress-bar',
  '[data-test-id*="upload-progress" i]',
  '[data-testid*="upload-progress" i]',
  '[data-test-id*="uploading" i]',
  '[data-testid*="uploading" i]',
].join(', ');

const UPLOAD_ERROR_SELECTOR = [
  '[role="alert"]',
  '.mat-mdc-snack-bar-label',
  '[data-test-id*="upload-error" i]',
  '[data-testid*="upload-error" i]',
].join(', ');

const UPLOAD_ERROR_TEXT_RE =
  /upload|file|unsupported|too large|limit|failed|无法上传|上传失败|不支持|过大|超出/i;

export function base64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  if (!base64) return new Uint8Array(new ArrayBuffer(0));
  const binary = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function fetchBridgeFiles(
  jobId: string,
  metas: BridgeFileAttachmentMeta[],
  requestProxy: <T>(req: ExtensionRequest) => Promise<ExtensionResponse<T>>,
  onFileProgress?: (index: number, total: number, name: string) => Promise<void> | void,
): Promise<{ ok: true; files: File[] } | { ok: false; error: string }> {
  const files: File[] = [];

  for (let i = 0; i < metas.length; i++) {
    const meta = metas[i];
    await onFileProgress?.(i + 1, metas.length, meta.name);

    const parts: BlobPart[] = [];
    let offset = 0;
    let eof = false;

    while (!eof) {
      const res = await requestProxy<BridgeFileChunkResponse>({
        type: 'BRIDGE_GET_FILE_CHUNK',
        jobId,
        fileId: meta.id,
        offset,
        length: FILE_CHUNK_BYTES,
      });
      if (!res.ok) {
        return { ok: false, error: `拉取附件「${meta.name}」失败：${res.error}` };
      }
      const chunkBytes = base64ToUint8Array(res.data.base64);
      if (chunkBytes.byteLength > 0) {
        parts.push(chunkBytes);
      }
      offset += chunkBytes.byteLength;
      eof = Boolean(res.data.eof) || chunkBytes.byteLength === 0;
    }

    files.push(new File(parts, meta.name, { type: meta.mimeType || 'application/octet-stream' }));
  }

  return { ok: true, files };
}

export function findAttachmentPreviewElements(
  composerRoot: ParentNode | null,
): HTMLElement[] {
  if (!composerRoot) return [];
  const raw = Array.from(
    composerRoot.querySelectorAll<HTMLElement>(ATTACHMENT_PREVIEW_SELECTOR),
  ).filter((el) => isVisible(el) && !el.closest('#gemini-mcp-root'));

  // Deduplicate nested matches by keeping outermost attachment cards.
  return raw.filter((el) => !raw.some((other) => other !== el && other.contains(el)));
}

export function hasVisibleUploadSpinner(composerRoot: ParentNode | null): boolean {
  if (!composerRoot) return false;
  const nodes = composerRoot.querySelectorAll<HTMLElement>(UPLOAD_SPINNER_SELECTOR);
  for (const el of nodes) {
    if (isVisible(el) && !el.closest('#gemini-mcp-root')) {
      return true;
    }
  }
  return false;
}

export function findUploadErrorText(root: ParentNode = document): string | undefined {
  const nodes = root.querySelectorAll<HTMLElement>(UPLOAD_ERROR_SELECTOR);
  for (const el of nodes) {
    if (!isVisible(el) || el.closest('#gemini-mcp-root')) continue;
    const text = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
    if (text && UPLOAD_ERROR_TEXT_RE.test(text)) {
      return text;
    }
  }
  return undefined;
}

export function findMountedFileInput(
  composerRoot: ParentNode | null,
  root: ParentNode = document,
): HTMLInputElement | null {
  const searchIn = (container: ParentNode | null): HTMLInputElement | null => {
    if (!container) return null;
    const inputs = Array.from(container.querySelectorAll<HTMLInputElement>('input[type="file"]'));
    for (const input of inputs) {
      if (input.disabled) continue;
      if (input.closest('#gemini-mcp-root')) continue;
      return input;
    }
    return null;
  };
  return searchIn(composerRoot) ?? searchIn(root);
}

function buildDataTransfer(files: File[]): DataTransfer {
  const dt = new DataTransfer();
  for (const file of files) {
    dt.items.add(file);
  }
  return dt;
}

function dispatchDragDrop(target: HTMLElement, files: File[]): void {
  const dt = buildDataTransfer(files);
  for (const type of ['dragenter', 'dragover', 'drop'] as const) {
    let event: Event;
    try {
      event = new DragEvent(type, {
        bubbles: true,
        cancelable: true,
        dataTransfer: dt,
      });
    } catch {
      event = new Event(type, { bubbles: true, cancelable: true });
    }
    if (!('dataTransfer' in event) || (event as DragEvent).dataTransfer === null) {
      try {
        Object.defineProperty(event, 'dataTransfer', { value: dt });
      } catch {
        // Ignore if non-configurable.
      }
    }
    target.dispatchEvent(event);
  }
}

function dispatchPasteFiles(inputEl: HTMLElement, files: File[]): void {
  const dt = buildDataTransfer(files);
  inputEl.focus();
  let event: Event;
  try {
    event = new ClipboardEvent('paste', {
      bubbles: true,
      cancelable: true,
      clipboardData: dt,
    });
  } catch {
    event = new Event('paste', { bubbles: true, cancelable: true });
  }
  if (!('clipboardData' in event) || (event as ClipboardEvent).clipboardData === null) {
    try {
      Object.defineProperty(event, 'clipboardData', { value: dt });
    } catch {
      // Ignore if non-configurable.
    }
  }
  inputEl.dispatchEvent(event);
}

function composerContainsFileNames(composerRoot: ParentNode | null, names: string[]): boolean {
  if (!composerRoot || names.length === 0) return false;
  const text = (composerRoot.textContent ?? '').toLowerCase();
  return names.some((name) => text.includes(name.toLowerCase()));
}

function countComposerImages(composerRoot: ParentNode | null): number {
  if (!composerRoot) return 0;
  return Array.from(composerRoot.querySelectorAll<HTMLElement>('img, canvas')).filter((el) =>
    isVisible(el),
  ).length;
}

export class GeminiFileUploader {
  hasPendingAttachments(inputEl: HTMLElement | null = null): boolean {
    const composer = findComposerContainer(inputEl);
    return findAttachmentPreviewElements(composer).length > 0;
  }

  async uploadFiles(
    files: File[],
    inputEl: HTMLElement | null,
    timeoutMs = 30000,
  ): Promise<FileUploadResult> {
    if (files.length === 0) {
      return { ok: true, uploadedFiles: [] };
    }
    if (!inputEl) {
      return { ok: false, uploadedFiles: [], error: '未找到输入框，无法上传附件' };
    }

    const composerRoot = findComposerContainer(inputEl) ?? inputEl.parentElement ?? document.body;
    const beforePreviewCount = findAttachmentPreviewElements(composerRoot).length;
    const beforeImgCount = countComposerImages(composerRoot);
    const fileNames = files.map((f) => f.name);

    const hasUploadSignal = (): boolean => {
      if (findAttachmentPreviewElements(composerRoot).length > beforePreviewCount) return true;
      if (countComposerImages(composerRoot) > beforeImgCount) return true;
      if (hasVisibleUploadSpinner(composerRoot)) return true;
      if (composerContainsFileNames(composerRoot, fileNames)) return true;
      return false;
    };

    const waitForSignal = async (waitMs: number): Promise<boolean> => {
      const deadline = Date.now() + waitMs;
      while (Date.now() < deadline) {
        if (hasUploadSignal()) return true;
        if (findUploadErrorText(document)) return true;
        await sleep(120);
      }
      return hasUploadSignal();
    };

    let triggered = false;

    // Strategy 1: Inject into an existing mounted <input type="file"> without calling .click().
    const fileInput = findMountedFileInput(composerRoot, document);
    if (fileInput) {
      try {
        if (fileInput.multiple || files.length === 1) {
          fileInput.files = buildDataTransfer(files).files;
          fileInput.dispatchEvent(new Event('input', { bubbles: true }));
          fileInput.dispatchEvent(new Event('change', { bubbles: true }));
          triggered = await waitForSignal(1200);
        } else {
          for (const single of files) {
            fileInput.files = buildDataTransfer([single]).files;
            fileInput.dispatchEvent(new Event('input', { bubbles: true }));
            fileInput.dispatchEvent(new Event('change', { bubbles: true }));
            await sleep(250);
          }
          triggered = await waitForSignal(1200);
        }
      } catch {
        triggered = false;
      }
    }

    // Strategy 2: Synthetic DragEvent (dragenter -> dragover -> drop) onto composer dropzone.
    if (!triggered) {
      const dropTargets = [
        composerRoot.querySelector<HTMLElement>('[data-test-id*="drop" i], [data-testid*="drop" i]'),
        composerRoot,
        inputEl,
      ].filter((el, idx, arr): el is HTMLElement => Boolean(el) && arr.indexOf(el) === idx);

      for (const target of dropTargets) {
        dispatchDragDrop(target, files);
        if (await waitForSignal(1400)) {
          triggered = true;
          break;
        }
      }
    }

    // Strategy 3: Synthetic ClipboardEvent('paste') on the focused editor.
    if (!triggered) {
      dispatchPasteFiles(inputEl, files);
      triggered = await waitForSignal(1400);
    }

    const immediateError = findUploadErrorText(document);
    if (immediateError) {
      return {
        ok: false,
        uploadedFiles: [],
        error: `附件上传失败：${immediateError}`,
      };
    }

    if (!triggered) {
      return {
        ok: false,
        uploadedFiles: [],
        error: '未能将文件注入 Gemini 输入框，请确认当前页面支持文件上传',
      };
    }

    // Wait for upload progress bars / spinners to finish and attachment preview to settle.
    const uploadDeadline = Date.now() + Math.max(5000, Math.min(timeoutMs, 45000));
    let settledSince = 0;
    while (Date.now() < uploadDeadline) {
      const errText = findUploadErrorText(document);
      if (errText) {
        return {
          ok: false,
          uploadedFiles: [],
          error: `附件上传失败：${errText}`,
        };
      }
      const busy = hasVisibleUploadSpinner(composerRoot);
      if (busy) {
        settledSince = 0;
      } else {
        if (settledSince === 0) settledSince = Date.now();
        if (Date.now() - settledSince >= 500) {
          return { ok: true, uploadedFiles: fileNames };
        }
      }
      await sleep(180);
    }

    if (hasVisibleUploadSpinner(composerRoot)) {
      return {
        ok: false,
        uploadedFiles: [],
        error: '等待附件上传完成超时',
      };
    }
    return { ok: true, uploadedFiles: fileNames };
  }
}
