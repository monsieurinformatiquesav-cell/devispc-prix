import { gunzipSync, unzipSync } from "fflate";

export interface ExtractedFile {
  name: string;
  data: Uint8Array;
}

const isGzip = (b: Uint8Array) => b.length > 2 && b[0] === 0x1f && b[1] === 0x8b;
const isZip = (b: Uint8Array) => b.length > 3 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;
const isPdf = (b: Uint8Array) => b.length > 4 && String.fromCharCode(...b.subarray(0, 5)) === "%PDF-";

/**
 * Amazon Business livre les factures PDF compressées deux fois (zip puis gzip).
 * Cette fonction défait les couches présentes, dans n'importe quel ordre, et renvoie les PDF trouvés.
 */
export function extractPdfs(data: Uint8Array, fallbackName = "facture.pdf"): ExtractedFile[] {
  let current = data;
  for (let i = 0; i < 4 && isGzip(current); i++) current = gunzipSync(current);

  if (isPdf(current)) return [{ name: fallbackName, data: current }];

  if (isZip(current)) {
    const entries = unzipSync(current);
    const out: ExtractedFile[] = [];
    for (const [name, content] of Object.entries(entries)) {
      if (name.endsWith("/")) continue;
      out.push(...extractPdfs(content, name.split("/").pop() || fallbackName));
    }
    return out;
  }
  return [];
}
