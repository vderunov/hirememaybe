// Ukrainian plural: 1 вакансія, 2 вакансії, 5 вакансій. Forms: [one, few, many].
export function plural(n: number, [one, few, many]: [string, string, string]) {
  const d = n % 10
  const dd = n % 100
  if (d === 1 && dd !== 11) return one
  if (d >= 2 && d <= 4 && (dd < 12 || dd > 14)) return few
  return many
}
