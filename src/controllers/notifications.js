export function createNotificationController (service) {
  return {
    pushConfig: (req, res) => res.json(service.pushConfig()),

    subscribe: async (req, res) => {
      await service.subscribe(req.user.id, req.body?.subscription)
      res.status(201).json({ ok: true })
    },

    unsubscribe: async (req, res) => {
      await service.unsubscribe(req.user.id, req.body?.endpoint)
      res.json({ ok: true })
    },

    list: async (req, res) =>
      res.json(await service.list(req.user.id)),

    markRead: async (req, res) => {
      await service.markRead(req.user.id, req.body)
      res.json({ ok: true })
    },

    detail: async (req, res) =>
      res.json(await service.detail(req.params.id, req.user.id)),

    markEventRead: async (req, res) => {
      await service.markEventRead(req.params.id, req.user.id)
      res.json({ ok: true })
    },

    deleteEvent: async (req, res) => {
      await service.deleteEvent(req.params.id, req.user.id)
      res.json({ ok: true })
    },

    settings: async (req, res) =>
      res.json(await service.settings(req.user.id)),

    updateSettings: async (req, res) => {
      await service.updateSettings(req.user.id, req.body)
      res.json({ ok: true })
    }
  }
}
