// Mock for src/services/index.ts (PalsHub removed in NeuroTorq)
const cacheService = {
  get: jest.fn().mockResolvedValue(null),
  set: jest.fn().mockResolvedValue(undefined),
  delete: jest.fn().mockResolvedValue(undefined),
  clear: jest.fn().mockResolvedValue(undefined),
  has: jest.fn().mockResolvedValue(false),
  size: jest.fn().mockResolvedValue(0),
};

module.exports = {
  cacheService,
};

module.exports.cacheService = cacheService;
