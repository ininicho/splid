// Equal split in whole cents; leftover cents go to the first members listed.
export function split(cents, ids) {
  const base = Math.floor(cents / ids.length);
  return ids.map((id, i) => [id, base + (i < cents % ids.length ? 1 : 0)]);
}

// Net debt for every pair of people. Payments are shares too, so they cancel debt.
export function debts(rows) {
  const net = new Map(); // "low:high" -> cents low owes high
  for (const { payer, member, cents } of rows) {
    if (payer === member) continue;
    const key = `${Math.min(payer, member)}:${Math.max(payer, member)}`;
    net.set(key, (net.get(key) ?? 0) + (member < payer ? cents : -cents));
  }
  return [...net].filter(([, v]) => v !== 0).map(([key, v]) => {
    const [low, high] = key.split(':').map(Number);
    return v > 0 ? { from: low, to: high, cents: v } : { from: high, to: low, cents: -v };
  });
}
