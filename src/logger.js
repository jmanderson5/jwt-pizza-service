const config = require('./config.js').logging;

class Logger {
  httpLogger = (req, res, next) => {
    let responseBody;
    const originalSend = res.send;

    res.send = function (body) {
      responseBody = body;
      return originalSend.call(this, body);
    };

    res.on('finish', () => {
      this.log(
        this.statusToLogLevel(res.statusCode),
        'http',
        {
          authorized: !!req.headers.authorization,
          userId: req.user?.id ?? null,
          path: this.safePath(req.originalUrl),
          method: req.method,
          statusCode: res.statusCode,
          reqBody: this.safeBody(req.body),
          resBody: this.safeBody(responseBody),
        }
      );
    });

    next();
  };

  statusToLogLevel(statusCode) {
    if (statusCode >= 500) return 'error';
    if (statusCode >= 400) return 'warn';
    return 'info';
  }

  safePath(url) {
    const allowed = new Set([
      'api', 'auth', 'user', 'users',
      'order', 'menu', 'franchise',
      'store', 'docs'
    ]);

    return url.split('?')[0].split('/')
      .map(part => !part || allowed.has(part)
        ? part : '[redacted]')
      .join('/');
  }

  sanitize(data) {
    if (data === null || data === undefined) {
      return data;
    }

    if (Array.isArray(data)) {
      return data.map(value => this.sanitize(value));
    }

    if (typeof data === 'object') {
      return Object.fromEntries(
        Object.entries(data).map(([key, value]) => [
          key,
          /password|token|jwt|secret|authorization|cookie|credential|apikey|api_key|email|name|phone|address|url|stack|card/i.test(key)
            ? '****'
            : this.sanitize(value),
        ])
      );
    }

    if (typeof data === 'string') {
      const safeValues = [
        'admin', 'diner', 'franchisee',
        'logout successful', 'unauthorized',
        'unknown endpoint'
      ];

      return safeValues.includes(data)
        ? data : '****';
    }

    return data;
  }

  safeBody(body) {
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body);
      } catch {
        return '****';
      }
    }

    return JSON.stringify(this.sanitize(body)) ?? '';
  }

  dbQuery(sql) {
    const safeSql = sql.replace(
      /'(?:''|\\.|[^'\\])*'|"(?:\\.|[^"\\])*"/g,
      '?'
    );

    this.log('info', 'db', {
      sql: safeSql,
    });
  }

  factoryRequest(body) {
    this.log('info', 'factory-request', {
      reqBody: this.safeBody(body),
    });
  }

  factoryResponse(statusCode, body) {
    this.log(
      this.statusToLogLevel(statusCode),
      'factory-response',
      {
        statusCode,
        resBody: this.safeBody(body),
      }
    );
  }

  exception(error, req) {
    this.log('error', 'exception', {
      message: 'Application exception',
      statusCode: error.statusCode ?? 500,
      path: req ? this.safePath(req.originalUrl) : '',
    });
  }

  log(level, type, data) {
    if (!config?.endpointUrl ||
        !config?.accountId ||
        !config?.apiKey) {
      return;
    }

    const event = {
      streams: [{
        stream: {
          component: config.source,
          level,
          type,
        },
        values: [[
          (BigInt(Date.now()) * 1000000n).toString(),
          JSON.stringify(data),
        ]],
      }],
    };

    void this.sendLogToGrafana(event);
  }

  async sendLogToGrafana(event) {
    try {
      const response = await fetch(config.endpointUrl, {
        method: 'POST',
        body: JSON.stringify(event),
        headers: {
          'Content-Type': 'application/json',
          Authorization:
            `Bearer ${config.accountId}:${config.apiKey}`,
        },
        signal: AbortSignal.timeout(5000),
      });

      if (!response.ok) {
        console.error(
          'Grafana logging failed:', response.status
        );
      }
    } catch {
      console.error('Unable to send log to Grafana');
    }
  }
}

module.exports = new Logger();