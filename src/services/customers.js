import {
  BONUS_GROUPS,
  CUSTOMER_STATUSES,
  PRODUCTS
} from '../config/constants.js'
import { check, date, fail, id, int, month, text } from '../lib/http.js'
import { stamp, today } from '../lib/time.js'

export function withPaidPeriods (customer, now = new Date()) {
  if (!customer) return customer
  const tenor = Number(customer.tenor || 0),
    paymentDay = Number(customer.payment_day || 0),
    disbursed = customer.disbursed_date
      ? new Date(String(customer.disbursed_date).slice(0, 10) + 'T00:00:00Z')
      : null
  if (!tenor || !paymentDay || !disbursed || !Number.isFinite(+disbursed))
    return { ...customer, paid_periods: 0, remaining_periods: tenor }
  const currentDay = new Date(
    new Date(now).toISOString().slice(0, 10) + 'T00:00:00Z'
  )
  let paid = 0
  for (let monthIndex = 0; monthIndex < tenor; monthIndex++) {
    const dueMonth = new Date(
      Date.UTC(
        disbursed.getUTCFullYear(),
        disbursed.getUTCMonth() + monthIndex,
        1
      )
    )
    const lastDay = new Date(
      Date.UTC(dueMonth.getUTCFullYear(), dueMonth.getUTCMonth() + 1, 0)
    ).getUTCDate()
    const dueDate = new Date(
      Date.UTC(
        dueMonth.getUTCFullYear(),
        dueMonth.getUTCMonth(),
        Math.min(paymentDay, lastDay)
      )
    )
    if (dueDate >= disbursed && dueDate <= currentDay) paid++
  }
  paid = Math.min(paid, tenor)
  return { ...customer, paid_periods: paid, remaining_periods: tenor - paid }
}

function customerInput (body) {
  check(
    PRODUCTS.includes(body.product) && CUSTOMER_STATUSES.includes(body.status),
    'Sản phẩm hoặc trạng thái không hợp lệ'
  )
  const group = text(body.bonus_group || '', 1),
    tenor =
      body.tenor === '' || body.tenor == null
        ? null
        : int(Number(body.tenor), 1, 120),
    paymentDay =
      body.payment_day === '' || body.payment_day == null
        ? null
        : int(Number(body.payment_day), 1, 31),
    insured = Boolean(body.insured),
    holiday = body.product === 'MC' && Boolean(body.holiday)
  if (body.status === 'Đã giải ngân' && paymentDay === null)
    check(false, 'Vui lòng nhập ngày thanh toán hàng tháng')
  if (body.status === 'Đã giải ngân' && ['MC', 'DL'].includes(body.product))
    check(
      group && tenor !== null,
      'Hợp đồng đã giải ngân cần có nhóm thưởng và kỳ hạn'
    )
  if (group)
    check(
      BONUS_GROUPS[body.product].includes(group),
      'Nhóm thưởng không phù hợp với sản phẩm'
    )
  return [
    text(body.name, 100, true),
    text(body.phone || '', 30),
    text(body.pos || '', 100),
    body.product,
    body.status,
    int(body.loan),
    date(body.contact_date),
    body.status === 'Đã giải ngân' ? date(body.disbursed_date) : null,
    text(body.contract_code || '', 80),
    body.followup_date ? date(body.followup_date) : null,
    text(body.note || '', 1000),
    group,
    tenor,
    insured,
    holiday,
    paymentDay
  ]
}

export function createCustomerService ({
  model,
  bonusPeriodData,
  notifyUser,
  targetAchievementPercentages,
  token
}) {
  return {
    async list (userId, query) {
      const page = int(Number(query.page || 1), 1, 100000),
        size = int(Number(query.size || 20), 1, 100),
        search = String(query.search || '')
          .toLowerCase()
          .slice(0, 100)
      const status = query.status ? query.status : null,
        period = query.month ? month(query.month) : null
      if (status) check(CUSTOMER_STATUSES.includes(status))
      const result = await model.list({ userId, page, size, search, status, period })
      return {
        items: result.rows.map(customer => withPaidPeriods(customer)),
        total: result.total,
        page,
        size
      }
    },

    async create (userId, body) {
      const customer = await model.create(userId, customerInput(body), stamp())
      await notifyUser(userId, {
        kind: 'customer_created',
        title: 'Khách hàng mới',
        body: 'Một khách hàng mới đã được thêm vào hồ sơ.',
        dedupeKey: 'customer-created:' + customer.id,
        url: '/#customers'
      })
      return withPaidPeriods(await model.getById(customer.id, userId))
    },

    async get (customerId, userId) {
      const customer = await model.getById(id(customerId), userId)
      if (!customer) throw fail(404, 'Không tìm thấy khách hàng')
      return withPaidPeriods(customer)
    },

    async update (customerId, userId, body) {
      const values = customerInput(body),
        parsedId = id(customerId),
        previous = await model.getStatus(parsedId, userId)
      if (!previous) throw fail(404, 'Không tìm thấy khách hàng')
      const result = await model.update(parsedId, userId, values, stamp())
      if (!result.rowCount) throw fail(404, 'Không tìm thấy khách hàng')
      if (previous.status !== values[4])
        await notifyUser(userId, {
          kind: 'customer_status_changed',
          title: 'Cập nhật trạng thái khách hàng',
          body: 'Trạng thái hồ sơ đã đổi thành: ' + values[4] + '.',
          dedupeKey: 'customer-status:' + parsedId + ':' + token(),
          url: '/#customers'
        })
    },

    async remove (customerId, userId) {
      const result = await model.remove(id(customerId), userId)
      if (!result.rowCount) throw fail(404, 'Không tìm thấy khách hàng')
    },

    async dashboard (userId, value) {
      const period = month(value || today().slice(0, 7))
      const data = await model.dashboard(userId, period, today())
      return { month: period, ...data }
    },

    async getTarget (userId, value) {
      const period = month(value),
        summary = await bonusPeriodData(userId, period, 'DL'),
        percentages = targetAchievementPercentages(
          summary.targets,
          summary.actualByProduct
        )
      return {
        ...summary.targets,
        main_industry_percent: percentages.mainIndustryPercent,
        total_percent: percentages.totalPercent
      }
    },

    async saveTarget (userId, value, body) {
      const period = month(value),
        decimal = (amount, label) => {
          const number = Number(amount)
          check(
            Number.isFinite(number) && number >= 0 && number <= 1000,
            label + ' không hợp lệ'
          )
          return number
        }
      const values = [
        int(body.mc, 0, 1e10),
        int(body.dl, 0, 1e10),
        decimal(body.mc_pr3 ?? 95, 'MC PR3'),
        decimal(body.mc_pr6 ?? 95, 'MC PR6'),
        !!body.mc_pr3_na,
        !!body.mc_pr6_na,
        decimal(body.dl_pr3 ?? 95, 'DL PR3'),
        decimal(body.dl_pr6 ?? 95, 'DL PR6'),
        !!body.dl_pr3_na,
        !!body.dl_pr6_na
      ]
      await model.saveTarget(userId, period, values)
    }
  }
}
