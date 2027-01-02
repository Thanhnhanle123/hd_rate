export const stamp = () => new Date().toISOString()
export const today = () =>
  new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10)
export const future = days => new Date(Date.now() + days * 86400000).toISOString()

export const plus = (base, months, days) => {
  const value = new Date(new Date(base).getTime() + 7 * 3600000)
  const day = value.getUTCDate()
  value.setUTCDate(1)
  value.setUTCMonth(value.getUTCMonth() + months)
  const lastDay = new Date(
    Date.UTC(value.getUTCFullYear(), value.getUTCMonth() + 1, 0)
  ).getUTCDate()
  value.setUTCDate(Math.min(day, lastDay) + days)
  return new Date(+value - 7 * 3600000).toISOString()
}
