// Equal split in whole cents; leftover cents go to the first members listed.
export function split(cents, ids) {
  const base = Math.floor(cents / ids.length);
  return ids.map((id, i) => [id, base + (i < cents % ids.length ? 1 : 0)]);
}

// The fewest transfers that settle everyone. Payments are shares too, so they cancel debt.
export function debts(rows) {
  const net = new Map(); // member -> cents they are owed; negative means they owe
  for (const { payer, member, cents } of rows) {
    net.set(payer, (net.get(payer) ?? 0) + cents);
    net.set(member, (net.get(member) ?? 0) - cents);
  }
  const people = groupOrder([...net].filter(([, v]) => v !== 0));
  const owed = people.filter(([, v]) => v > 0);
  const owing = people.filter(([, v]) => v < 0).map(([id, v]) => [id, -v]);
  const transfers = [];
  while (owing.length) {
    const cents = Math.min(owing[0][1], owed[0][1]);
    transfers.push({ from: owing[0][0], to: owed[0][0], cents });
    for (const side of [owing, owed]) if ((side[0][1] -= cents) === 0) side.shift();
  }
  return transfers;
}

// Each group that settles among itself saves one transfer. This puts such groups next to
// each other, as many as possible, by finding the best order for every subset of people.
function groupOrder(people) {
  // shortcut: above 12 people with a balance the count may not be the lowest, raise if a household gets there (cost doubles per person)
  if (people.length > 12) return people;
  const all = (1 << people.length) - 1; // a subset is a bit mask
  const best = [{ groups: 0, sum: 0 }];
  for (let set = 1; set <= all; set++) {
    people.forEach(([, cents], i) => {
      if (!(set & (1 << i))) return;
      const before = best[set ^ (1 << i)];
      const sum = before.sum + cents;
      const groups = before.groups + (sum === 0 ? 1 : 0);
      if (!best[set] || groups > best[set].groups) best[set] = { groups, sum, last: i };
    });
  }
  const order = [];
  for (let set = all; set; set ^= 1 << best[set].last) order.unshift(people[best[set].last]);
  return order;
}
