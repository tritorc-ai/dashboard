/**
 * Pulls every email address out of pasted text, so "Jane Doe <jane@x.com>; bob@y.com" (Outlook, Gmail, Excel)
 * or "mailto:" links all work. Returns them lower-cased and de-duplicated.
 */
export function extractEmails(text: string): string[] {
  const found = text.match(/[a-z0-9._%+'-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/gi) ?? [];
  return [...new Set(found.map((e) => e.replace(/^mailto:/i, "").replace(/^'+|'+$/g, "").toLowerCase()))];
}
