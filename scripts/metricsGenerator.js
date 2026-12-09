const { sendMetricToGrafana } = require('../src/metrics');

let requests = 0;
let latency = 0;

const source = 'jwt-pizza-service-sim';

setInterval(() => {
  const cpuValue = Math.floor(Math.random() * 100) + 1;
  sendMetricToGrafana('cpu', cpuValue, 'gauge', '%', source);

  requests += Math.floor(Math.random() * 200) + 1;
  sendMetricToGrafana('requests', requests, 'sum', '1', source);

  latency += Math.floor(Math.random() * 200) + 1;
  sendMetricToGrafana('latency', latency, 'sum', 'ms', source);
}, 1000);