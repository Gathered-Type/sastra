/**
 * Who an invoice found in a sent email went to: the first To address, with
 * every other To and Cc address kept as copies. Addresses are compared
 * without case and listed once.
 */
export function invoiceEmailRecipients(
  to: readonly string[],
  cc: readonly string[]
): { to: string; cc: string[] } {
  const seen = new Set<string>();
  const unique = [...to, ...cc]
    .map((address) => address.trim())
    .filter((address) => {
      const key = address.toLowerCase();
      if (!address || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  const first = to.map((address) => address.trim()).find(Boolean) ?? unique[0] ?? "";
  return {
    to: first,
    cc: unique.filter((address) => address.toLowerCase() !== first.toLowerCase()),
  };
}
