const config = require('../config');

function getClientIp(req) {
  const forwardedFor = req.headers['x-forwarded-for'];
  if (forwardedFor) {
    return forwardedFor.split(',')[0].trim();
  }
  
  const realIp = req.headers['x-real-ip'];
  if (realIp) {
    return realIp;
  }
  
  return req.ip || (req.connection && req.connection.remoteAddress);
}

function requestLogger(req, res, next) {
  const start = Date.now();
  const ip = getClientIp(req);
  
  res.on('finish', () => {
    const duration = Date.now() - start;
    console.log(
      `[${new Date().toISOString()}] ${ip} ${req.method} ${req.path} ${res.statusCode} ${duration}ms`
    );
  });
  
  next();
}

function cors(req, res, next) {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  
  if (req.method === 'OPTIONS') {
    return res.sendStatus(204);
  }
  
  next();
}

function jsonBodyParser(req, res, next) {
  if (req.method !== 'POST' && req.method !== 'PUT') {
    return next();
  }
  
  const contentType = req.headers['content-type'] || '';
  if (!contentType.includes('application/json')) {
    return next();
  }
  
  let body = '';
  req.on('data', chunk => {
    body += chunk.toString();
    if (body.length > 102400) {
      res.status(413).json({ error: 'Request body too large' });
      req.destroy();
    }
  });
  
  req.on('end', () => {
    if (body) {
      try {
        req.body = JSON.parse(body);
      } catch (e) {
        return res.status(400).json({ error: 'Invalid JSON' });
      }
    } else {
      req.body = {};
    }
    next();
  });
}

class RateLimiter {
  constructor() {
    this.hits = new Map();
    this.windowMs = config.rateLimit.windowMs;
    this.maxRequests = config.rateLimit.maxRequests;
  }

  check(req, res, next) {
    const ip = getClientIp(req);
    const now = Date.now();
    
    let record = this.hits.get(ip);
    if (!record || now - record.resetTime > this.windowMs) {
      record = { count: 0, resetTime: now };
      this.hits.set(ip, record);
    }
    
    record.count++;
    
    if (record.count > this.maxRequests) {
      const retryAfter = Math.ceil((this.windowMs - (now - record.resetTime)) / 1000);
      res.setHeader('Retry-After', retryAfter);
      return res.status(429).json({
        error: 'Too many requests',
        message: `Rate limit exceeded. Try again in ${retryAfter} seconds.`
      });
    }
    
    res.setHeader('X-RateLimit-Limit', this.maxRequests);
    res.setHeader('X-RateLimit-Remaining', this.maxRequests - record.count);
    res.setHeader('X-RateLimit-Reset', Math.ceil((record.resetTime + this.windowMs) / 1000));
    
    next();
  }

  cleanup() {
    const now = Date.now();
    for (const [ip, record] of this.hits) {
      if (now - record.resetTime > this.windowMs) {
        this.hits.delete(ip);
      }
    }
  }
}

const rateLimiter = new RateLimiter();

setInterval(() => rateLimiter.cleanup(), config.rateLimit.windowMs);

module.exports = {
  requestLogger,
  cors,
  jsonBodyParser,
  rateLimiter: rateLimiter.check.bind(rateLimiter),
  getClientIp
};
