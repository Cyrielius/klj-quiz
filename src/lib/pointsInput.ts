/** Parse a quiz points field using Dutch/Belgian decimal notation. */
export function parsePointsInput(raw: string): number {
  return Number(raw.trim().replace(',', '.'));
}

/** The database stores numeric(8,2); reject invalid, negative, and >2-decimal values. */
const MAX_DATABASE_POINTS = 999999.99; // PostgreSQL numeric(8,2)

export function isValidPointsInput(raw: string): boolean {
  const value = raw.trim();
  if (!/^(?:\d+(?:[.,]\d{1,2})?|[.,]\d{1,2})$/.test(value)) return false;
  const parsed = parsePointsInput(value);
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= MAX_DATABASE_POINTS;
}

/** Use for already-parsed values coming from numeric DB fields or forms. */
export function isValidPointsValue(value: number): boolean {
  return Number.isFinite(value) && value >= 0 && value <= MAX_DATABASE_POINTS && Math.abs(value * 100 - Math.round(value * 100)) < 1e-8;
}
