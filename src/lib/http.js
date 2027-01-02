export const fail = (status, message) => Object.assign(Error(message), { status })

export const check = (ok, message = 'Dữ liệu không hợp lệ') => {
  if (!ok) throw fail(400, message)
}

export const text = (value, max = 100, required = false) => {
  check(
    typeof value === 'string' &&
      value.length <= max &&
      (!required || value.trim()),
    'Văn bản không hợp lệ'
  )
  return value.trim()
}

export const int = (value, min = 0, max = 1e9) => {
  check(
    Number.isSafeInteger(value) && value >= min && value <= max,
    'Số không hợp lệ'
  )
  return value
}

export const id = value => {
  check(/^\d{1,15}$/.test(String(value)) && Number(value) > 0, 'ID không hợp lệ')
  return Number(value)
}

export const date = value => {
  check(
    typeof value === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(value) &&
      Number.isFinite(Date.parse(value)) &&
      new Date(value).toISOString().slice(0, 10) === value,
    'Ngày không hợp lệ'
  )
  return value
}

export const month = value => {
  check(
    typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value),
    'Tháng không hợp lệ'
  )
  return value
}
