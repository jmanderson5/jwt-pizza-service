const { EventEmitter } = require('events');

jest.mock('./config', () => ({
  metrics: {
    source: 'jwt-pizza-service-test',
    endpointUrl: 'https://example.com/metrics',
    accountId: '123456',
    apiKey: 'test-key',
  },
}));

describe('JWT Pizza Metrics', () => {
  let metrics;
  let fetchMock;

  beforeEach(() => {
    jest.resetModules();
    jest.useFakeTimers();

    fetchMock = jest.spyOn(global, 'fetch')
      .mockResolvedValue({
        ok: true,
        status: 200,
      });

    jest.spyOn(console, 'log')
      .mockImplementation(() => {});

    jest.spyOn(console, 'error')
      .mockImplementation(() => {});

    metrics = require('./metrics');
  });

  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  function getMetric(name) {
    const calls = fetchMock.mock.calls;
    const lastCall = calls[calls.length - 1];

    const body = JSON.parse(lastCall[1].body);

    return body.resourceMetrics[0]
      .scopeMetrics[0].metrics
      .find((metric) => metric.name === name);
  }

  function getValue(name) {
    const metric = getMetric(name);
    const data = metric.sum || metric.gauge;

    return data.dataPoints[0].asDouble;
  }

  function simulateRequest(method, path, statusCode) {
    const req = {
      method,
      originalUrl: path,
    };

    const res = new EventEmitter();
    res.statusCode = statusCode;

    const next = jest.fn();

    metrics.requestTracker(req, res, next);
    res.emit('finish');

    expect(next).toHaveBeenCalled();
  }

  test('sends a gauge metric to Grafana', async () => {
    await metrics.sendMetricToGrafana(
      'cpu', 50, 'gauge', '%'
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(getValue('cpu')).toBe(50);
  });

  test('sends a cumulative sum metric', async () => {
    await metrics.sendMetricToGrafana(
      'requests', 100, 'sum', '1'
    );

    const metric = getMetric('requests');

    expect(metric.sum.isMonotonic).toBe(true);

    expect(metric.sum.aggregationTemporality)
      .toBe('AGGREGATION_TEMPORALITY_CUMULATIVE');

    expect(getValue('requests')).toBe(100);
  });

  test('tracks HTTP requests by method', () => {
    simulateRequest('GET', '/api/order/menu', 200);
    simulateRequest('PUT', '/api/user', 200);
    simulateRequest('POST', '/api/order', 200);
    simulateRequest('DELETE', '/api/auth', 200);

    metrics.startReporting(async () => 2);

    expect(getValue('jwt_http_requests')).toBe(4);
    expect(getValue('jwt_get_requests')).toBe(1);
    expect(getValue('jwt_put_requests')).toBe(1);
    expect(getValue('jwt_post_requests')).toBe(1);
    expect(getValue('jwt_delete_requests')).toBe(1);
    expect(getValue('jwt_endpoint_count')).toBe(4);
  });

  test('tracks successful and failed logins', () => {
    simulateRequest('PUT', '/api/auth', 200);
    simulateRequest('PUT', '/api/auth', 404);

    metrics.startReporting(async () => 1);

    expect(getValue('jwt_auth_success')).toBe(1);
    expect(getValue('jwt_auth_failure')).toBe(1);
  });

  test('tracks successful pizza purchases', () => {
    metrics.pizzaPurchase(true, 500, [
      { price: 0.05 },
      { price: 0.10 },
    ]);

    metrics.startReporting(async () => 1);

    expect(getValue('jwt_pizzas_sold')).toBe(2);

    expect(getValue('jwt_pizza_revenue'))
      .toBeCloseTo(0.15);

    expect(getValue('jwt_pizza_duration'))
      .toBeCloseTo(0.5);

    expect(getValue('jwt_pizza_count')).toBe(1);
  });

  test('tracks failed pizza purchases', () => {
    metrics.pizzaPurchase(false, 2000);

    metrics.startReporting(async () => 1);

    expect(getValue('jwt_pizza_failures')).toBe(1);
    expect(getValue('jwt_pizzas_sold')).toBe(0);
    expect(getValue('jwt_pizza_revenue')).toBe(0);
    expect(getValue('jwt_pizza_duration')).toBe(2);
  });

  test('reports CPU and memory utilization', () => {
    metrics.startReporting(async () => 0);

    const cpu = getValue('jwt_cpu');
    const memory = getValue('jwt_memory');

    expect(cpu).toBeGreaterThanOrEqual(0);
    expect(cpu).toBeLessThanOrEqual(100);

    expect(memory).toBeGreaterThanOrEqual(0);
    expect(memory).toBeLessThanOrEqual(100);
  });

  test('periodically reports active users', async () => {
    const getActiveUsers = jest.fn()
      .mockResolvedValue(3);

    metrics.startReporting(getActiveUsers);

    await jest.advanceTimersByTimeAsync(10000);

    expect(getValue('jwt_active_users')).toBe(3);

    expect(fetchMock.mock.calls.length)
      .toBeGreaterThanOrEqual(2);
  });

  test('handles unsuccessful Grafana responses', async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 401,
    });

    await metrics.sendMetricToGrafana(
      'cpu', 50, 'gauge', '%'
    );

    expect(console.error).toHaveBeenCalledWith(
      'Grafana metrics error:', 401
    );
  });

  test('handles network errors', async () => {
    fetchMock.mockRejectedValue(
      new Error('Network unavailable')
    );

    await metrics.sendMetricToGrafana(
      'cpu', 50, 'gauge', '%'
    );

    expect(console.error).toHaveBeenCalledWith(
      'Error sending metrics:',
      'Network unavailable'
    );
  });

  test('handles active user database errors', async () => {
    metrics.startReporting(
      jest.fn().mockRejectedValue(
        new Error('Database unavailable')
      )
    );

    await jest.advanceTimersByTimeAsync(10000);

    expect(console.error).toHaveBeenCalledWith(
      'Unable to count active users:',
      'Database unavailable'
    );
  });
});