export function createNotificationModel ({ one, q }) {
  return {
    savePushSubscription (userId, endpoint, p256dh, auth, now) {
      return q(
        'insert into admin.push_subscriptions(user_id,endpoint,p256dh,auth,created_at,updated_at) values($1,$2,$3,$4,$5,$5) on conflict(endpoint) do update set user_id=excluded.user_id,p256dh=excluded.p256dh,auth=excluded.auth,updated_at=excluded.updated_at',
        [userId, endpoint, p256dh, auth, now]
      )
    },

    removePushSubscription (userId, endpoint) {
      return q(
        'delete from admin.push_subscriptions where user_id=$1 and endpoint=$2',
        [userId, endpoint]
      )
    },

    getPreferences (userId) {
      return one(
        'select reminders,reminder_days,account_events from admin.preferences where user_id=$1',
        [userId]
      )
    },

    listReminders (userId, start, end) {
      return q(
        "select c.id,c.name,c.followup_date,c.status,c.note,(n.customer_id is not null) as read from admin.customers c left join admin.notification_reads n on n.customer_id=c.id and n.user_id=c.user_id and n.followup_date=c.followup_date where c.user_id=$1 and c.followup_date between $2 and $3 and c.status not in ('Đã giải ngân','Không duyệt') order by c.followup_date limit 100",
        [userId, start, end]
      )
    },

    listEvents (userId) {
      return q(
        "select id,kind,title,body,url,created_at,read_at from admin.notification_events where user_id=$1 and kind<>'followup_due' order by created_at desc limit 100",
        [userId]
      )
    },

    markReminderRead (userId, customerId, followupDate) {
      return q(
        'insert into admin.notification_reads(user_id,customer_id,followup_date) values($1,$2,$3) on conflict(user_id,customer_id,followup_date) do nothing',
        [userId, customerId, followupDate]
      )
    },

    markRemindersReadThrough (userId, start, end) {
      return q(
        "insert into admin.notification_reads(user_id,customer_id,followup_date) select user_id,id,followup_date from admin.customers where user_id=$1 and followup_date between $2 and $3 and status not in ('Đã giải ngân','Không duyệt') on conflict(user_id,customer_id,followup_date) do nothing",
        [userId, start, end]
      )
    },

    markAllEventsRead (userId, now) {
      return q(
        'update admin.notification_events set read_at=$1 where user_id=$2 and read_at is null',
        [now, userId]
      )
    },

    getEvent (eventId, userId) {
      return one(
        'select id,kind,title,body,url,created_at,read_at from admin.notification_events where id=$1 and user_id=$2',
        [eventId, userId]
      )
    },

    markEventRead (eventId, userId, now) {
      return q(
        'update admin.notification_events set read_at=$1 where id=$2 and user_id=$3 and read_at is null',
        [now, eventId, userId]
      )
    },

    deleteEvent (eventId, userId) {
      return q(
        'delete from admin.notification_events where id=$1 and user_id=$2',
        [eventId, userId]
      )
    },

    getSettings (userId) {
      return one(
        'select dark,reminders,reminder_days,account_events from admin.preferences where user_id=$1',
        [userId]
      )
    },

    saveSettings (userId, settings) {
      const { dark, reminders, reminder_days, account_events } = settings
      return q(
        'insert into admin.preferences(user_id,dark,reminders,reminder_days,account_events) values($1,$2,$3,$4,$5) on conflict(user_id) do update set dark=excluded.dark,reminders=excluded.reminders,reminder_days=excluded.reminder_days,account_events=excluded.account_events',
        [userId, dark, reminders, reminder_days, account_events]
      )
    }
  }
}
