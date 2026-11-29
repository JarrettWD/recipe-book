export function minutes(m: number | null | undefined): string {
  if (m == null || m <= 0) return "—";
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return r ? `${h} h ${r} min` : `${h} h`;
}

export function ingredientLine(i: { qty: string | null; unit: string | null; item: string; prep: string | null }) {
  const amount = [i.qty, i.unit].filter(Boolean).join(" ");
  return { amount, item: i.item, prep: i.prep };
}
