/** True when the page must never be photographed. Unparseable URLs count as sensitive. */
export function isSensitive(url, blocklist) {
  let host;
  try {
    host = new URL(url).hostname;
  } catch {
    return true;
  }
  // The leading dot matters: "notmybank.ma" must not match "mybank.ma".
  return blocklist.some((d) => host === d || host.endsWith('.' + d));
}

/** An address that stands for no page. */
export const isBlank = (url) => /^about:(blank|newtab|home)$/i.test(url || 'about:blank');

/** Only ordinary web pages can be captured or reopened by an extension. */
export function isCapturable(url) {
  return /^https?:\/\//i.test(url ?? '');
}

/** Turns what a person types ("https://www.Bank.com/login", "bank.com") into a bare host, or null. */
export function toDomain(text) {
  const raw = text.trim().replace(/^\*?\./, '');
  if (!raw) return null;
  try {
    const host = new URL(raw.includes('://') ? raw : `https://${raw}`).hostname;
    return host.replace(/^www\./, '') || null;
  } catch {
    return null;
  }
}
