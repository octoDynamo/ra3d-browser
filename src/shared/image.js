/** Turns a data: URL into a Blob. By hand, because our own connect-src 'none' forbids fetch. */
export const toBlob = (dataUrl) =>
  dataUrl ? new Blob([Uint8Array.fromBase64(dataUrl.slice(dataUrl.indexOf(',') + 1))], { type: 'image/jpeg' }) : null;
