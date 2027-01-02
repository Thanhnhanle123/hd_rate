import express from 'express'

export function createNotificationRouter ({ controller, feature }) {
  const router = express.Router()

  router.get('/notifications/push-config', controller.pushConfig)
  router.post('/notifications/push-subscriptions', controller.subscribe)
  router.delete('/notifications/push-subscriptions', controller.unsubscribe)
  router.get('/notifications', feature('crm'), controller.list)
  router.post('/notifications/read', feature('crm'), controller.markRead)
  router.get('/notifications/:id/detail', feature('crm'), controller.detail)
  router.patch(
    '/notifications/:id/read',
    feature('crm'),
    controller.markEventRead
  )
  router.delete(
    '/notifications/:id',
    feature('crm'),
    controller.deleteEvent
  )
  router.get('/settings', controller.settings)
  router.put('/settings', controller.updateSettings)

  return router
}
