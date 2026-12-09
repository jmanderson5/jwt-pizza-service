const os = require('os');
const config = require('./config').metrics;

const startTime = (BigInt(Date.now()) * 1000000n).toString();
const instance = os.hostname();

// Cumulative application counters
const counters = {
  httpRequests: 0,
  getRequests: 0,
  putRequests: 0,
  postRequests: 0,
  deleteRequests: 0,

  authSuccess: 0,
  authFailure: 0,

  pizzasSold: 0,
  pizzaFailures: 0,
  pizzaRevenue: 0,

  endpointDuration: 0,
  endpointCount: 0,

  pizzaDuration: 0,
  pizzaCount: 0,
};

let activeUsers;
let reporting = false;
let checkingUsers = false;
let timer;

// Track HTTP requests and authentication attempts
function requestTracker(req, res, next) {
  const start = performance.now();

  res.on('finish', () => {
    counters.httpRequests++;

    switch (req.method) {
      case 'GET':
        counters.getRequests++;
        break;
      case 'PUT':
        counters.putRequests++;
        break;
      case 'POST':
        counters.postRequests++;
        break;
      case 'DELETE':
        counters.deleteRequests++;
        break;
    }

    counters.endpointDuration +=
      (performance.now() - start) / 1000;

    counters.endpointCount++;

    const path = req.originalUrl.split('?')[0]
      .replace(/\/$/, '');

    if (req.method === 'PUT' && path === '/api/auth') {
      if (res.statusCode >= 200 && res.statusCode < 300) {
        counters.authSuccess++;
      } else {
        counters.authFailure++;
      }
    }
  });

  next();
}

// Record the result of a pizza factory request
function pizzaPurchase(success, latencyMs, items = []) {
  counters.pizzaDuration += latencyMs / 1000;
  counters.pizzaCount++;

  if (success) {
    counters.pizzasSold += items.length;

    counters.pizzaRevenue += items.reduce(
      (total, item) => total + (Number(item.price) || 0),
      0
    );
  } else {
    counters.pizzaFailures++;
  }
}

// CPU usage
function cpuSnapshot() {
  let idle = 0;
  let total = 0;

  for (const cpu of os.cpus()) {
    idle += cpu.times.idle;

    total += Object.values(cpu.times).reduce(
      (sum, value) => sum + value,
      0
    );
  }

  return { idle, total };
}

let previousCpu = cpuSnapshot();

function getCpuUsagePercentage() {
  const current = cpuSnapshot();

  const idle = current.idle - previousCpu.idle;
  const total = current.total - previousCpu.total;

  previousCpu = current;

  if (total <= 0) return 0;

  return Math.max(
    0,
    Math.min(100, (1 - idle / total) * 100)
  );
}

// Memory usage
function getMemoryUsagePercentage() {
  return (
    (os.totalmem() - os.freemem()) /
    os.totalmem()
  ) * 100;
}

// Build an OpenTelemetry metric
function makeMetric(
  name,
  value,
  type,
  unit,
  source = config?.source
) {
  const point = {
    asDouble: value,
    timeUnixNano: (
      BigInt(Date.now()) * 1000000n
    ).toString(),
    attributes: [
      {
        key: 'source',
        value: { stringValue: source },
      },
      {
        key: 'instance',
        value: { stringValue: instance },
      },
    ],
  };

  const data = {
    dataPoints: [point],
  };

  if (type === 'sum') {
    point.startTimeUnixNano = startTime;

    data.aggregationTemporality =
      'AGGREGATION_TEMPORALITY_CUMULATIVE';

    data.isMonotonic = true;
  }

  return {
    name,
    unit,
    [type]: data,
  };
}

// Send metrics to Grafana in one HTTP request
async function sendMetrics(metrics) {
  if (!config?.endpointUrl ||
      !config?.accountId ||
      !config?.apiKey) {
    return;
  }

  const body = {
    resourceMetrics: [
      {
        scopeMetrics: [
          { metrics },
        ],
      },
    ],
  };

  const credentials = Buffer.from(
    `${config.accountId}:${config.apiKey}`
  ).toString('base64');

  try {
    const response = await fetch(config.endpointUrl, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${credentials}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    });

    if (!response.ok) {
      console.error(
        'Grafana metrics error:',
        response.status
      );
    } else {
      console.log(`Pushed ${metrics.length} metrics`);
    }
  } catch (error) {
    console.error(
      'Error sending metrics:',
      error.message
    );
  }
}

// Preserve support for our previous simulator
function sendMetricToGrafana(
  name,
  value,
  type,
  unit,
  source = 'jwt-pizza-service-sim'
) {
  return sendMetrics([
    makeMetric(name, value, type, unit, source),
  ]);
}

// Report actual application metrics
async function reportMetrics() {
  if (reporting) return;
  reporting = true;

  try {
    const metrics = [
      makeMetric('jwt_http_requests',
        counters.httpRequests, 'sum', '1'),

      makeMetric('jwt_get_requests',
        counters.getRequests, 'sum', '1'),

      makeMetric('jwt_put_requests',
        counters.putRequests, 'sum', '1'),

      makeMetric('jwt_post_requests',
        counters.postRequests, 'sum', '1'),

      makeMetric('jwt_delete_requests',
        counters.deleteRequests, 'sum', '1'),

      makeMetric('jwt_auth_success',
        counters.authSuccess, 'sum', '1'),

      makeMetric('jwt_auth_failure',
        counters.authFailure, 'sum', '1'),

      makeMetric('jwt_cpu',
        getCpuUsagePercentage(), 'gauge', '%'),

      makeMetric('jwt_memory',
        getMemoryUsagePercentage(), 'gauge', '%'),

      makeMetric('jwt_pizzas_sold',
        counters.pizzasSold, 'sum', '1'),

      makeMetric('jwt_pizza_failures',
        counters.pizzaFailures, 'sum', '1'),

      makeMetric('jwt_pizza_revenue',
        counters.pizzaRevenue, 'sum', '1'),

      makeMetric('jwt_endpoint_duration',
        counters.endpointDuration, 'sum', 's'),

      makeMetric('jwt_endpoint_count',
        counters.endpointCount, 'sum', '1'),

      makeMetric('jwt_pizza_duration',
        counters.pizzaDuration, 'sum', 's'),

      makeMetric('jwt_pizza_count',
        counters.pizzaCount, 'sum', '1'),
    ];

    if (activeUsers !== undefined) {
      metrics.push(
        makeMetric(
          'jwt_active_users',
          activeUsers,
          'gauge',
          '1'
        )
      );
    }

    await sendMetrics(metrics);
  } finally {
    reporting = false;
  }
}

// Start periodic reporting
function startReporting(getActiveUsers) {
  if (timer || !config?.endpointUrl) return;

  async function refreshActiveUsers() {
    if (checkingUsers) return;
    checkingUsers = true;

    try {
      activeUsers = await getActiveUsers();
    } catch (error) {
      activeUsers = undefined;
      console.error(
        'Unable to count active users:',
        error.message
      );
    } finally {
      checkingUsers = false;
    }
  }

  function tick() {
    void refreshActiveUsers();
    void reportMetrics();
  }

  tick();

  timer = setInterval(tick, 10000);
  timer.unref();
}

module.exports = {
  requestTracker,
  pizzaPurchase,
  startReporting,
  sendMetricToGrafana,
};