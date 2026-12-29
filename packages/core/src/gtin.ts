/**
 * Normalises a barcode to 14 digits, or returns null if it is not a valid GTIN.
 * Store-internal codes (starting 02 or 2 in EAN-13) are rejected because two
 * retailers can use the same internal number for different goods.
 */
export function normaliseGtin(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\s/g, '');
  if (!/^\d+$/.test(digits) || ![8, 12, 13, 14].includes(digits.length)) return null;
  if (!hasValidCheckDigit(digits)) return null;
  if (digits.length === 13 && /^2/.test(digits)) return null;
  if (digits.length === 13 && /^02/.test(digits)) return null;
  if (/^0+$/.test(digits)) return null;
  return digits.padStart(14, '0');
}

function hasValidCheckDigit(digits: string): boolean {
  return checkDigit(digits.slice(0, -1)) === Number(digits.at(-1));
}

export function checkDigit(body: string): number {
  let sum = 0;
  for (let i = 0; i < body.length; i++) {
    const weight = (body.length - i) % 2 === 1 ? 3 : 1;
    sum += Number(body[i]) * weight;
  }
  return (10 - (sum % 10)) % 10;
}
