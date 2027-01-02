import express from 'express'
import { fileURLToPath } from 'node:url'
import webPush from 'web-push'
import {
  calculateBonus,
  targetAchievementPercentages,
  validateBonusConfig
} from './bonus.js'
import {
  getConfig,
  isRelationalConfig,
  migrateLegacyConfig,
  replaceConfig
} from './config-store.js'
import { validatedConfig } from './config-validation.js'
import { lock, migrate, pool, q, sqlite, tx } from './db.js'
import {
  ageMonths,
  calculate,
  documents,
  installmentSuggestions,
  packageAvailable,
  packageRequiresInsurance,
  packageSupportsInsurance,
  packages
} from './finance.js'
import {
  digest,
  hashPassword,
  normalizeUsername,
  passwordValid,
  token,
  usernameValid,
  verifyPassword
} from './security.js'
const app = express(),
  prod = process.env.NODE_ENV === 'production',
  port = Number(process.env.PORT || 3000),
  origin = process.env.APP_ORIGIN || 'http://localhost:' + port,
  proxy = process.env.PROXY_SECRET || ''
if (prod && !origin.startsWith('https://'))
  throw Error('APP_ORIGIN cần HTTPS ở production')
if (proxy && proxy.length < 32) throw Error('PROXY_SECRET cần ít nhất 32 ký tự')
app.disable('x-powered-by')
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'DENY',
    'Content-Security-Policy':
      "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
  })
  next()
})
app.get('/health', async (req, res) => {
  try {
    await q('select 1')
    res.json({ ok: true })
  } catch {
    res.status(503).json({ ok: false })
  }
})
const fail = (status, message) => Object.assign(Error(message), { status })
const check = (ok, msg = 'Dữ liệu không hợp lệ') => {
  if (!ok) throw fail(400, msg)
}
const vapidPublicKey = process.env.VAPID_PUBLIC_KEY || '',
  vapidPrivateKey = process.env.VAPID_PRIVATE_KEY || '',
  vapidSubject = process.env.VAPID_SUBJECT || '',
  pushConfigured = !!(vapidPublicKey && vapidPrivateKey && vapidSubject)
if (
  [vapidPublicKey, vapidPrivateKey, vapidSubject].some(Boolean) &&
  !pushConfigured
)
  throw Error('VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY và VAPID_SUBJECT cần cấu hình cùng nhau')
if (pushConfigured)
  webPush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey)
const text = (s, max = 100, required = false) => {
  check(
    typeof s === 'string' && s.length <= max && (!required || s.trim()),
    'Văn bản không hợp lệ'
  )
  return s.trim()
}
const int = (n, min = 0, max = 1e9) => {
  check(Number.isSafeInteger(n) && n >= min && n <= max, 'Số không hợp lệ')
  return n
}
const id = n => {
  check(/^\d{1,15}$/.test(String(n)) && Number(n) > 0, 'ID không hợp lệ')
  return Number(n)
}
const date = s => {
  check(
    typeof s === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(s) &&
      Number.isFinite(Date.parse(s)) &&
      new Date(s).toISOString().slice(0, 10) === s,
    'Ngày không hợp lệ'
  )
  return s
}
const month = s => {
  check(
    typeof s === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(s),
    'Tháng không hợp lệ'
  )
  return s
}
const stamp = () => new Date().toISOString(),
  today = () => new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10),
  future = d => new Date(Date.now() + d * 86400000).toISOString()
const plus = (base, m, d) => {
  const a = new Date(new Date(base).getTime() + 7 * 3600000)
  const day = a.getUTCDate()
  a.setUTCDate(1)
  a.setUTCMonth(a.getUTCMonth() + m)
  const end = new Date(
    Date.UTC(a.getUTCFullYear(), a.getUTCMonth() + 1, 0)
  ).getUTCDate()
  a.setUTCDate(Math.min(day, end) + d)
  return new Date(+a - 7 * 3600000).toISOString()
}
const F = [
  'finance',
  'documents',
  'crm',
  'quotations',
  'targets',
  'schedule',
  'address',
  'links',
  'bonus'
]
const statusList = [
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
]
const join =
  'select u.*,p.name as plan_name,p.price,p.features,p.active as plan_active,p.max_sessions from admin.users u left join admin.plans p on p.id=u.plan_id'
const publicUser = u => {
  const permissions = u.permissions == null ? null : u.permissions.filter(f => F.includes(f))
  return {
    id: String(u.id),
    username: u.username,
    name: u.name,
    role: u.role,
    active: !!u.active,
    mustChange: !!u.must_change,
    plan: u.plan_name,
    planId: u.plan_id ? String(u.plan_id) : null,
    price: u.price,
    expiresAt: u.expires_at,
    permissions,
    subscribed:
      u.role === 'admin' ||
      (!!u.plan_active && Date.parse(u.expires_at) > Date.now()),
    features: u.role === 'admin' ? F : (permissions === null ? u.features || [] : permissions)
  }
}
const one = async (sql, args = [], c = { query: q }) =>
  (await c.query(sql, args)).rows[0]
async function sendPush (userId, subscriptionId, endpoint, keys, payload) {
  try {
    await webPush.sendNotification(
      { endpoint, keys },
      JSON.stringify(payload),
      { TTL: 3600 }
    )
  } catch (error) {
    const statusCode = Number(error.statusCode || 0)
    if (statusCode === 404 || statusCode === 410) {
      await q('delete from admin.push_subscriptions where id=$1', [
        subscriptionId
      ])
      return
    }
    console.error('Push delivery failed', {
      userId,
      subscriptionId,
      statusCode: statusCode || null
    })
  }
}
async function notifyUser (
  userId,
  { kind, title, body, dedupeKey, url = '/#notifications' }
) {
  try {
    const event = await one(
      'insert into admin.notification_events(user_id,kind,title,body,url,dedupe_key,created_at) values($1,$2,$3,$4,$5,$6,$7) on conflict(user_id,dedupe_key) do nothing returning id',
      [userId, kind, title, body, url, dedupeKey, stamp()]
    )
    if (!event || !pushConfigured) return
    const subscriptions = (
      await q(
        'select id,endpoint,p256dh,auth from admin.push_subscriptions where user_id=$1',
        [userId]
      )
    ).rows
    void Promise.all(
      subscriptions.map(subscription =>
        sendPush(
          userId,
          subscription.id,
          subscription.endpoint,
          { p256dh: subscription.p256dh, auth: subscription.auth },
          { title, body, url }
        )
      )
    ).catch(error =>
      console.error('Push dispatch failed', {
        userId,
        kind,
        error: error.message
      })
    )
  } catch (error) {
    console.error('Unable to publish notification', {
      userId,
      kind,
      error: error.message
    })
  }
}
async function publishDueFollowups () {
  const currentDate = today()
  const configs = (
    await q(
      "select c.user_id,coalesce(p.reminder_days,1) as reminder_days from admin.customers c left join admin.preferences p on p.user_id=c.user_id where c.followup_date is not null and c.status not in ('Đã giải ngân','Không duyệt') group by c.user_id,p.reminder_days"
    )
  ).rows
  for (const config of configs) {
    const endDate = new Date(Date.now() + 7 * 3600000 + Number(config.reminder_days) * 86400000)
      .toISOString()
      .slice(0, 10)
    const due = (
      await q(
        "select c.id,c.user_id,c.followup_date from admin.customers c left join admin.preferences p on p.user_id=c.user_id left join admin.notification_reads r on r.user_id=c.user_id and r.customer_id=c.id and r.followup_date=c.followup_date where c.user_id=$1 and c.followup_date between $2 and $3 and c.status not in ('Đã giải ngân','Không duyệt') and coalesce(p.reminders,true)=true and r.customer_id is null order by c.followup_date,c.id limit 100",
        [config.user_id, currentDate, endDate]
      )
    ).rows
    for (const item of due)
      await notifyUser(item.user_id, {
        kind: 'followup_due',
        title: 'Lịch chăm sóc khách hàng sắp đến hạn',
        body: 'Bạn có lịch chăm sóc khách hàng vào ' + date(item.followup_date) + '.',
        dedupeKey: 'followup:' + item.id + ':' + item.followup_date
      })
  }
  const loanConfigs = (
    await q(
      "select c.user_id,coalesce(p.reminders,true) as reminders,coalesce(p.reminder_days,1) as reminder_days from admin.customers c left join admin.preferences p on p.user_id=c.user_id where c.status='Đã giải ngân' and c.tenor is not null and c.payment_day is not null group by c.user_id,p.reminders,p.reminder_days"
    )
  ).rows
  for (const config of loanConfigs) {
    if (!config.reminders) continue
    const customers = (
      await q(
        "select id,name,payment_day,tenor,disbursed_date,contract_code,loan from admin.customers where user_id=$1 and status='Đã giải ngân' and tenor is not null and payment_day is not null order by payment_day,name",
        [config.user_id]
      )
    ).rows
    const now = new Date(Date.now() + 7 * 3600000)
    const groups = new Map()
    for (const rawCustomer of customers) {
      const customer = withPaidPeriods(rawCustomer)
      if (customer.remaining_periods <= 0) continue
      let due = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
      const currentMonthLastDay = new Date(Date.UTC(due.getUTCFullYear(), due.getUTCMonth() + 1, 0)).getUTCDate()
      due = new Date(Date.UTC(due.getUTCFullYear(), due.getUTCMonth(), Math.min(Number(customer.payment_day), currentMonthLastDay)))
      let todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
      let dueUtc = Date.UTC(due.getUTCFullYear(), due.getUTCMonth(), due.getUTCDate())
      if (dueUtc < todayUtc) {
        due = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1))
        const nextMonthLastDay = new Date(Date.UTC(due.getUTCFullYear(), due.getUTCMonth() + 1, 0)).getUTCDate()
        due = new Date(Date.UTC(due.getUTCFullYear(), due.getUTCMonth(), Math.min(Number(customer.payment_day), nextMonthLastDay)))
        dueUtc = Date.UTC(due.getUTCFullYear(), due.getUTCMonth(), due.getUTCDate())
      }
      const diff = Math.round((dueUtc - todayUtc) / 86400000)
      if (diff < 0 || diff > Number(config.reminder_days)) continue
      const key = String(customer.payment_day)
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key).push(customer)
    }
    for (const [paymentDay, rows] of groups) {
      const names = rows.map(row => row.name).join(', ')
      const periodSummary = rows.map(row => {
        const derived = withPaidPeriods(row)
        return `${row.name}: còn ${derived.remaining_periods}/${row.tenor} kỳ`
      }).join('; ')
      await notifyUser(config.user_id, {
        kind: 'loan_payment_due',
        title: `Ngày ${paymentDay}: thanh toán góp cho ${rows.length} khách hàng`,
        body: periodSummary,
        dedupeKey: `loan-payment:${now.toISOString().slice(0,7)}:${paymentDay}`,
        url: '/#notifications'
      })
    }
  }
}
function pushEndpoint (value) {
  const endpoint = text(value, 2048, true)
  let url
  try {
    url = new URL(endpoint)
  } catch {
    throw fail(400, 'Địa chỉ push không hợp lệ')
  }
  const host = url.hostname.toLowerCase(),
    supported =
      host === 'fcm.googleapis.com' ||
      host === 'push.services.mozilla.com' ||
      host.endsWith('.push.services.mozilla.com') ||
      host === 'push.apple.com' ||
      host.endsWith('.push.apple.com') ||
      host === 'notify.windows.com' ||
      host.endsWith('.notify.windows.com')
  check(
    url.protocol === 'https:' &&
      (!url.port || url.port === '443') &&
      !url.username &&
      !url.password &&
      supported,
    'Nhà cung cấp push không được hỗ trợ'
  )
  return url.href
}
const audit = (c, actor, action, target = '') =>
  c.query(
    'insert into admin.audit(actor_id,action,target,created_at) values($1,$2,$3,$4)',
    [actor, action, String(target), stamp()]
  )
const cookie = {
  httpOnly: true,
  secure: prod,
  sameSite: 'lax',
  path: '/',
  maxAge: 7 * 86400000
}
const raw = req =>
  (req.headers.cookie || '').match(
    /(?:^|;\s*)nesta_session=([a-f0-9]{64})(?:;|$)/
  )?.[1]
const me = req => publicUser(req.user)
const admin = (req, res, next) => {
  if (req.user.role !== 'admin') throw fail(403, 'Chỉ quản trị viên')
  next()
}
const feature = name => (req, res, next) => {
  const u = me(req),
    has =
      u.features.includes(name) ||
      (u.features.includes('bonus') && ['crm', 'targets'].includes(name))
  if (!u.subscribed || !has)
    throw fail(403, 'Gói thuê hết hạn hoặc không có quyền')
  next()
}
async function getConfigValue (name) {
  if (isRelationalConfig(name)) {
    const result = await getConfig(name)
    return result.revision ? result.value : null
  }
  if (name === 'schedule') {
    const result = await one(
      'select value from admin.private_config where key=$1',
      ['schedule']
    )
    return Array.isArray(result?.value) ? result.value : null
  }
  return null
}
const getPackages = async () => {
  const value = await getConfigValue('rates')
  return value ?? packages()
}
app.use(
  '/api',
  (req, res, next) => {
    res.set('Cache-Control', 'no-store')
    if (proxy && req.get('x-hd-proxy') !== proxy)
      throw fail(403, 'Truy cập qua website chính thức')
    if (
      !['GET', 'HEAD'].includes(req.method) &&
      (!req.is('application/json') || req.get('origin') !== origin)
    )
      throw fail(403, 'Nguồn yêu cầu không hợp lệ')
    next()
  },
  express.json({ limit: '512kb' })
)
const dummy = await hashPassword(token())
let minute = 0,
  hits = 0
app.post('/api/auth/login', async (req, res) => {
  if (Date.now() - minute > 60000) {
    minute = Date.now()
    hits = 0
  }
  if (++hits > 120) throw fail(429, 'Quá nhiều yêu cầu')
  const username = normalizeUsername(req.body?.username),
    password = req.body?.password
  check(
    usernameValid(username) &&
      typeof password === 'string' &&
      password.length <= 128,
    'Thông tin đăng nhập không hợp lệ'
  )
  const r = await tx(async c => {
    if (!sqlite)
      await c.query('select pg_advisory_xact_lock(hashtext($1))', [username])
    await c.query('delete from admin.login_attempts where attempted_at<$1', [
      future(-15 / 1440)
    ])
    const n = await one(
      'select count(*) n from admin.login_attempts where username=$1',
      [username],
      c
    )
    if (Number(n.n) >= 8) return { error: 429 }
    const u = await one(
      'select * from admin.users where username=$1' + lock,
      [username],
      c
    )
    const valid = await verifyPassword(password, u?.password_hash || dummy)
    if (!u || !valid || !u.active) {
      await c.query(
        'insert into admin.login_attempts(username,attempted_at) values($1,$2)',
        [username, stamp()]
      )
      return { error: 401 }
    }
    await c.query('delete from admin.login_attempts where username=$1', [
      username
    ])
    await c.query(
      'delete from admin.sessions where expires_at<=$1 or (user_id=$2 and token_hash=$3)',
      [stamp(), u.id, digest(raw(req) || '')]
    )
    const profile = await one(join + ' where u.id=$1', [u.id], c)
    const count = await one(
      'select count(*) n from admin.sessions where user_id=$1',
      [u.id],
      c
    )
    if (Number(count.n) >= (u.role === 'admin' ? 3 : profile.max_sessions || 2))
      return { error: 409 }
    const t = token()
    await c.query(
      'insert into admin.sessions(user_id,token_hash,device,created_at,expires_at,last_seen) values($1,$2,$3,$4,$5,$6)',
      [
        u.id,
        digest(t),
        String(req.get('user-agent') || 'Unknown').slice(0, 240),
        stamp(),
        future(7),
        stamp()
      ]
    )
    await c.query('update admin.users set last_login=$1 where id=$2', [
      stamp(),
      u.id
    ])
    await audit(c, u.id, 'login')
    return { t, u: profile }
  })
  if (r.error)
    throw fail(
      r.error,
      {
        401: 'Sai tài khoản hoặc mật khẩu, hoặc tài khoản đã khóa',
        409: 'Đã đạt giới hạn thiết bị',
        429: 'Thử lại sau 15 phút'
      }[r.error]
    )
  res.cookie('nesta_session', r.t, cookie).json(publicUser(r.u))
})
// Public price catalog. Only the approved service-plan fields are exposed, not accounts or financial configuration.
function publicContactUrl () {
  const value = String(process.env.PUBLIC_CONTACT_URL || '').trim()
  if (!value) return null
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password
      ? url.href
      : null
  } catch {
    return null
  }
}
app.get('/api/public/plans', async (req, res) => {
  const rows = (
    await q(
      'select name,price,max_sessions,features from admin.plans where active=true order by price asc,id asc'
    )
  ).rows
  const plans = rows.map(p => ({
    name: p.name,
    price: Number(p.price),
    max_sessions: Number(p.max_sessions),
    features: Array.isArray(p.features)
      ? F.filter(k => p.features.includes(k))
      : []
  }))
  res.json({ plans, contactUrl: publicContactUrl() })
})
app.use('/api', async (req, res, next) => {
  if (!raw(req)) throw fail(401, 'Vui lòng đăng nhập')
  req.tokenHash = digest(raw(req))
  req.user = await one(
    join +
      ' join admin.sessions s on s.user_id=u.id where s.token_hash=$1 and s.expires_at>$2 and u.active=true',
    [req.tokenHash, stamp()]
  )
  if (!req.user) throw fail(401, 'Phiên đã hết hạn hoặc tài khoản bị khóa')
  await q(
    'update admin.sessions set last_seen=$1 where token_hash=$2 and last_seen<$3',
    [stamp(), req.tokenHash, future(-5 / 1440)]
  )
  next()
})
app.get('/api/auth/me', (req, res) => res.json(me(req)))
app.post('/api/auth/logout', async (req, res) => {
  await q('delete from admin.sessions where token_hash=$1', [req.tokenHash])
  res
    .clearCookie('nesta_session', {
      httpOnly: true,
      secure: prod,
      sameSite: 'lax',
      path: '/'
    })
    .json({ ok: true })
})
app.post('/api/auth/change-password', async (req, res) => {
  const { current, password } = req.body
  check(
    passwordValid(password) && current !== password,
    'Mật khẩu mới 12–128 ký tự và khác mật khẩu hiện tại'
  )
  check(
    await verifyPassword(current, req.user.password_hash),
    'Sai mật khẩu hiện tại'
  )
  const h = await hashPassword(password)
  await tx(async c => {
    const r = await c.query(
      'update admin.users set password_hash=$1,must_change=false where id=$2 and password_hash=$3',
      [h, req.user.id, req.user.password_hash]
    )
    if (!r.rowCount) throw fail(409, 'Mật khẩu đã thay đổi')
    await c.query(
      'delete from admin.sessions where user_id=$1 and token_hash<>$2',
      [req.user.id, req.tokenHash]
    )
    await audit(c, req.user.id, 'change_password')
  })
  res.json({ ok: true })
})
app.use('/api', (req, res, next) => {
  if (req.user.must_change) throw fail(403, 'Cần đổi mật khẩu tạm thời')
  next()
})
app.get('/api/auth/sessions', async (req, res) =>
  res.json(
    (
      await q(
        'select id,device,created_at,last_seen,expires_at,(token_hash=$2) as current from admin.sessions where user_id=$1 and expires_at>$3 order by id desc',
        [req.user.id, req.tokenHash, stamp()]
      )
    ).rows
  )
)
app.delete('/api/auth/sessions/:id', async (req, res) => {
  await q('delete from admin.sessions where id=$1 and user_id=$2', [
    id(req.params.id),
    req.user.id
  ])
  res.json({ ok: true })
})
app.patch('/api/profile', async (req, res) => {
  await q('update admin.users set name=$1 where id=$2', [
    text(req.body.name, 100, true),
    req.user.id
  ])
  res.json({ ok: true })
})
app.patch('/api/profile/username', async (req, res) => {
  const username = normalizeUsername(req.body.username),
    currentUsername = req.user.username
  check(usernameValid(username), 'Username cần 3–40 ký tự hợp lệ')
  check(username !== currentUsername, 'Username mới phải khác username hiện tại')
  check(
    await verifyPassword(req.body.currentPassword, req.user.password_hash),
    'Mật khẩu hiện tại không đúng'
  )
  try {
    await tx(async c => {
      const existing = await one(
        'select id from admin.users where username=$1',
        [username],
        c
      )
      if (existing) throw fail(409, 'Username đã được sử dụng')
      const updated = await c.query(
        'update admin.users set username=$1 where id=$2 and username=$3',
        [username, req.user.id, currentUsername]
      )
      if (!updated.rowCount)
        throw fail(409, 'Tài khoản đã thay đổi, vui lòng tải lại')
      const schedule = await one(
        'select value from admin.private_config where key=$1',
        ['schedule'],
        c
      )
      if (Array.isArray(schedule?.value)) {
        let changed = false
        const rows = schedule.value.map(row => {
          if (row.username !== currentUsername) return row
          changed = true
          return { ...row, username }
        })
        if (changed)
          await c.query(
            'update admin.private_config set value=$1,updated_at=$2 where key=$3',
            [JSON.stringify(rows), stamp(), 'schedule']
          )
      }
      await c.query(
        'delete from admin.sessions where user_id=$1 and token_hash<>$2',
        [req.user.id, req.tokenHash]
      )
      await audit(c, req.user.id, 'change_username', username)
    })
  } catch (e) {
    if (
      e.code === '23505' ||
      String(e.message).includes('UNIQUE constraint failed')
    )
      throw fail(409, 'Username đã được sử dụng')
    throw e
  }
  res.json({ username })
})
app.get('/api/plans', async (req, res) =>
  res.json(
    (await q('select * from admin.plans where active=true order by price')).rows
  )
)
app.get('/api/subscription/payments', async (req, res) =>
  res.json(
    (
      await q(
        'select id,plan_name,amount,months,days,new_expiry,reference,paid_at from admin.payments where user_id=$1 order by id desc limit 100',
        [req.user.id]
      )
    ).rows
  )
)
app.get('/api/finance/packages', feature('finance'), async (req, res) =>
  res.json(
    Object.entries(await getPackages())
      .filter(([, p]) => packageAvailable(p))
      .map(([id, p]) => ({
        id,
        label: p.label,
        insured: packageRequiresInsurance(p),
        insuranceAllowed: packageSupportsInsurance(p)
      }))
  )
)
app.post('/api/finance/calculate', feature('finance'), async (req, res) => {
  try {
    res.json(calculate(req.body, await getPackages()))
  } catch (e) {
    throw fail(400, e.message)
  }
})
app.post('/api/finance/suggestions', feature('finance'), async (req, res) => {
  try {
    res.json(installmentSuggestions(req.body, await getPackages()))
  } catch (e) {
    throw fail(400, e.message)
  }
})
app.post('/api/finance/age', feature('finance'), (req, res) => {
  try {
    res.json({ months: ageMonths(req.body.dob) })
  } catch (e) {
    throw fail(400, e.message)
  }
})
app.post('/api/finance/documents', feature('documents'), async (req, res) => {
  try {
    res.json(
      documents(
        req.body.loan,
        req.body.dp,
        req.body.vehicleType,
        await getConfigValue('documents')
      )
    )
  } catch (e) {
    throw fail(400, e.message)
  }
})
app.get('/api/links', feature('links'), async (req, res) =>
  res.json(
    ((await getConfigValue('links')) || [])
      .filter(
        x =>
          typeof x.title === 'string' &&
          typeof x.url === 'string' &&
          x.url.startsWith('https://')
      )
      .map(({ title, url, description }) => ({ title, url, description }))
  )
)
app.get('/api/schedule', feature('schedule'), async (req, res) => {
  const rows = await getConfigValue('schedule')

  const normKey = v =>
    String(v || '')
      .trim()
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()

  const userKeys = new Set(
    [req.user?.username, req.user?.name].map(normKey).filter(Boolean)
  )

  res.json({
    available: Array.isArray(rows),
    rows: (rows || [])
      .filter(x => userKeys.has(normKey(x.username)))
      .map(({ day, location, shift }) => ({ day, location, shift }))
  })
})
const code = s => {
  check(
    typeof s === 'string' && /^\d{1,12}$/.test(s),
    'Mã địa chỉ không hợp lệ'
  )
  return s
}
async function address (path, body) {
  if (!process.env.ADDRESS_API_KEY)
    throw fail(503, 'Chưa cấu hình khóa API địa chỉ')
  try {
    const r = await fetch('https://tinhthanhpho.com/api/v1' + path, {
      method: body ? 'POST' : 'GET',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + process.env.ADDRESS_API_KEY
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(12000)
    })
    if (!r.ok) throw Error()
    return await r.json()
  } catch {
    throw fail(502, 'Dịch vụ địa chỉ không khả dụng')
  }
}
app.get('/api/address/provinces', feature('address'), async (req, res) =>
  res.json(await address('/provinces?limit=100'))
)
app.get('/api/address/districts/:code', feature('address'), async (req, res) =>
  res.json(
    await address(
      '/provinces/' + code(req.params.code) + '/districts?limit=100'
    )
  )
)
app.get('/api/address/wards/:code', feature('address'), async (req, res) =>
  res.json(
    await address('/districts/' + code(req.params.code) + '/wards?limit=100')
  )
)
app.post('/api/address/convert', feature('address'), async (req, res) => {
  const b = req.body
  check(b.consent === true, 'Cần đồng ý gửi địa chỉ đến nhà cung cấp')
  res.json(
    await address('/convert/address', {
      provinceCode: code(b.provinceCode),
      districtCode: code(b.districtCode),
      wardCode: code(b.wardCode),
      streetAddress: text(b.streetAddress, 200)
    })
  )
})
function withPaidPeriods (customer, now = new Date()) {
  if (!customer) return customer
  const tenor = Number(customer.tenor || 0),
    paymentDay = Number(customer.payment_day || 0),
    disbursed = customer.disbursed_date
      ? new Date(String(customer.disbursed_date).slice(0, 10) + 'T00:00:00Z')
      : null
  if (!tenor || !paymentDay || !disbursed || !Number.isFinite(+disbursed))
    return { ...customer, paid_periods: 0, remaining_periods: tenor }
  const today = new Date(new Date(now).toISOString().slice(0, 10) + 'T00:00:00Z')
  let paid = 0
  for (let month = 0; month < tenor; month++) {
    const dueMonth = new Date(Date.UTC(disbursed.getUTCFullYear(), disbursed.getUTCMonth() + month, 1))
    const lastDay = new Date(Date.UTC(dueMonth.getUTCFullYear(), dueMonth.getUTCMonth() + 1, 0)).getUTCDate()
    const due = new Date(Date.UTC(dueMonth.getUTCFullYear(), dueMonth.getUTCMonth(), Math.min(paymentDay, lastDay)))
    if (due >= disbursed && due <= today) paid++
  }
  paid = Math.min(paid, tenor)
  return { ...customer, paid_periods: paid, remaining_periods: tenor - paid }
}
function customerInput (b) {
  check(
    ['MC', 'DL', 'Khác'].includes(b.product) && statusList.includes(b.status),
    'Sản phẩm hoặc trạng thái không hợp lệ'
  )
  const group = text(b.bonus_group || '', 1),
    tenor =
      b.tenor === '' || b.tenor == null ? null : int(Number(b.tenor), 1, 120),
    paymentDay =
      b.payment_day === '' || b.payment_day == null
        ? null
        : int(Number(b.payment_day), 1, 31),
    insured = Boolean(b.insured),
    holiday = b.product === 'MC' && Boolean(b.holiday)
  if (b.status === 'Đã giải ngân' && paymentDay === null)
    check(paymentDay !== null, 'Vui lòng nhập ngày thanh toán hàng tháng')
  if (b.status === 'Đã giải ngân' && ['MC', 'DL'].includes(b.product))
    check(group && tenor !== null, 'Hợp đồng đã giải ngân cần có nhóm thưởng và kỳ hạn')
  if (group)
    check(
      (b.product === 'MC'
        ? ['A', 'B', 'C', 'D', 'E']
        : b.product === 'DL'
        ? ['A', 'B', 'C', 'D']
        : []
      ).includes(group),
      'Nhóm thưởng không phù hợp với sản phẩm'
    )
  return [
    text(b.name, 100, true),
    text(b.phone || '', 30),
    text(b.pos || '', 100),
    b.product,
    b.status,
    int(b.loan),
    date(b.contact_date),
    b.status === 'Đã giải ngân' ? date(b.disbursed_date) : null,
    text(b.contract_code || '', 80),
    b.followup_date ? date(b.followup_date) : null,
    text(b.note || '', 1000),
    group,
    tenor,
    insured,
    holiday,
    paymentDay
  ]
}
app.get('/api/customers', feature('crm'), async (req, res) => {
  const page = int(Number(req.query.page || 1), 1, 100000),
    size = int(Number(req.query.size || 20), 1, 100),
    search =
      '%' +
      String(req.query.search || '')
        .toLowerCase()
        .slice(0, 100) +
      '%'
  const args = [req.user.id, search]
  let where =
    ' where user_id=$1 and (lower(name) like $2 or lower(phone) like $2 or lower(contract_code) like $2 or lower(pos) like $2)'
  if (req.query.status) {
    check(statusList.includes(req.query.status))
    args.push(req.query.status)
    where += ' and status=$' + args.length
  }
  if (req.query.month) {
    args.push(month(req.query.month) + '%')
    where += ' and contact_date like $' + args.length
  }
  const n = await one('select count(*) n from admin.customers' + where, args),
    r = await q(
      'select * from admin.customers' +
        where +
        ' order by id desc limit $' +
        (args.length + 1) +
        ' offset $' +
        (args.length + 2),
      [...args, size, (page - 1) * size]
    )
  res.json({ items: r.rows.map(customer => withPaidPeriods(customer)), total: Number(n.n), page, size })
})
app.post('/api/customers', feature('crm'), async (req, res) => {
  const a = customerInput(req.body)
  const customer = await one(
    'insert into admin.customers(user_id,name,phone,pos,product,status,loan,contact_date,disbursed_date,contract_code,followup_date,note,bonus_group,tenor,insured,holiday,payment_day,paid_periods,created_at,updated_at) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,0,$18,$19) returning id',
    [req.user.id, ...a, stamp(), stamp()]
  )
  await notifyUser(req.user.id, {
    kind: 'customer_created',
    title: 'Khách hàng mới',
    body: 'Một khách hàng mới đã được thêm vào hồ sơ.',
    dedupeKey: 'customer-created:' + customer.id,
    url: '/#customers'
  })
  res.status(201).json(withPaidPeriods(await one(
    'select * from admin.customers where id=$1',
    [customer.id]
  )))
})
app.get('/api/customers/:id', feature('crm'), async (req, res) => {
  const r = await one(
    'select * from admin.customers where id=$1 and user_id=$2',
    [id(req.params.id), req.user.id]
  )
  if (!r) throw fail(404, 'Không tìm thấy khách hàng')
  res.json(withPaidPeriods(r))
})
app.patch('/api/customers/:id', feature('crm'), async (req, res) => {
  const a = customerInput(req.body),
    customerId = id(req.params.id),
    previous = await one(
      'select status from admin.customers where id=$1 and user_id=$2',
      [customerId, req.user.id]
    )
  if (!previous) throw fail(404, 'Không tìm thấy khách hàng')
    const updatedAt = stamp()
  const r = await q(
      'update admin.customers set name=$1,phone=$2,pos=$3,product=$4,status=$5,loan=$6,contact_date=$7,disbursed_date=$8,contract_code=$9,followup_date=$10,note=$11,bonus_group=$12,tenor=$13,insured=$14,holiday=$15,payment_day=$16,paid_periods=0,updated_at=$17 where id=$18 and user_id=$19',
      [...a, updatedAt, customerId, req.user.id]
    )
  if (!r.rowCount) throw fail(404, 'Không tìm thấy khách hàng')
  if (previous.status !== a[4])
    await notifyUser(req.user.id, {
      kind: 'customer_status_changed',
      title: 'Cập nhật trạng thái khách hàng',
      body: 'Trạng thái hồ sơ đã đổi thành: ' + a[4] + '.',
      dedupeKey: 'customer-status:' + customerId + ':' + token(),
      url: '/#customers'
    })
  res.json({ ok: true })
})
app.delete('/api/customers/:id', feature('crm'), async (req, res) => {
  const r = await q('delete from admin.customers where id=$1 and user_id=$2', [
    id(req.params.id),
    req.user.id
  ])
  if (!r.rowCount) throw fail(404, 'Không tìm thấy khách hàng')
  res.json({ ok: true })
})
app.get('/api/dashboard', feature('crm'), async (req, res) => {
  const m = month(req.query.month || today().slice(0, 7))
  const uid = req.user.id
  const [contact, sales, target, recent, due] = await Promise.all([
    q(
      'select status,count(*) n from admin.customers where user_id=$1 and contact_date like $2 group by status',
      [uid, m + '%']
    ),
    q(
      "select product,sum(loan) amount,count(*) n from admin.customers where user_id=$1 and status='Đã giải ngân' and disbursed_date like $2 group by product",
      [uid, m + '%']
    ),
    one('select mc,dl from admin.targets where user_id=$1 and month=$2', [
      uid,
      m
    ]),
    q(
      'select id,name,product,status,loan,contact_date from admin.customers where user_id=$1 order by id desc limit 5',
      [uid]
    ),
    one(
      "select count(*) n from admin.customers where user_id=$1 and followup_date<=$2 and status not in ('Đã giải ngân','Không duyệt')",
      [uid, today()]
    )
  ])
  res.json({
    month: m,
    contact: contact.rows,
    sales: sales.rows,
    target: target || { mc: 0, dl: 0 },
    recent: recent.rows,
    due: Number(due.n)
  })
})
app.get('/api/targets/:month', feature('targets'), async (req, res) => {
  const summary = await bonusPeriodData(
    req.user.id,
    month(req.params.month),
    'DL'
  )
  const percentages = targetAchievementPercentages(
    summary.targets,
    summary.actualByProduct
  )
  res.json({
    ...summary.targets,
    main_industry_percent: percentages.mainIndustryPercent,
    total_percent: percentages.totalPercent
  })
})
app.put('/api/targets/:month', feature('targets'), async (req, res) => {
  const b = req.body,
    decimal = (v, label) => {
      const n = Number(v)
      check(Number.isFinite(n) && n >= 0 && n <= 1000, label + ' không hợp lệ')
      return n
    }
  await q(
    'insert into admin.targets(user_id,month,mc,dl,mc_pr3,mc_pr6,mc_pr3_na,mc_pr6_na,dl_pr3,dl_pr6,dl_pr3_na,dl_pr6_na) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) on conflict(user_id,month) do update set mc=excluded.mc,dl=excluded.dl,mc_pr3=excluded.mc_pr3,mc_pr6=excluded.mc_pr6,mc_pr3_na=excluded.mc_pr3_na,mc_pr6_na=excluded.mc_pr6_na,dl_pr3=excluded.dl_pr3,dl_pr6=excluded.dl_pr6,dl_pr3_na=excluded.dl_pr3_na,dl_pr6_na=excluded.dl_pr6_na',
    [
      req.user.id,
      month(req.params.month),
      int(b.mc, 0, 1e10),
      int(b.dl, 0, 1e10),
      decimal(b.mc_pr3 ?? 95, 'MC PR3'),
      decimal(b.mc_pr6 ?? 95, 'MC PR6'),
      !!b.mc_pr3_na,
      !!b.mc_pr6_na,
      decimal(b.dl_pr3 ?? 95, 'DL PR3'),
      decimal(b.dl_pr6 ?? 95, 'DL PR6'),
      !!b.dl_pr3_na,
      !!b.dl_pr6_na
    ]
  )
  res.json({ ok: true })
})
const parseStoredJson = value =>
  typeof value === 'string' ? JSON.parse(value) : value
async function bonusPeriodData (userId, period, scheme) {
  const targets = (await one(
    'select * from admin.targets where user_id=$1 and month=$2',
    [userId, period]
  )) || {
    mc: 0,
    dl: 0,
    mc_pr3: 95,
    mc_pr6: 95,
    mc_pr3_na: false,
    mc_pr6_na: false,
    dl_pr3: 95,
    dl_pr6: 95,
    dl_pr3_na: false,
    dl_pr6_na: false
  }
  const sales = (
    await q(
      "select product,coalesce(sum(loan),0) amount from admin.customers where user_id=$1 and status='Đã giải ngân' and disbursed_date like $2 group by product",
      [userId, period + '%']
    )
  ).rows
  const actualByProduct = { MC: 0, DL: 0 }
  for (const row of sales)
    if (Object.hasOwn(actualByProduct, row.product))
      actualByProduct[row.product] = Number(row.amount) || 0
  const actual =
    scheme === 'MC'
      ? actualByProduct.MC + actualByProduct.DL
      : actualByProduct.DL
  const percentages = targetAchievementPercentages(targets, actualByProduct)
  const target =
    scheme === 'MC'
      ? Number(targets.mc || 0) + Number(targets.dl || 0)
      : Number(targets.dl || 0)
  return {
    targets,
    actualByProduct,
    ...percentages,
    targetAmount: target / 1000000,
    actualAmount: actual / 1000000
  }
}
app.get('/api/bonus/contracts', feature('bonus'), async (req, res) => {
  const period = month(req.query.period),
    scheme = String(req.query.scheme || '').toUpperCase()
  check(['MC', 'DL'].includes(scheme), 'Scheme không hợp lệ')
  const rows = (
    await q(
      "select id,name,contract_code,product,loan,disbursed_date,bonus_group,tenor,insured,holiday from admin.customers where user_id=$1 and status='Đã giải ngân' and disbursed_date like $2 and product=$3 order by id",
      [req.user.id, period + '%', scheme]
    )
  ).rows
  const summary = await bonusPeriodData(req.user.id, period, scheme)
  res.json({
    period,
    scheme,
    targetAmount: summary.targetAmount,
    actualAmount: summary.actualAmount,
    actualByProduct: summary.actualByProduct,
    metrics:
      scheme === 'MC'
        ? {
            pr3: Number(summary.targets.mc_pr3),
            pr6: Number(summary.targets.mc_pr6),
            pr3NA: !!summary.targets.mc_pr3_na,
            pr6NA: !!summary.targets.mc_pr6_na
          }
        : {
            pr3: Number(summary.targets.dl_pr3),
            pr6: Number(summary.targets.dl_pr6),
            pr3NA: !!summary.targets.dl_pr3_na,
            pr6NA: !!summary.targets.dl_pr6_na,
            mainIndustryPercent: summary.mainIndustryPercent,
            totalPercent: summary.totalPercent
          },
    items: rows.map(r => ({
      ...r,
      id: String(r.id),
      loan: Number(r.loan),
      ready:
        (scheme === 'MC'
          ? ['A', 'B', 'C', 'D', 'E']
          : ['A', 'B', 'C', 'D']
        ).includes(r.bonus_group) && Number(r.tenor) > 0,
      issue: !r.bonus_group
        ? 'Chưa nhập nhóm thưởng'
        : !(
            scheme === 'MC' ? ['A', 'B', 'C', 'D', 'E'] : ['A', 'B', 'C', 'D']
          ).includes(r.bonus_group)
        ? 'Nhóm thưởng không hợp lệ'
        : !(Number(r.tenor) > 0)
        ? 'Chưa nhập kỳ hạn'
        : '',
      insured: !!r.insured,
      holiday: !!r.holiday
    }))
  })
})
app.post('/api/bonus/calculate', feature('bonus'), async (req, res) => {
  const scheme = String(req.body.scheme || '').toUpperCase(),
    period = month(req.body.period)
  check(['MC', 'DL'].includes(scheme), 'Scheme không hợp lệ')
  const policy = await one(
    'select version,config from admin.bonus_schemes where scheme_code=$1 and effective_from<=$2 and (effective_to is null or effective_to>=$2) order by version desc limit 1',
    [scheme, period + '-01']
  )
  if (!policy) throw fail(409, 'Chưa có chính sách thưởng hiệu lực cho kỳ này')
  let input = { ...req.body, scheme, period }
  if (Array.isArray(req.body.customerIds)) {
    const ids = [...new Set(req.body.customerIds.map(x => id(x)))]
    check(
      ids.length > 0 && ids.length <= 500,
      'Chọn ít nhất một hợp đồng hợp lệ'
    )
    const placeholders = ids.map((_, i) => '$' + (i + 5)).join(',')
    const selected = (
      await q(
        `select id,contract_code,product,loan,bonus_group,tenor,insured,holiday from admin.customers where user_id=$1 and status=$2 and disbursed_date like $3 and product=$4 and id in (${placeholders})`,
        [req.user.id, 'Đã giải ngân', period + '%', scheme, ...ids]
      )
    ).rows
    check(
      selected.length === ids.length,
      'Một hoặc nhiều hợp đồng không còn thuộc kỳ tính thưởng này'
    )
    check(
      selected.every(r => r.bonus_group && Number(r.tenor) > 0),
      'Có hợp đồng chưa nhập nhóm thưởng hoặc kỳ hạn. Vui lòng cập nhật trong mục Khách hàng.'
    )
    const summary = await bonusPeriodData(req.user.id, period, scheme),
      t = summary.targets
    input = {
      scheme,
      period,
      contracts: selected.map(r => ({
        contractNo: r.contract_code || 'KH-' + r.id,
        group: r.bonus_group,
        disbursedAmount: Number(r.loan),
        tenor: Number(r.tenor),
        insured: !!r.insured,
        holiday: !!r.holiday
      })),
      targetAmount: summary.targetAmount,
      actualAmount: summary.actualAmount,
      customerIds: ids
    }
    if (scheme === 'MC') {
      input.pr3 = Number(t.mc_pr3)
      input.pr6 = Number(t.mc_pr6)
      input.pr3NA = !!t.mc_pr3_na
      input.pr6NA = !!t.mc_pr6_na
    } else {
      input.pr3 = Number(t.dl_pr3)
      input.pr6 = Number(t.dl_pr6)
      input.pr3NA = !!t.dl_pr3_na
      input.pr6NA = !!t.dl_pr6_na
      input.mainIndustryPercent = summary.mainIndustryPercent
      input.totalPercent = summary.totalPercent
    }
  }
  const config = parseStoredJson(policy.config)
  let result
  try {
    result = calculateBonus({ ...input, configVersion: policy.version }, config)
  } catch (e) {
    throw fail(400, e.message)
  }
  const saved = await one(
    'insert into admin.bonus_calculations(user_id,period,scheme_code,scheme_version,inputs,result,total_amount,created_at) values($1,$2,$3,$4,$5,$6,$7,$8) returning id',
    [
      req.user.id,
      period,
      scheme,
      policy.version,
      JSON.stringify(input),
      JSON.stringify(result),
      result.total,
      stamp()
    ]
  )
  await q(
    'insert into admin.audit(actor_id,action,target,created_at) values($1,$2,$3,$4)',
    [req.user.id, 'calculate_bonus', scheme + ' ' + period, stamp()]
  )
  res
    .status(201)
    .json({ id: String(saved.id), ...result, configVersion: policy.version })
})
app.get('/api/bonus/history', feature('bonus'), async (req, res) => {
  const p = int(Number(req.query.page || 1), 1, 100000),
    args = [req.user.id],
    scheme = String(req.query.scheme || '').toUpperCase()
  let where = ' where user_id=$1'
  if (['MC', 'DL'].includes(scheme)) {
    args.push(scheme)
    where += ' and scheme_code=$' + args.length
  }
  const rows = await q(
    'select id,period,scheme_code,scheme_version,result,total_amount,created_at from admin.bonus_calculations' +
      where +
      ' order by id desc limit 20 offset $' +
      (args.length + 1),
    [...args, (p - 1) * 20]
  )
  res.json(
    rows.rows.map(x => ({
      ...x,
      id: String(x.id),
      result: parseStoredJson(x.result)
    }))
  )
})
// One quote owns all selected terms; legacy single-term headers remain readable.
function quoteRecords (rows) {
  const grouped = new Map()
  for (const raw of rows) {
    const { option_tenor, option_monthly, option_total, ...header } = raw
    let quote = grouped.get(String(header.id))
    if (!quote) {
      quote = { ...header, terms: [] }
      grouped.set(String(header.id), quote)
    }
    if (option_tenor != null)
      quote.terms.push({
        tenor: Number(option_tenor),
        monthly: Number(option_monthly),
        total: Number(option_total)
      })
  }
  return [...grouped.values()].map(quote => {
    if (!quote.terms.length)
      quote.terms = [
        {
          tenor: Number(quote.tenor),
          monthly: Number(quote.monthly),
          total: Number(quote.total)
        }
      ]
    return quote
  })
}
const quoteJoin = source =>
  'select h.*,t.tenor as option_tenor,t.monthly as option_monthly,t.total as option_total from (' +
  source +
  ') h left join admin.quote_terms t on t.quote_id=h.id order by h.id desc,t.tenor asc'
app.get('/api/quotes', feature('quotations'), async (req, res) =>
  res.json(
    quoteRecords(
      (
        await q(
          quoteJoin(
            'select * from admin.quotes where user_id=$1 order by id desc limit 100'
          ),
          [req.user.id]
        )
      ).rows
    )
  )
)
app.get('/api/quotes/:id', feature('quotations'), async (req, res) => {
  const [quote] = quoteRecords(
    (
      await q(
        quoteJoin('select * from admin.quotes where user_id=$1 and id=$2'),
        [req.user.id, id(req.params.id)]
      )
    ).rows
  )
  if (!quote) throw fail(404, 'Không tìm thấy báo giá')
  res.json(quote)
})
app.post(
  '/api/quotes',
  feature('quotations'),
  feature('finance'),
  async (req, res) => {
    const b = req.body || {}
    // The old API sent tenor; the new UI sends tenors[].
    const requested = b.tenors === undefined ? [b.tenor] : b.tenors
    check(
      Array.isArray(requested) &&
        requested.length >= 1 &&
        requested.length <= 120 &&
        requested.every(t => Number.isSafeInteger(t) && t >= 1 && t <= 120),
      'Chọn ít nhất một kỳ hạn hợp lệ'
    )
    check(new Set(requested).size === requested.length, 'Kỳ hạn bị trùng')
    const customer = text(b.customer || '', 100),
      vehicle = text(b.vehicle, 100, true)
    let r
    try {
      r = calculate(b, await getPackages())
    } catch (e) {
      throw fail(400, e.message)
    }
    const terms = requested
      .slice()
      .sort((a, b) => a - b)
      .map(tenor => {
        const row = r.rows.find(x => x.tenor === tenor)
        check(
          row,
          'Kỳ hạn ' + tenor + ' tháng không đủ điều kiện. Vui lòng tính lại.'
        )
        return { tenor: row.tenor, monthly: row.monthly, total: row.total }
      })
    const first = terms[0]
    const saved = await tx(async c => {
      const header = await one(
        'insert into admin.quotes(user_id,customer,vehicle,price,down,package_id,tenor,insured,monthly,total,created_at) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning *',
        [
          req.user.id,
          customer,
          vehicle,
          r.price,
          r.down,
          b.packageId,
          first.tenor,
          !!b.insured,
          first.monthly,
          first.total,
          stamp()
        ],
        c
      )
      for (const term of terms)
        await c.query(
          'insert into admin.quote_terms(quote_id,tenor,monthly,total) values($1,$2,$3,$4)',
          [header.id, term.tenor, term.monthly, term.total]
        )
      return { ...header, terms }
    })
    res.status(201).json(saved)
  }
)
app.delete('/api/quotes/:id', feature('quotations'), async (req, res) => {
  const r = await q('delete from admin.quotes where user_id=$1 and id=$2', [
    req.user.id,
    id(req.params.id)
  ])
  if (!r.rowCount) throw fail(404, 'Không tìm thấy báo giá')
  res.json({ ok: true })
})
app.get('/api/notifications/push-config', (req, res) =>
  res.json({
    enabled: pushConfigured,
    publicKey: pushConfigured ? vapidPublicKey : null
  })
)
app.post(
  '/api/notifications/push-subscriptions',
  async (req, res) => {
    if (!pushConfigured)
      throw fail(503, 'Thông báo push chưa được cấu hình trên máy chủ')
    const subscription = req.body?.subscription,
      endpoint = pushEndpoint(subscription?.endpoint),
      p256dh = text(subscription?.keys?.p256dh, 256, true),
      auth = text(subscription?.keys?.auth, 256, true)
    check(
      /^[A-Za-z0-9_-]+$/.test(p256dh) &&
        /^[A-Za-z0-9_-]+$/.test(auth),
      'Khóa push không hợp lệ'
    )
    const now = stamp()
    await q(
      'insert into admin.push_subscriptions(user_id,endpoint,p256dh,auth,created_at,updated_at) values($1,$2,$3,$4,$5,$5) on conflict(endpoint) do update set user_id=excluded.user_id,p256dh=excluded.p256dh,auth=excluded.auth,updated_at=excluded.updated_at',
      [req.user.id, endpoint, p256dh, auth, now]
    )
    res.status(201).json({ ok: true })
  }
)
app.delete(
  '/api/notifications/push-subscriptions',
  async (req, res) => {
    const endpoint = pushEndpoint(req.body?.endpoint)
    await q(
      'delete from admin.push_subscriptions where user_id=$1 and endpoint=$2',
      [req.user.id, endpoint]
    )
    res.json({ ok: true })
  }
)
app.get('/api/notifications', feature('crm'), async (req, res) => {
  const preference = (await one(
    'select reminders,reminder_days,account_events from admin.preferences where user_id=$1',
    [req.user.id]
  )) || { reminders: true, reminder_days: 1, account_events: true }
  const endDate = new Date(Date.now() + 7 * 3600000 + Number(preference.reminder_days || 0) * 86400000)
    .toISOString()
    .slice(0, 10)
  const [reminders, events] = await Promise.all([
    q(
      "select c.id,c.name,c.followup_date,c.status,c.note,(n.customer_id is not null) as read from admin.customers c left join admin.notification_reads n on n.customer_id=c.id and n.user_id=c.user_id and n.followup_date=c.followup_date where c.user_id=$1 and c.followup_date between $2 and $3 and c.status not in ('Đã giải ngân','Không duyệt') order by c.followup_date limit 100",
      [req.user.id, today(), endDate]
    ),
    q(
      "select id,kind,title,body,url,created_at,read_at from admin.notification_events where user_id=$1 and kind<>'followup_due' order by created_at desc limit 100",
      [req.user.id]
    )
  ])
  const items = [
    ...(preference.reminders ? reminders.rows.map(item => ({
      ...item,
      type: 'followup',
      created_at: item.followup_date + 'T12:00:00.000Z'
    })) : []),
    ...events.rows.filter(item => preference.account_events || item.kind !== 'account').map(item => ({
      ...item,
      type: 'system',
      read: !!item.read_at
    }))
  ]
  items.sort(
    (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)
  )
  res.json(items)
})
app.post('/api/notifications/read', feature('crm'), async (req, res) => {
  const customerId = req.body?.customerId == null ? null : id(req.body.customerId)
  const followupDate = req.body?.followupDate ? date(req.body.followupDate) : null
  if (customerId && followupDate) {
    await q(
      'insert into admin.notification_reads(user_id,customer_id,followup_date) values($1,$2,$3) on conflict(user_id,customer_id,followup_date) do nothing',
      [req.user.id, customerId, followupDate]
    )
  } else {
  const preference = (await one(
    'select reminder_days from admin.preferences where user_id=$1',
    [req.user.id]
  )) || { reminder_days: 1 }
  const endDate = new Date(Date.now() + 7 * 3600000 + Number(preference.reminder_days) * 86400000)
    .toISOString()
    .slice(0, 10)
  await q(
    "insert into admin.notification_reads(user_id,customer_id,followup_date) select user_id,id,followup_date from admin.customers where user_id=$1 and followup_date between $2 and $3 and status not in ('Đã giải ngân','Không duyệt') on conflict(user_id,customer_id,followup_date) do nothing",
    [req.user.id, today(), endDate]
  )
  await q(
    'update admin.notification_events set read_at=$1 where user_id=$2 and read_at is null',
    [stamp(), req.user.id]
  )
  }
  res.json({ ok: true })
})
app.get('/api/notifications/:id/detail', feature('crm'), async (req, res) => {
  const event = await one(
    'select id,kind,title,body,url,created_at,read_at from admin.notification_events where id=$1 and user_id=$2',
    [id(req.params.id), req.user.id]
  )
  if (!event) throw fail(404, 'Không tìm thấy thông báo')
  res.json(event)
})
app.patch('/api/notifications/:id/read', feature('crm'), async (req, res) => {
  const r = await q(
    'update admin.notification_events set read_at=$1 where id=$2 and user_id=$3 and read_at is null',
    [stamp(), id(req.params.id), req.user.id]
  )
  if (!r.rowCount) throw fail(404, 'Không tìm thấy thông báo')
  res.json({ ok: true })
})
app.delete('/api/notifications/:id', feature('crm'), async (req, res) => {
  const r = await q(
    'delete from admin.notification_events where id=$1 and user_id=$2',
    [id(req.params.id), req.user.id]
  )
  if (!r.rowCount) throw fail(404, 'Không tìm thấy thông báo')
  res.json({ ok: true })
})
app.get('/api/settings', async (req, res) =>
  res.json(
    (await one(
      'select dark,reminders,reminder_days,account_events from admin.preferences where user_id=$1',
      [req.user.id]
    )) || { dark: false, reminders: true, reminder_days: 1, account_events: true }
  )
)
app.put('/api/settings', async (req, res) => {
  const { dark, reminders, reminder_days, account_events } = req.body
  check(typeof dark === 'boolean' && typeof reminders === 'boolean')
  check(typeof account_events === 'boolean')
  check(Number.isInteger(reminder_days) && reminder_days >= 0 && reminder_days <= 30)
  await q(
    'insert into admin.preferences(user_id,dark,reminders,reminder_days,account_events) values($1,$2,$3,$4,$5) on conflict(user_id) do update set dark=excluded.dark,reminders=excluded.reminders,reminder_days=excluded.reminder_days,account_events=excluded.account_events',
    [req.user.id, dark, reminders, reminder_days, account_events]
  )
  res.json({ ok: true })
})
app.use('/api/admin', admin)
app.get('/api/admin/bonus/config', async (req, res) => {
  const rows = await q(
    'select scheme_code,version,name,effective_from,effective_to,active,config,created_at from admin.bonus_schemes order by scheme_code,version desc'
  )
  res.json(rows.rows.map(x => ({ ...x, config: parseStoredJson(x.config) })))
})
app.put('/api/admin/bonus/config/:scheme', async (req, res) => {
  const scheme = String(req.params.scheme || '').toUpperCase(),
    b = req.body
  check(['MC', 'DL'].includes(scheme), 'Scheme không hợp lệ')
  const expectedVersion = int(b.expectedVersion, 1, 2147483646),
    effectiveFrom = date(b.effectiveFrom)
  check(
    effectiveFrom.endsWith('-01'),
    'Ngày hiệu lực chính sách phải là ngày đầu tháng'
  )
  let config
  try {
    config = validateBonusConfig(b.config, scheme)
    config.effectiveFrom = effectiveFrom
  } catch (e) {
    throw fail(400, e.message)
  }
  const result = await tx(async c => {
    const current = await one(
      'select version,effective_from from admin.bonus_schemes where scheme_code=$1 and active=true' +
        lock,
      [scheme],
      c
    )
    if (!current || Number(current.version) !== expectedVersion)
      throw fail(409, 'Cấu hình đã thay đổi, vui lòng tải lại')
    if (effectiveFrom <= String(current.effective_from).slice(0, 10))
      throw fail(
        400,
        'Ngày hiệu lực mới phải sau ngày hiệu lực của phiên bản hiện tại'
      )
    const next = expectedVersion + 1
    await c.query(
      'update admin.bonus_schemes set active=false,effective_to=$1 where scheme_code=$2 and active=true',
      [
        new Date(new Date(effectiveFrom + 'T00:00:00Z').getTime() - 86400000)
          .toISOString()
          .slice(0, 10),
        scheme
      ]
    )
    const configValue = sqlite ? '$5' : '$5::jsonb'
    const row = await one(
      `insert into admin.bonus_schemes(scheme_code,version,name,effective_from,active,config,created_by,created_at) values($1,$2,$3,$4,true,${configValue},$6,$7) returning scheme_code,version,name,effective_from,active`,
      [
        scheme,
        next,
        text(config.name, 150, true),
        effectiveFrom,
        JSON.stringify(config),
        req.user.id,
        stamp()
      ],
      c
    )
    await audit(c, req.user.id, 'update_bonus_scheme', scheme + ' v' + next)
    return row
  })
  res.json(result)
})
app.get('/api/admin/bonus/history', async (req, res) => {
  const p = int(Number(req.query.page || 1), 1, 100000)
  const rows = await q(
    'select b.id,b.user_id,u.username,u.name,b.period,b.scheme_code,b.scheme_version,b.total_amount,b.created_at from admin.bonus_calculations b join admin.users u on u.id=b.user_id order by b.id desc limit 50 offset $1',
    [(p - 1) * 50]
  )
  res.json(
    rows.rows.map(x => ({ ...x, id: String(x.id), user_id: String(x.user_id) }))
  )
})
app.get('/api/admin/dashboard', async (req, res) => {
  const users = (await q(join + " where u.role='user'")).rows.map(publicUser),
    first = today().slice(0, 7) + '-01',
    start = new Date(first + 'T00:00:00+07:00').toISOString(),
    six = new Date(start)
  six.setUTCMonth(six.getUTCMonth() - 5)
  const pays = (
      await q('select amount,paid_at from admin.payments where paid_at>=$1', [
        six.toISOString()
      ])
    ).rows,
    series = {}
  for (const p of pays) {
    const m = new Date(Date.parse(p.paid_at) + 7 * 3600000)
      .toISOString()
      .slice(0, 7)
    series[m] = (series[m] || 0) + Number(p.amount)
  }
  res.json({
    total: users.length,
    active: users.filter(x => x.active && x.subscribed).length,
    soon: users.filter(
      x =>
        x.active &&
        x.subscribed &&
        Date.parse(x.expiresAt) <= Date.now() + 7 * 86400000
    ).length,
    inactive: users.filter(x => !x.active || !x.subscribed).length,
    revenue: series[first.slice(0, 7)] || 0,
    payments: pays.filter(x => x.paid_at >= start).length,
    series: Object.entries(series)
      .sort()
      .map(([month_key, revenue]) => ({ month_key, revenue }))
  })
})
app.get('/api/admin/plans', async (req, res) =>
  res.json((await q('select * from admin.plans order by id')).rows)
)
function planInput (b) {
  check(
    Array.isArray(b.features) &&
      b.features.every(f => F.includes(f)) &&
      typeof b.active === 'boolean'
  )
  return [
    text(b.name, 60, true),
    int(b.price, 0, 1e8),
    int(b.maxSessions, 1, 10),
    [...new Set(b.features)],
    b.active
  ]
}
app.post('/api/admin/plans', async (req, res) =>
  res.status(201).json(
    await tx(async c => {
      const r = await one(
        'insert into admin.plans(name,price,max_sessions,features,active) values($1,$2,$3,$4,$5) returning id',
        planInput(req.body),
        c
      )
      await audit(c, req.user.id, 'create_plan', r.id)
      return r
    })
  )
)
app.patch('/api/admin/plans/:id', async (req, res) => {
  await tx(async c => {
    const r = await c.query(
      'update admin.plans set name=$1,price=$2,max_sessions=$3,features=$4,active=$5 where id=$6',
      [...planInput(req.body), id(req.params.id)]
    )
    if (!r.rowCount) throw fail(404, 'Không tìm thấy gói')
    await audit(c, req.user.id, 'update_plan', req.params.id)
  })
  res.json({ ok: true })
})
app.get('/api/admin/users', async (req, res) => {
  const page = int(Number(req.query.page || 1), 1, 100000),
    search =
      '%' +
      String(req.query.search || '')
        .toLowerCase()
        .slice(0, 100) +
      '%',
    w =
      " where u.role='user' and (lower(u.username) like $1 or lower(u.name) like $1)"
  const n = await one('select count(*) n from admin.users u' + w, [search])
  res.json({
    items: (
      await q(join + w + ' order by u.id desc limit 20 offset $2', [
        search,
        (page - 1) * 20
      ])
    ).rows.map(publicUser),
    total: Number(n.n),
    page
  })
})
app.post('/api/admin/users', async (req, res) => {
  const b = req.body,
    u = normalizeUsername(b.username)
  check(
    usernameValid(u) && passwordValid(b.password),
    'Username hoặc mật khẩu không hợp lệ'
  )
  const h = await hashPassword(b.password),
    p = id(b.planId),
    days = int(b.trialDays, 0, 365)
  check(b.permissions === undefined || b.permissions === null ||
    (Array.isArray(b.permissions) && b.permissions.every(f => F.includes(f))),
    'Danh sách quyền không hợp lệ')
  res.status(201).json(
    await tx(async c => {
      check(
        await one(
          'select id from admin.plans where id=$1 and active=true',
          [p],
          c
        ),
        'Gói không hoạt động'
      )
      const r = await one(
        'insert into admin.users(username,name,password_hash,plan_id,expires_at,permissions,created_at) values($1,$2,$3,$4,$5,$6,$7) returning id',
        [u, text(b.name, 100, true), h, p, future(days),
         b.permissions == null ? null : [...new Set(b.permissions)], stamp()],
        c
      )
      await audit(c, req.user.id, 'create_user', r.id)
      return r
    })
  )
})
app.patch('/api/admin/users/:id', async (req, res) => {
  const uid = id(req.params.id),
    b = req.body
  check(typeof b.active === 'boolean')
  check(b.permissions === undefined || b.permissions === null ||
    (Array.isArray(b.permissions) && b.permissions.every(f => F.includes(f))),
    'Danh sách quyền không hợp lệ')
  const changed = await tx(async c => {
    const current = await one(
      "select active from admin.users where id=$1 and role='user'" + lock,
      [uid],
      c
    )
    if (!current) throw fail(404, 'Không tìm thấy tài khoản')
    const r = await c.query(
      "update admin.users set name=$1,active=$2,permissions=$3 where id=$4 and role='user'",
      [text(b.name, 100, true), b.active,
       b.permissions === undefined ? null : (b.permissions === null ? null : [...new Set(b.permissions)]),
       uid]
    )
    if (!r.rowCount) throw fail(404, 'Không tìm thấy tài khoản')
    if (!b.active)
      await c.query('delete from admin.sessions where user_id=$1', [uid])
    await audit(c, req.user.id, 'update_user', uid)
    return Boolean(current.active) !== b.active
  })
  if (changed)
    await notifyUser(uid, {
      kind: b.active ? 'account_activated' : 'account_deactivated',
      title: b.active ? 'Tài khoản đã được kích hoạt' : 'Tài khoản đã bị khóa',
      body: b.active
        ? 'Bạn có thể đăng nhập lại vào HD Rate Pro.'
        : 'Vui lòng liên hệ quản trị viên để được hỗ trợ.',
      dedupeKey: 'account-status:' + uid + ':' + token()
    })
  res.json({ ok: true })
})
app.post('/api/admin/users/:id/reset', async (req, res) => {
  const uid = id(req.params.id)
  check(passwordValid(req.body.password), 'Mật khẩu cần 12 ký tự')
  const h = await hashPassword(req.body.password)
  await tx(async c => {
    const r = await c.query(
      "update admin.users set password_hash=$1,must_change=true where id=$2 and role='user'",
      [h, uid]
    )
    if (!r.rowCount) throw fail(404, 'Không tìm thấy tài khoản')
    await c.query('delete from admin.sessions where user_id=$1', [uid])
    await audit(c, req.user.id, 'reset_password', uid)
  })
  res.json({ ok: true })
})
app.get('/api/admin/users/:id/sessions', async (req, res) =>
  res.json(
    (
      await q(
        "select s.id,s.device,s.created_at,s.last_seen,s.expires_at from admin.sessions s join admin.users u on u.id=s.user_id where u.id=$1 and u.role='user' and s.expires_at>$2",
        [id(req.params.id), stamp()]
      )
    ).rows
  )
)
app.delete('/api/admin/users/:id/sessions', async (req, res) => {
  await tx(async c => {
    await c.query(
      "delete from admin.sessions where user_id in (select id from admin.users where id=$1 and role='user')",
      [id(req.params.id)]
    )
    await audit(c, req.user.id, 'revoke_sessions', req.params.id)
  })
  res.json({ ok: true })
})
app.post('/api/admin/users/:id/renew', async (req, res) => {
  const uid = id(req.params.id),
    b = req.body,
    m = int(b.months, 0, 24),
    d = int(b.days, 0, 365),
    amount = int(b.amount),
    reference = text(b.reference, 100, true)
  check(m + d > 0, 'Số tháng hoặc ngày phải lớn hơn 0')
  const result = await tx(async c => {
    const u = await one(
      "select * from admin.users where id=$1 and role='user'" + lock,
      [uid],
      c
    )
    if (!u) throw fail(404, 'Không tìm thấy tài khoản')
    const p = await one(
      'select * from admin.plans where id=$1 and active=true',
      [id(b.planId)],
      c
    )
    check(p, 'Gói không hoạt động')
    const base =
        Date.parse(u.expires_at) > Date.now() ? u.expires_at : stamp(),
      end = plus(base, m, d)
    await c.query(
      'update admin.users set plan_id=$1,expires_at=$2 where id=$3',
      [p.id, end, uid]
    )
    await c.query(
      'insert into admin.payments(user_id,admin_id,plan_id,plan_name,amount,months,days,previous_expiry,new_expiry,reference,note,paid_at) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)',
      [
        uid,
        req.user.id,
        p.id,
        p.name,
        amount,
        m,
        d,
        u.expires_at,
        end,
        reference,
        text(b.note || '', 300),
        stamp()
      ]
    )
    await audit(c, req.user.id, 'renew', uid)
    return { expires_at: end }
  })
  await notifyUser(uid, {
    kind: 'subscription_renewed',
    title: 'Gói thuê bao đã được gia hạn',
    body:
      'Tài khoản của bạn được gia hạn đến ' +
      result.expires_at.slice(0, 10) +
      '.',
    dedupeKey: 'subscription-renewal:' + reference
  })
  res.json(result)
})
app.get('/api/admin/payments', async (req, res) =>
  res.json(
    (
      await q(
        'select p.*,u.username from admin.payments p join admin.users u on u.id=p.user_id order by p.id desc limit 50 offset $1',
        [(int(Number(req.query.page || 1), 1, 100000) - 1) * 50]
      )
    ).rows
  )
)
app.get('/api/admin/config', async (req, res) => {
  const kinds = ['rates', 'documents', 'links', 'schedule']
  const items = await Promise.all(
    kinds.map(async key => {
      if (isRelationalConfig(key)) {
        const result = await getConfig(key)
        return {
          key,
          source: result.revision ? 'database' : 'not_configured',
          count: Object.keys(result.value).length,
          revision: result.revision,
          updatedAt: result.updatedAt
        }
      }
      const result = await one(
        'select value,updated_at from admin.private_config where key=$1',
        [key]
      )
      const value = Array.isArray(result?.value) ? result.value : null
      return {
        key,
        source: value ? 'database' : 'not_configured',
        count: value ? value.length : 0,
        updatedAt: result?.updated_at || null
      }
    })
  )
  res.json({
    enabled: true,
    scheduleEnabled: items.some(
      x => x.key === 'schedule' && x.source === 'database'
    ),
    engine: sqlite ? 'sqlite' : 'postgresql',
    addressConfigured: !!process.env.ADDRESS_API_KEY,
    items
  })
})
app.get('/api/admin/config/:key', async (req, res) => {
  const key = req.params.key
  if (key === 'schedule') {
    const current = await one(
      'select value,updated_at from admin.private_config where key=$1',
      [key]
    )
    const updatedAt = current?.updated_at
      ? new Date(current.updated_at).toISOString()
      : null
    return res.json({
      value: Array.isArray(current?.value) ? current.value : [],
      revision: updatedAt,
      updatedAt
    })
  }
  if (!isRelationalConfig(key))
    throw fail(404, 'Không tìm thấy cấu hình quan hệ')
  res.json(await getConfig(key))
})
app.put('/api/admin/config/:key', async (req, res) => {
  const key = req.params.key
  check(
    req.body.confirmPermission === true,
    'Cần xác nhận quyền sử dụng dữ liệu'
  )
  if (isRelationalConfig(key)) {
    const revision = int(req.body.revision, 0, 2147483646)
    const result = await tx(async c => {
      const data = await replaceConfig(c, key, req.body.value, revision)
      await audit(c, req.user.id, 'update_config', key)
      return data
    })
    return res.json({ ok: true, ...result })
  }
  let value
  try {
    value = validatedConfig(key, req.body.value)
  } catch (e) {
    throw fail(400, e.message)
  }
  let updatedAt
  await tx(async c => {
    const current =
      key === 'schedule'
        ? await one(
            'select updated_at from admin.private_config where key=$1' + lock,
            [key],
            c
          )
        : null
    if (key === 'schedule' && req.body.revision !== undefined) {
      const currentRevision = current?.updated_at
        ? new Date(current.updated_at).toISOString()
        : null
      if ((req.body.revision ?? null) !== currentRevision)
        throw fail(409, 'Lịch vừa được cập nhật. Vui lòng tải lại trước khi lưu.')
    }
    updatedAt = new Date(
      Math.max(
        Date.now(),
        current?.updated_at ? new Date(current.updated_at).getTime() + 1 : 0
      )
    ).toISOString()
    await c.query(
      'insert into admin.private_config(key,value,updated_at) values($1,$2,$3) on conflict(key) do update set value=excluded.value,updated_at=excluded.updated_at',
      [key, JSON.stringify(value), updatedAt]
    )
    await audit(c, req.user.id, 'update_config', key)
  })
  res.json({
    ok: true,
    count: Array.isArray(value) ? value.length : Object.keys(value).length,
    revision: updatedAt,
    updatedAt
  })
})
app.get('/api/admin/audit', async (req, res) =>
  res.json(
    (
      await q(
        'select a.*,u.username from admin.audit a left join admin.users u on u.id=a.actor_id order by a.id desc limit 100'
      )
    ).rows
  )
)
app.use('/api', (req, res) =>
  res.status(404).json({ error: 'API không tồn tại' })
)
app.get('/pricing', (req, res) =>
  res.sendFile(
    fileURLToPath(
      new URL('../../frontend/public/pricing.html', import.meta.url)
    )
  )
)
app.use(
  express.static(
    fileURLToPath(new URL('../../frontend/public', import.meta.url)),
    { dotfiles: 'deny' }
  )
)
app.use((err, req, res, next) => {
  if (
    err.code === '23505' ||
    String(err.message).includes('UNIQUE constraint failed')
  )
    return res.status(409).json({ error: 'Tên hoặc mã giao dịch đã tồn tại' })
  if (err.status && err.status < 600)
    return res.status(err.status).json({ error: err.message })
  console.error(
    'Request failed:',
    err.code || err.name,
    process.env.DEBUG_ERRORS === 'true' ? err.message : ''
  )
  res.status(500).json({ error: 'Lỗi hệ thống, vui lòng thử lại' })
})
if (process.env.AUTO_MIGRATE !== 'false') {
  await migrate()
  await migrateLegacyConfig()
}
const notificationSweep = setInterval(() => {
  publishDueFollowups().catch(error =>
    console.error('Notification schedule failed', error.message)
  )
}, 60000)
notificationSweep.unref()
publishDueFollowups().catch(error =>
  console.error('Notification schedule failed', error.message)
)
const server = app.listen(port, process.env.HOST || '0.0.0.0', () =>
  console.log(
    'HD RATE PRO v3.3.1 · http://localhost:' +
      port +
      ' · ' +
      (sqlite ? 'SQLite' : 'PostgreSQL')
  )
)
for (const sig of ['SIGINT', 'SIGTERM'])
  process.on(sig, () =>
    server.close(async () => {
      clearInterval(notificationSweep)
      await pool.end()
      process.exit(0)
    })
  )
