const attachAdminStoryArcsSettingsRoutes = require('../../../../server/routes/admin/story-arcs-settings');

function buildRouter() {
  const handlers = {};
  const router = {
    post: jest.fn((path, ...args) => { handlers[`POST ${path}`] = args; })
  };
  return { router, handlers };
}

function buildDeps(overrides = {}) {
  return {
    saveSetting: jest.fn().mockResolvedValue(),
    setReadingOrdersIntervalDays: jest.fn(),
    setReadingOrdersMode: jest.fn(),
    rearmStoryArcsSync: jest.fn(),
    requireAdmin: jest.fn((req, res, next) => next()),
    formatErrorMessage: (err) => err.message,
    ...overrides
  };
}

function buildRes() {
  return { json: jest.fn(), status: jest.fn().mockReturnThis() };
}

describe('POST /api/v1/settings/story-arcs', () => {
  test('is guarded by requireAdmin', () => {
    const { router, handlers } = buildRouter();
    const deps = buildDeps();
    attachAdminStoryArcsSettingsRoutes(router, deps);
    const chain = handlers['POST /api/v1/settings/story-arcs'];
    expect(chain[0]).toBe(deps.requireAdmin);
  });

  test('saves only story arcs settings and re-arms the scheduler', async () => {
    const { router, handlers } = buildRouter();
    const deps = buildDeps();
    attachAdminStoryArcsSettingsRoutes(router, deps);
    const handler = handlers['POST /api/v1/settings/story-arcs'].at(-1);
    const res = buildRes();

    await handler({ body: { readingOrdersIntervalDays: 14.4, readingOrdersMode: 'collected' } }, res);

    expect(deps.setReadingOrdersIntervalDays).toHaveBeenCalledWith(14);
    expect(deps.setReadingOrdersMode).toHaveBeenCalledWith('collected');
    expect(deps.saveSetting.mock.calls).toEqual([
      ['readingOrdersIntervalDays', 14],
      ['readingOrdersMode', 'collected']
    ]);
    expect(deps.rearmStoryArcsSync).toHaveBeenCalledTimes(1);
    expect(res.json).toHaveBeenCalledWith({ ok: true, readingOrdersIntervalDays: 14, readingOrdersMode: 'collected' });
  });

  test('clamps days and sanitizes mode', async () => {
    const { router, handlers } = buildRouter();
    const deps = buildDeps();
    attachAdminStoryArcsSettingsRoutes(router, deps);
    const handler = handlers['POST /api/v1/settings/story-arcs'].at(-1);
    const res = buildRes();

    await handler({ body: { readingOrdersIntervalDays: 500, readingOrdersMode: 'bogus' } }, res);

    expect(deps.saveSetting).toHaveBeenCalledWith('readingOrdersIntervalDays', 90);
    expect(deps.saveSetting).toHaveBeenCalledWith('readingOrdersMode', 'both');
  });

  test('leaves omitted fields untouched', async () => {
    const { router, handlers } = buildRouter();
    const deps = buildDeps();
    attachAdminStoryArcsSettingsRoutes(router, deps);
    const handler = handlers['POST /api/v1/settings/story-arcs'].at(-1);

    await handler({ body: { readingOrdersIntervalDays: 0 } }, buildRes());

    expect(deps.saveSetting.mock.calls).toEqual([['readingOrdersIntervalDays', 0]]);
    expect(deps.setReadingOrdersMode).not.toHaveBeenCalled();
  });

  test('returns 400 when saving fails', async () => {
    const { router, handlers } = buildRouter();
    const deps = buildDeps({ saveSetting: jest.fn().mockRejectedValue(new Error('disk full')) });
    attachAdminStoryArcsSettingsRoutes(router, deps);
    const handler = handlers['POST /api/v1/settings/story-arcs'].at(-1);
    const res = buildRes();

    await handler({ body: { readingOrdersIntervalDays: 3 } }, res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(deps.rearmStoryArcsSync).not.toHaveBeenCalled();
  });
});
