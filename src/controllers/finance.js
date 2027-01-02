export function createFinanceController (service) {
  return {
    packages: async (req, res) => res.json(await service.packages()),
    calculate: async (req, res) =>
      res.json(await service.calculate(req.body)),
    suggestions: async (req, res) =>
      res.json(await service.suggestions(req.body)),
    age: (req, res) => res.json(service.age(req.body.dob)),
    documents: async (req, res) =>
      res.json(await service.documents(req.body))
  }
}
