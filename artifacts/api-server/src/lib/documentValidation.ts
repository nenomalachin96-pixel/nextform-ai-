import * as yauzl from "yauzl";

export const DOCUMENT_MIME_BY_EXTENSION: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".pdf": "application/pdf",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".csv": "text/csv",
};

export function expectedDocumentMime(name: string) {
  const extension = name.toLowerCase().slice(name.lastIndexOf("."));
  return DOCUMENT_MIME_BY_EXTENSION[extension];
}

function hasSignature(buffer: Buffer, signature: number[], offset = 0) {
  return buffer.length >= offset + signature.length &&
    signature.every((byte, index) => buffer[offset + index] === byte);
}

function containsOfficeEntries(buffer: Buffer, requiredDocumentPath: string) {
  return new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (valid: boolean) => {
      if (settled) return;
      settled = true;
      resolve(valid);
    };
    yauzl.fromBuffer(buffer, { lazyEntries: true, autoClose: true }, (error, zip) => {
      if (error || !zip) {
        finish(false);
        return;
      }
      let hasContentTypes = false;
      let hasDocument = false;
      let entryCount = 0;
      zip.on("error", () => finish(false));
      zip.on("entry", (entry) => {
        entryCount += 1;
        if (entryCount > 20_000 || (entry.generalPurposeBitFlag & 1) !== 0) {
          finish(false);
          zip.close();
          return;
        }
        if (entry.fileName === "[Content_Types].xml") hasContentTypes = true;
        if (entry.fileName === requiredDocumentPath) hasDocument = true;
        zip.readEntry();
      });
      zip.on("end", () => finish(hasContentTypes && hasDocument));
      zip.readEntry();
    });
  });
}

export async function actualDocumentMime(buffer: Buffer, fileName: string): Promise<string | null> {
  const mimeType = expectedDocumentMime(fileName);
  if (!mimeType || buffer.length === 0) return null;
  if (mimeType === "image/png") {
    return hasSignature(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) ? mimeType : null;
  }
  if (mimeType === "image/jpeg") {
    return hasSignature(buffer, [0xff, 0xd8, 0xff]) ? mimeType : null;
  }
  if (mimeType === "image/webp") {
    return buffer.toString("ascii", 0, 4) === "RIFF" &&
      buffer.toString("ascii", 8, 12) === "WEBP" ? mimeType : null;
  }
  if (mimeType === "application/pdf") {
    return buffer.subarray(0, 1024).includes(Buffer.from("%PDF-")) ? mimeType : null;
  }
  if (mimeType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") {
    return hasSignature(buffer, [0x50, 0x4b, 0x03, 0x04]) &&
      await containsOfficeEntries(buffer, "word/document.xml") ? mimeType : null;
  }
  if (mimeType === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet") {
    return hasSignature(buffer, [0x50, 0x4b, 0x03, 0x04]) &&
      await containsOfficeEntries(buffer, "xl/workbook.xml") ? mimeType : null;
  }
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
    if (text.includes("\0") || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text)) return null;
    return "text/csv";
  } catch {
    return null;
  }
}
