const config = require('../src/config').logs;

class Logger {
  httpLogger = (req, res, next) => {
    let send = res.send;
    res.send = (resBody) => {
      const logData = {
        authorized: !!req.headers.authorization,
        path: req.originalUrl,
        method: req.method,
        statusCode: res.statusCode,
        reqBody: JSON.stringify(req.body),
        resBody: JSON.stringify(resBody),
      };
      const level = this.statusToLogLevel(res.statusCode);
      this.log(level, 'http', logData);
      res.send = send;
      return res.send(resBody);
    };
    next();
  };

  log(level, type, logData) {
    const labels = { component: config.source, level: level, type: type };
    const values = [this.nowString(), this.sanitize(logData)];
    const logEvent = { streams: [{ stream: labels, values: [values] }] };

    this.sendLogToGrafana(logEvent);
  }

  statusToLogLevel(statusCode) {
    if (statusCode >= 500) return 'error';
    if (statusCode >= 400) return 'warn';
    return 'info';
  }

  nowString() {
    return (Math.floor(Date.now()) * 1000000).toString();
  }

  sanitize(logData) {
    logData = JSON.stringify(logData);
    return logData.replace(/\\"password\\":\s*\\"[^"]*\\"/g, '\\"password\\": \\"*****\\"');
  }

  sendLogToGrafana(event) {
    console.log('Sending log to Grafana...');

    fetch(config.endpointUrl, {
        method: 'POST',
        body: JSON.stringify(event),
        headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.accountId}:${config.apiKey}`,
        },
    }).then(async (res) => {
        console.log('Grafana HTTP status:', res.status);

        if (!res.ok) {
        console.log('Grafana error:', await res.text());
        }
    }).catch((err) => {
        console.error('Grafana connection error:', err.message);
    });
    }
}
module.exports = new Logger();