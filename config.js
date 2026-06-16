module.exports = {
  server: {
    port: process.env.PORT || 3000,
    baseUrl: process.env.BASE_URL || 'http://localhost:3000'
  },

  shortCode: {
    minLength: 4,
    maxLength: 16,
    charset: '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz',
    reservedWords: ['api', 'admin', 'stats', 'health', 'login', 'register', 'static', 'favicon.ico', 'robots.txt']
  },

  database: {
    path: process.env.DB_PATH || './data/urls.db',
    cleanupInterval: '0 0 * * *'
  },

  stats: {
    asyncBufferSize: 1000,
    flushInterval: 5000
  },

  security: {
    maxUrlLength: 2048,
    defaultExpirationDays: 365,
    malwareCheck: {
      enabled: true,
      blockListPath: './data/malware-blocklist.txt'
    }
  },

  rateLimit: {
    windowMs: 15 * 60 * 1000,
    maxRequests: 100
  }
};
