export const FEATURE_KEYS = Object.freeze([
  'finance',
  'documents',
  'crm',
  'quotations',
  'targets',
  'schedule',
  'address',
  'links',
  'bonus'
])

export const CUSTOMER_STATUSES = Object.freeze([
  'Tiềm năng',
  'Đang tư vấn',
  'Chờ hồ sơ',
  'Chờ thẩm định',
  'Bổ sung hồ sơ',
  'Đã duyệt',
  'Chờ ký HĐ',
  'Đã ký HĐ',
  'Đã giải ngân',
  'Không duyệt',
  'Đang thu hồi'
])

export const PRODUCTS = Object.freeze(['MC', 'DL', 'Khác'])

export const BONUS_GROUPS = Object.freeze({
  MC: Object.freeze(['A', 'B', 'C', 'D', 'E']),
  DL: Object.freeze(['A', 'B', 'C', 'D']),
  Khác: Object.freeze([])
})
