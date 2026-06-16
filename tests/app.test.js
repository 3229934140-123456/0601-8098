const request = require('supertest');
const fs = require('fs');
const path = require('path');

const dbPath = path.join(__dirname, '../data/test-urls.db');
const blockListPath = path.join(__dirname, '../data/test-blocklist.txt');

process.env.DB_PATH = dbPath;

describe('URL Shortener API', () => {
  let app;
  let server;

  beforeAll(() => {
    if (fs.existsSync(dbPath)) {
      fs.unlinkSync(dbPath);
    }
    if (fs.existsSync(blockListPath)) {
      fs.unlinkSync(blockListPath);
    }
    
    jest.resetModules();
    process.env.DB_PATH = dbPath;
    require('../config').database.path = dbPath;
    require('../config').security.malwareCheck.blockListPath = blockListPath;
    
    app = require('../app');
    server = app.listen(0);
  });

  afterAll((done) => {
    server.close(() => {
      try {
        const db = require('../db');
        db.close();
      } catch (e) {}
      
      if (fs.existsSync(dbPath)) {
        fs.unlinkSync(dbPath);
      }
      if (fs.existsSync(blockListPath)) {
        fs.unlinkSync(blockListPath);
      }
      done();
    });
  });

  describe('GET /api/health', () => {
    it('should return health status', async () => {
      const res = await request(app).get('/api/health');
      expect(res.statusCode).toBe(200);
      expect(res.body.status).toBe('ok');
      expect(res.body.stats).toBeDefined();
    });
  });

  describe('POST /api/urls', () => {
    it('should create a short URL with system-generated code', async () => {
      const res = await request(app)
        .post('/api/urls')
        .send({ originalUrl: 'https://example.com/test1' });
      
      expect(res.statusCode).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data.shortCode).toHaveLength(4);
      expect(res.body.data.shortUrl).toMatch(/^http:\/\/localhost:\d+\/\w{4}$/);
      expect(res.body.data.customCode).toBe(false);
      expect(res.body.data.isNew).toBe(true);
    });

    it('should create a short URL with custom code', async () => {
      const res = await request(app)
        .post('/api/urls')
        .send({ 
          originalUrl: 'https://example.com/test2',
          customCode: 'myTest'
        });
      
      expect(res.statusCode).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data.shortCode).toBe('myTest');
      expect(res.body.data.customCode).toBe(true);
    });

    it('should reject duplicate custom code', async () => {
      const res = await request(app)
        .post('/api/urls')
        .send({ 
          originalUrl: 'https://example.com/test3',
          customCode: 'myTest'
        });
      
      expect(res.statusCode).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.error).toContain('already exists');
    });

    it('should reject invalid custom code (reserved word)', async () => {
      const res = await request(app)
        .post('/api/urls')
        .send({ 
          originalUrl: 'https://example.com/test4',
          customCode: 'admin'
        });
      
      expect(res.statusCode).toBe(400);
      expect(res.body.success).toBe(false);
    });

    it('should reject invalid custom code (too short)', async () => {
      const res = await request(app)
        .post('/api/urls')
        .send({ 
          originalUrl: 'https://example.com/test5',
          customCode: 'abc'
        });
      
      expect(res.statusCode).toBe(400);
      expect(res.body.success).toBe(false);
    });

    it('should reject invalid URL', async () => {
      const res = await request(app)
        .post('/api/urls')
        .send({ originalUrl: 'not-a-valid-url' });
      
      expect(res.statusCode).toBe(400);
      expect(res.body.success).toBe(false);
    });

    it('should reject malicious URLs', async () => {
      const res = await request(app)
        .post('/api/urls')
        .send({ originalUrl: 'http://malware-example.com/test' });
      
      expect(res.statusCode).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.error).toContain('blocked');
    });

    it('should reject URLs pointing to localhost', async () => {
      const res = await request(app)
        .post('/api/urls')
        .send({ originalUrl: 'http://localhost:3000/test' });
      
      expect(res.statusCode).toBe(400);
      expect(res.body.success).toBe(false);
    });

    it('should create URL with expiration days', async () => {
      const res = await request(app)
        .post('/api/urls')
        .send({ 
          originalUrl: 'https://example.com/test6',
          expirationDays: 7
        });
      
      expect(res.statusCode).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.data.expiresAt).toBeGreaterThan(Date.now());
    });

    it('should return existing URL for same original URL', async () => {
      const res1 = await request(app)
        .post('/api/urls')
        .send({ originalUrl: 'https://example.com/duplicate-test' });
      
      const res2 = await request(app)
        .post('/api/urls')
        .send({ originalUrl: 'https://example.com/duplicate-test' });
      
      expect(res2.body.success).toBe(true);
      expect(res2.body.data.shortCode).toBe(res1.body.data.shortCode);
      expect(res2.body.data.isNew).toBe(false);
    });
  });

  describe('GET /:shortCode', () => {
    let testShortCode;
    let expiredShortCode;

    beforeAll(async () => {
      const res1 = await request(app)
        .post('/api/urls')
        .send({ originalUrl: 'https://example.com/redirect-test' });
      testShortCode = res1.body.data.shortCode;

      const res2 = await request(app)
        .post('/api/urls')
        .send({ 
          originalUrl: 'https://example.com/expired-test',
          expiresAt: Date.now() - 1000
        });
      expiredShortCode = res2.body.data.shortCode;
    });

    it('should redirect to original URL', async () => {
      const res = await request(app).get(`/${testShortCode}`);
      expect(res.statusCode).toBe(302);
      expect(res.headers.location).toBe('https://example.com/redirect-test');
    });

    it('should return 404 for non-existent short code', async () => {
      const res = await request(app).get('/nonexistent123');
      expect(res.statusCode).toBe(404);
      expect(res.text).toContain('链接不存在');
    });

    it('should return 410 for expired short code', async () => {
      const res = await request(app).get(`/${expiredShortCode}`);
      expect(res.statusCode).toBe(410);
      expect(res.text).toContain('链接已过期');
    });

    it('should set appropriate Cache-Control header', async () => {
      const res = await request(app).get(`/${testShortCode}`);
      expect(res.headers['cache-control']).toBeDefined();
    });
  });

  describe('GET /api/urls/:shortCode', () => {
    let testShortCode;

    beforeAll(async () => {
      const res = await request(app)
        .post('/api/urls')
        .send({ originalUrl: 'https://example.com/info-test' });
      testShortCode = res.body.data.shortCode;
    });

    it('should return URL info', async () => {
      const res = await request(app).get(`/api/urls/${testShortCode}`);
      expect(res.statusCode).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.originalUrl).toBe('https://example.com/info-test');
      expect(res.body.data.accessCount).toBeDefined();
    });

    it('should return 404 for non-existent short code', async () => {
      const res = await request(app).get('/api/urls/nonexistent123');
      expect(res.statusCode).toBe(404);
    });
  });

  describe('GET /api/urls/:shortCode/preview', () => {
    let testShortCode;

    beforeAll(async () => {
      const res = await request(app)
        .post('/api/urls')
        .send({ originalUrl: 'https://example.com/preview-test' });
      testShortCode = res.body.data.shortCode;
    });

    it('should return preview without redirecting', async () => {
      const res = await request(app).get(`/api/urls/${testShortCode}/preview`);
      expect(res.statusCode).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.originalUrl).toBe('https://example.com/preview-test');
      expect(res.body.data.securityCheck).toBeDefined();
    });
  });

  describe('GET /api/urls/:shortCode/stats', () => {
    let testShortCode;

    beforeAll(async () => {
      const res = await request(app)
        .post('/api/urls')
        .send({ originalUrl: 'https://example.com/stats-test' });
      testShortCode = res.body.data.shortCode;

      await request(app).get(`/${testShortCode}`);
      await request(app).get(`/${testShortCode}`);
      
      const statsCollector = require('../services/statsCollector');
      statsCollector.flush();
    });

    it('should return access statistics', async () => {
      const res = await request(app).get(`/api/urls/${testShortCode}/stats`);
      expect(res.statusCode).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.basic.accessCount).toBeGreaterThanOrEqual(2);
      expect(res.body.data.detailed.totalVisits).toBeGreaterThanOrEqual(2);
    });
  });

  describe('DELETE /api/urls/:shortCode', () => {
    let testShortCode;

    beforeAll(async () => {
      const res = await request(app)
        .post('/api/urls')
        .send({ originalUrl: 'https://example.com/delete-test' });
      testShortCode = res.body.data.shortCode;
    });

    it('should deactivate a short URL', async () => {
      const res = await request(app).delete(`/api/urls/${testShortCode}`);
      expect(res.statusCode).toBe(200);
      expect(res.body.success).toBe(true);

      const getRes = await request(app).get(`/${testShortCode}`);
      expect(getRes.statusCode).toBe(410);
    });
  });

  describe('GET /api/urls', () => {
    it('should list URLs with pagination', async () => {
      const res = await request(app).get('/api/urls?limit=5');
      expect(res.statusCode).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.urls.length).toBeLessThanOrEqual(5);
      expect(res.body.data.total).toBeDefined();
    });
  });

  describe('GET /api/stats/top', () => {
    it('should return top URLs', async () => {
      const res = await request(app).get('/api/stats/top?limit=5');
      expect(res.statusCode).toBe(200);
      expect(res.body.success).toBe(true);
      expect(Array.isArray(res.body.data.topUrls)).toBe(true);
    });
  });

  describe('GET /api/stats/total', () => {
    it('should return total statistics', async () => {
      const res = await request(app).get('/api/stats/total');
      expect(res.statusCode).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.totalUrls).toBeGreaterThan(0);
      expect(res.body.data.totalVisits).toBeGreaterThanOrEqual(0);
    });
  });

  describe('POST /api/check-url', () => {
    it('should check URL safety', async () => {
      const res = await request(app)
        .post('/api/check-url')
        .send({ url: 'https://example.com/safe' });
      
      expect(res.statusCode).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.safe).toBe(true);
    });

    it('should detect unsafe URLs', async () => {
      const res = await request(app)
        .post('/api/check-url')
        .send({ url: 'http://malware-example.com/bad' });
      
      expect(res.statusCode).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.safe).toBe(false);
    });
  });

  describe('Encoder test endpoint', () => {
    it('should encode and decode correctly', async () => {
      const res = await request(app).get('/api/encoder/test?id=1000000');
      expect(res.statusCode).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.id).toBe(1000000);
      expect(res.body.data.decodedFromObfuscated).toBe(1000000);
      expect(res.body.data.isSystemGenerated).toBe(true);
    });
  });

  describe('Blocklist management', () => {
    it('should add domain to blocklist', async () => {
      const res = await request(app)
        .post('/api/admin/blocklist')
        .send({ domain: 'new-malware.com' });
      
      expect(res.statusCode).toBe(200);
      expect(res.body.success).toBe(true);
    });

    it('should list blocklist', async () => {
      const res = await request(app).get('/api/admin/blocklist');
      expect(res.statusCode).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.blockList).toContain('new-malware.com');
    });

    it('should remove domain from blocklist', async () => {
      const res = await request(app).delete('/api/admin/blocklist/new-malware.com');
      expect(res.statusCode).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.removed).toBe(true);
    });
  });

  describe('Base62 Encoder', () => {
    const { Base62Encoder, ShortCodeGenerator } = require('../services/encoder');

    it('should encode and decode correctly', () => {
      expect(Base62Encoder.encode(0)).toBe('0000');
      expect(Base62Encoder.encode(61)).toBe('000z');
      expect(Base62Encoder.encode(62)).toBe('0010');
      expect(Base62Encoder.encode(1000000)).toBe('4C92');
    });

    it('should decode correctly', () => {
      expect(Base62Encoder.decode('0000')).toBe(0);
      expect(Base62Encoder.decode('000z')).toBe(61);
      expect(Base62Encoder.decode('0010')).toBe(62);
      expect(Base62Encoder.decode('4C92')).toBe(1000000);
    });

    it('should obfuscate IDs to non-sequential codes', () => {
      const code1 = Base62Encoder.encodeObfuscated(1000000);
      const code2 = Base62Encoder.encodeObfuscated(1000001);
      const code3 = Base62Encoder.encodeObfuscated(1000002);
      
      expect(code1).not.toBe('4C92');
      expect(code2).not.toBe('4C93');
      expect(code3).not.toBe('4C94');
      
      expect(Base62Encoder.decodeObfuscated(code1)).toBe(1000000);
      expect(Base62Encoder.decodeObfuscated(code2)).toBe(1000001);
      expect(Base62Encoder.decodeObfuscated(code3)).toBe(1000002);
    });

    it('should validate custom codes', () => {
      expect(ShortCodeGenerator.isValidCustomCode('valid123')).toBe(true);
      expect(ShortCodeGenerator.isValidCustomCode('ab')).toBe(false);
      expect(ShortCodeGenerator.isValidCustomCode('admin')).toBe(false);
      expect(ShortCodeGenerator.isValidCustomCode('invalid!@#')).toBe(false);
    });
  });

  describe('Stats Collector', () => {
    const statsCollector = require('../services/statsCollector');

    it('should track access asynchronously', () => {
      const initialLength = statsCollector.getBufferStatus().bufferLength;
      
      statsCollector.trackAccess(1, {
        headers: { 'user-agent': 'test-agent', 'referer': 'test-referer' },
        ip: '127.0.0.1'
      });
      
      expect(statsCollector.getBufferStatus().bufferLength).toBe(initialLength + 1);
    });

    it('should flush buffer to database', () => {
      const flushed = statsCollector.flush();
      expect(flushed).toBeGreaterThanOrEqual(1);
      expect(statsCollector.getBufferStatus().bufferLength).toBe(0);
    });
  });

  describe('Malware Guard', () => {
    const malwareGuard = require('../services/malwareGuard');

    it('should block known malicious domains', () => {
      const result = malwareGuard.checkUrl('http://phishing-test.com/login');
      expect(result.safe).toBe(false);
      expect(result.reasons.length).toBeGreaterThan(0);
    });

    it('should allow safe domains', () => {
      const result = malwareGuard.checkUrl('https://example.com/page');
      expect(result.safe).toBe(true);
    });

    it('should block private IP addresses', () => {
      const result = malwareGuard.checkUrl('http://192.168.1.1/admin');
      expect(result.safe).toBe(false);
    });

    it('should detect suspicious patterns', () => {
      const result = malwareGuard.checkUrl('https://example.com/login.php?redirect=http://evil.com');
      expect(result.safe).toBe(false);
    });

    it('should warn about HTTP but not block', () => {
      const result = malwareGuard.checkUrl('http://example.com/page');
      expect(result.safe).toBe(true);
      expect(result.warnings.length).toBeGreaterThan(0);
    });
  });
});
