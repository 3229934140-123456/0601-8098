const express = require('express');
const cron = require('node-cron');
const config = require('./config');
const db = require('./db');
const { requestLogger, cors, jsonBodyParser, rateLimiter } = require('./middleware');
const apiRoutes = require('./routes/api');
const RedirectService = require('./services/redirectService');
const UrlService = require('./services/urlService');
const statsCollector = require('./services/statsCollector');

const app = express();
const PORT = config.server.port;

app.disable('x-powered-by');

app.use(requestLogger);
app.use(cors);
app.use(jsonBodyParser);

app.get('/favicon.ico', (req, res) => {
  res.status(204).send();
});

app.get('/robots.txt', (req, res) => {
  res.type('text/plain');
  res.send('User-agent: *\nDisallow: /\n');
});

app.use('/api', rateLimiter, apiRoutes);

app.get('/', (req, res) => {
  const totalStats = statsCollector.getTotalStats();
  
  res.send(`
<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>URL 短链接服务</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; margin: 0; padding: 0; background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); min-height: 100vh; }
    .container { max-width: 800px; margin: 0 auto; padding: 40px 20px; }
    .card { background: white; padding: 40px; border-radius: 16px; box-shadow: 0 20px 60px rgba(0,0,0,0.3); }
    h1 { color: #2c3e50; font-size: 32px; margin: 0 0 8px; text-align: center; }
    .subtitle { text-align: center; color: #666; margin-bottom: 32px; }
    .form-group { margin-bottom: 20px; }
    label { display: block; margin-bottom: 8px; color: #333; font-weight: 500; }
    input[type="text"], input[type="number"] { width: 100%; padding: 12px 16px; border: 2px solid #e0e0e0; border-radius: 8px; font-size: 16px; box-sizing: border-box; transition: border-color 0.2s; }
    input:focus { outline: none; border-color: #667eea; }
    .row { display: flex; gap: 12px; }
    .row > * { flex: 1; }
    button { width: 100%; padding: 14px; background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); color: white; border: none; border-radius: 8px; font-size: 16px; font-weight: 500; cursor: pointer; transition: transform 0.2s; }
    button:hover { transform: translateY(-2px); }
    .result { margin-top: 24px; padding: 20px; background: #f0f4ff; border-radius: 8px; display: none; }
    .result.show { display: block; }
    .result-url { font-family: 'SF Mono', Monaco, monospace; font-size: 18px; color: #667eea; word-break: break-all; margin-bottom: 12px; }
    .stats { display: flex; justify-content: space-around; margin-top: 32px; text-align: center; }
    .stat-item h3 { margin: 0; font-size: 32px; color: #667eea; }
    .stat-item p { margin: 4px 0 0; color: #999; font-size: 14px; }
    .api-docs { margin-top: 32px; padding-top: 24px; border-top: 1px solid #eee; }
    .api-docs h3 { color: #333; }
    .api-endpoint { background: #f5f5f5; padding: 12px; border-radius: 6px; margin-bottom: 8px; font-family: monospace; }
    .error { color: #e74c3c; margin-top: 12px; padding: 12px; background: #fef3f2; border-radius: 6px; display: none; }
    .error.show { display: block; }
  </style>
</head>
<body>
  <div class="container">
    <div class="card">
      <h1>🔗 URL 短链接服务</h1>
      <p class="subtitle">快速生成短链接，支持自定义、过期设置、访问统计</p>
      
      <form id="shortenForm">
        <div class="form-group">
          <label for="originalUrl">原始链接</label>
          <input type="text" id="originalUrl" placeholder="https://example.com/very/long/url" required>
        </div>
        <div class="row">
          <div class="form-group">
            <label for="customCode">自定义短码 (可选)</label>
            <input type="text" id="customCode" placeholder="my-link">
          </div>
          <div class="form-group">
            <label for="expirationDays">有效期 (天, 可选)</label>
            <input type="number" id="expirationDays" placeholder="30" min="1" max="3650">
          </div>
        </div>
        <button type="submit">生成短链接</button>
      </form>
      
      <div class="error" id="errorMsg"></div>
      
      <div class="result" id="result">
        <p style="margin: 0 0 8px; color: #666;">✅ 生成成功！</p>
        <div class="result-url" id="shortUrl"></div>
        <button onclick="copyToClipboard()">复制链接</button>
      </div>
      
      <div class="stats">
        <div class="stat-item">
          <h3>${totalStats.total_urls.toLocaleString()}</h3>
          <p>短链接总数</p>
        </div>
        <div class="stat-item">
          <h3>${totalStats.total_visits.toLocaleString()}</h3>
          <p>总访问量</p>
        </div>
        <div class="stat-item">
          <h3>${totalStats.total_unique_visitors.toLocaleString()}</h3>
          <p>独立访客</p>
        </div>
      </div>
      
      <div class="api-docs">
        <h3>API 文档</h3>
        <div class="api-endpoint">POST /api/urls - 创建短链接</div>
        <div class="api-endpoint">GET /:shortCode - 访问短链接</div>
        <div class="api-endpoint">GET /api/urls/:shortCode/preview - 预览短链接</div>
        <div class="api-endpoint">GET /api/urls/:shortCode/stats - 查看统计</div>
        <div class="api-endpoint">GET /api/health - 健康检查</div>
      </div>
    </div>
  </div>

  <script>
    async function copyToClipboard() {
      const url = document.getElementById('shortUrl').textContent;
      await navigator.clipboard.writeText(url);
      alert('已复制到剪贴板！');
    }

    document.getElementById('shortenForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      
      const originalUrl = document.getElementById('originalUrl').value;
      const customCode = document.getElementById('customCode').value;
      const expirationDays = document.getElementById('expirationDays').value;
      const errorDiv = document.getElementById('errorMsg');
      const resultDiv = document.getElementById('result');
      
      errorDiv.classList.remove('show');
      resultDiv.classList.remove('show');
      
      try {
        const body = { originalUrl };
        if (customCode) body.customCode = customCode;
        if (expirationDays) body.expirationDays = parseInt(expirationDays);
        
        const response = await fetch('/api/urls', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        });
        
        const data = await response.json();
        
        if (data.success) {
          document.getElementById('shortUrl').textContent = data.data.shortUrl;
          resultDiv.classList.add('show');
        } else {
          errorDiv.textContent = data.error || '生成失败';
          if (data.reasons) {
            errorDiv.textContent += ': ' + data.reasons.join(', ');
          }
          errorDiv.classList.add('show');
        }
      } catch (err) {
        errorDiv.textContent = '网络错误: ' + err.message;
        errorDiv.classList.add('show');
      }
    });
  </script>
</body>
</html>`);
});

app.get('/:shortCode', async (req, res) => {
  const { shortCode } = req.params;
  
  if (shortCode.length < config.shortCode.minLength) {
    return res.status(404).send(RedirectService.getNotFoundPage());
  }
  
  const result = await RedirectService.resolve(shortCode, req);
  
  if (result.success) {
    if (result.cacheControl) {
      res.setHeader('Cache-Control', result.cacheControl);
    }
    return res.redirect(result.statusCode, result.redirectUrl);
  }
  
  res.status(result.statusCode);
  
  switch (result.page) {
    case 'expired':
      res.send(RedirectService.getExpiredPage(result.data || {}));
      break;
    case 'blocked':
      res.send(RedirectService.getBlockedPage(result.reasons));
      break;
    case 'not-found':
    default:
      res.send(RedirectService.getNotFoundPage());
  }
});

app.use((err, req, res, next) => {
  console.error('Unhandled error:', err);
  res.status(500).json({
    success: false,
    error: 'Internal server error'
  });
});

cron.schedule(config.database.cleanupInterval, () => {
  console.log('[Cron] Running expired URL cleanup...');
  const result = UrlService.cleanupExpiredUrls();
  console.log(`[Cron] Cleaned up ${result.data.deletedCount} expired URLs`);
});

const server = app.listen(PORT, () => {
  console.log(`
╔════════════════════════════════════════════════════════════╗
║                                                        ║
║   🔗 URL Shortener Service is running!                ║
║                                                        ║
║   🚀 Server:    http://localhost:${PORT}                    ║
║   📊 API Base:  http://localhost:${PORT}/api             ║
║   💾 Database:  ${config.database.path}                    ║
║                                                        ║
╚════════════════════════════════════════════════════════════╝
  `);
});

process.on('SIGTERM', () => {
  console.log('Received SIGTERM, shutting down gracefully...');
  server.close(() => {
    db.close();
    process.exit(0);
  });
});

process.on('SIGINT', () => {
  console.log('Received SIGINT, shutting down gracefully...');
  server.close(() => {
    db.close();
    process.exit(0);
  });
});

module.exports = app;
