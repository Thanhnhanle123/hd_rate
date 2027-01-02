export function createCustomerController (service) {
  return {
    list: async (req, res) =>
      res.json(await service.list(req.user.id, req.query)),

    create: async (req, res) =>
      res.status(201).json(await service.create(req.user.id, req.body)),

    get: async (req, res) =>
      res.json(await service.get(req.params.id, req.user.id)),

    update: async (req, res) => {
      await service.update(req.params.id, req.user.id, req.body)
      res.json({ ok: true })
    },

    remove: async (req, res) => {
      await service.remove(req.params.id, req.user.id)
      res.json({ ok: true })
    },

    dashboard: async (req, res) =>
      res.json(await service.dashboard(req.user.id, req.query.month)),

    getTarget: async (req, res) =>
      res.json(await service.getTarget(req.user.id, req.params.month)),

    saveTarget: async (req, res) => {
      await service.saveTarget(req.user.id, req.params.month, req.body)
      res.json({ ok: true })
    }
  }
}
