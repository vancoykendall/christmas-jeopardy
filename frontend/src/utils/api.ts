export { api, apiErrorMessage } from "../api/client";

export function formatCurrency(amount: number, currency = "$"): string {
  const n = Math.round(Number(amount) || 0);
  if (n < 0) return `−${currency}${Math.abs(n).toLocaleString()}`;
  return `${currency}${n.toLocaleString()}`;
}
