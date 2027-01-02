import { date as validateDate, fail, id, text, check } from '../lib/http.js'
import { stamp } from '../lib/time.js'

const reminderEndDate = days =>
  new Date(Date.now() + 7 * 3600000 + Number(days || 0) * 86400000)
    .toISOString()
    .slice(0, 10)

function validatePushEndpoint (value) {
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

export function createNotificationService ({
  model,
  pushConfigured,
  pushPublicKey,
  today
}) {
  return {
    pushConfig () {
      return {
        enabled: pushConfigured,
        publicKey: pushConfigured ? pushPublicKey : null
      }
    },

    async subscribe (userId, subscription) {
      if (!pushConfigured)
        throw fail(503, 'Thông báo push chưa được cấu hình trên máy chủ')
      const endpoint = validatePushEndpoint(subscription?.endpoint),
        p256dh = text(subscription?.keys?.p256dh, 256, true),
        auth = text(subscription?.keys?.auth, 256, true)
      check(
        /^[A-Za-z0-9_-]+$/.test(p256dh) &&
          /^[A-Za-z0-9_-]+$/.test(auth),
        'Khóa push không hợp lệ'
      )
      await model.savePushSubscription(userId, endpoint, p256dh, auth, stamp())
    },

    async unsubscribe (userId, endpoint) {
      await model.removePushSubscription(userId, validatePushEndpoint(endpoint))
    },

    async list (userId) {
      const preferences =
        (await model.getPreferences(userId)) || {
          reminders: true,
          reminder_days: 1,
          account_events: true
        }
      const [reminders, events] = await Promise.all([
        model.listReminders(
          userId,
          today(),
          reminderEndDate(preferences.reminder_days)
        ),
        model.listEvents(userId)
      ])
      const items = [
        ...(preferences.reminders
          ? reminders.rows.map(item => ({
              ...item,
              type: 'followup',
              created_at: item.followup_date + 'T12:00:00.000Z'
            }))
          : []),
        ...events.rows
          .filter(
            item => preferences.account_events || item.kind !== 'account'
          )
          .map(item => ({ ...item, type: 'system', read: !!item.read_at }))
      ]
      items.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
      return items
    },

    async markRead (userId, body) {
      const customerId = body?.customerId == null ? null : id(body.customerId),
        followupDate = body?.followupDate
          ? validateDate(body.followupDate)
          : null
      if (customerId && followupDate) {
        await model.markReminderRead(userId, customerId, followupDate)
      } else {
        const preferences =
          (await model.getPreferences(userId)) || { reminder_days: 1 }
        await model.markRemindersReadThrough(
          userId,
          today(),
          reminderEndDate(preferences.reminder_days)
        )
        await model.markAllEventsRead(userId, stamp())
      }
    },

    async detail (eventId, userId) {
      const event = await model.getEvent(id(eventId), userId)
      if (!event) throw fail(404, 'Không tìm thấy thông báo')
      return event
    },

    async markEventRead (eventId, userId) {
      const result = await model.markEventRead(id(eventId), userId, stamp())
      if (!result.rowCount) throw fail(404, 'Không tìm thấy thông báo')
    },

    async deleteEvent (eventId, userId) {
      const result = await model.deleteEvent(id(eventId), userId)
      if (!result.rowCount) throw fail(404, 'Không tìm thấy thông báo')
    },

    async settings (userId) {
      return (
        (await model.getSettings(userId)) || {
          dark: false,
          reminders: true,
          reminder_days: 1,
          account_events: true
        }
      )
    },

    async updateSettings (userId, settings) {
      const { dark, reminders, reminder_days, account_events } = settings
      check(typeof dark === 'boolean' && typeof reminders === 'boolean')
      check(typeof account_events === 'boolean')
      check(
        Number.isInteger(reminder_days) &&
          reminder_days >= 0 &&
          reminder_days <= 30
      )
      await model.saveSettings(userId, settings)
    }
  }
}
