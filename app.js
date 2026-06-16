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
    .nav { display: flex; justify-content: flex-end; margin-bottom: 24px; }
    .nav a { color: #667eea; text-decoration: none; font-size: 14px; font-weight: 500; }
    .nav a:hover { text-decoration: underline; }
    h1 { color: #2c3e50; font-size: 32px; margin: 0 0 8px; text-align: center; }
    .subtitle { text-align: center; color: #666; margin-bottom: 32px; }
    .form-group { margin-bottom: 20px; position: relative; }
    label { display: block; margin-bottom: 8px; color: #333; font-weight: 500; }
    input[type="text"], input[type="number"] { width: 100%; padding: 12px 16px; border: 2px solid #e0e0e0; border-radius: 8px; font-size: 16px; box-sizing: border-box; transition: border-color 0.2s; }
    input:focus { outline: none; border-color: #667eea; }
    input.valid { border-color: #10b981; }
    input.invalid { border-color: #ef4444; }
    .hint { font-size: 12px; margin-top: 6px; }
    .hint.valid { color: #10b981; }
    .hint.invalid { color: #ef4444; }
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
      <div class="nav">
        <a href="/admin">📊 管理后台 →</a>
      </div>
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
            <input type="text" id="customCode" placeholder="myLink123">
            <div class="hint" id="customCodeHint">4-16位字母或数字</div>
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
          <h3>${totalStats.totalUrls.toLocaleString()}</h3>
          <p>短链接总数</p>
        </div>
        <div class="stat-item">
          <h3>${totalStats.totalVisits.toLocaleString()}</h3>
          <p>总访问量</p>
        </div>
        <div class="stat-item">
          <h3>${totalStats.totalUniqueVisitors.toLocaleString()}</h3>
          <p>独立访客</p>
        </div>
      </div>
      
      <div class="api-docs">
        <h3>API 文档</h3>
        <div class="api-endpoint">POST /api/urls - 创建短链接</div>
        <div class="api-endpoint">GET /:shortCode - 访问短链接</div>
        <div class="api-endpoint">GET /api/urls/:shortCode/preview - 预览短链接</div>
        <div class="api-endpoint">GET /api/urls/:shortCode/stats - 查看统计</div>
        <div class="api-endpoint">GET /admin - 管理后台</div>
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

    async function checkCustomCode(code) {
      const hint = document.getElementById('customCodeHint');
      const input = document.getElementById('customCode');
      
      if (!code || code.length < 4) {
        hint.textContent = '4-16位字母或数字';
        hint.className = 'hint';
        input.className = '';
        return;
      }

      try {
        const response = await fetch('/api/check-custom-code', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code })
        });
        const data = await response.json();
        
        if (data.data.valid) {
          hint.textContent = '✅ ' + data.data.message;
          hint.className = 'hint valid';
          input.className = 'valid';
        } else {
          hint.textContent = '❌ ' + data.data.message;
          hint.className = 'hint invalid';
          input.className = 'invalid';
        }
      } catch (e) {
        console.error(e);
      }
    }

    let debounceTimer;
    document.getElementById('customCode').addEventListener('input', (e) => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => checkCustomCode(e.target.value), 300);
    });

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
          if (data.details) {
            errorDiv.textContent += ': ' + data.details.join('；');
          } else if (data.reasons) {
            errorDiv.textContent += ': ' + data.reasons.join('，');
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

app.get('/admin', (req, res) => {
  const totalStats = statsCollector.getTotalStats();
  const bufferStatus = statsCollector.getBufferStatus();
  
  res.send(`
<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>管理后台 - URL 短链接服务</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; margin: 0; padding: 0; background: #f5f7fa; min-height: 100vh; }
    .header { background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); color: white; padding: 16px 32px; display: flex; justify-content: space-between; align-items: center; }
    .header h1 { margin: 0; font-size: 20px; }
    .header a { color: white; text-decoration: none; font-size: 14px; opacity: 0.9; }
    .header a:hover { opacity: 1; }
    .container { max-width: 1400px; margin: 0 auto; padding: 24px; }
    .stats-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 16px; margin-bottom: 24px; }
    .stat-card { background: white; padding: 20px; border-radius: 12px; box-shadow: 0 2px 8px rgba(0,0,0,0.06); }
    .stat-card h3 { margin: 0 0 8px; font-size: 14px; color: #666; font-weight: 500; }
    .stat-card .value { font-size: 28px; font-weight: 700; color: #2c3e50; }
    .stat-card .sub { font-size: 12px; color: #999; margin-top: 4px; }
    .stat-card.buffer .value { color: ${bufferStatus.utilizationPercent > 80 ? '#ef4444' : bufferStatus.utilizationPercent > 50 ? '#f59e0b' : '#10b981'}; }
    .search-bar { background: white; padding: 20px; border-radius: 12px; box-shadow: 0 2px 8px rgba(0,0,0,0.06); margin-bottom: 24px; display: flex; gap: 12px; align-items: flex-end; }
    .search-bar .field { flex: 1; }
    .search-bar label { display: block; margin-bottom: 6px; font-size: 13px; color: #666; font-weight: 500; }
    .search-bar input { width: 100%; padding: 10px 14px; border: 1px solid #ddd; border-radius: 8px; font-size: 14px; }
    .search-bar input:focus { outline: none; border-color: #667eea; }
    .search-bar button { padding: 10px 24px; background: #667eea; color: white; border: none; border-radius: 8px; cursor: pointer; font-size: 14px; font-weight: 500; }
    .search-bar button:hover { background: #5a67d8; }
    .search-bar button.secondary { background: #6b7280; }
    .table-container { background: white; border-radius: 12px; box-shadow: 0 2px 8px rgba(0,0,0,0.06); overflow: hidden; }
    table { width: 100%; border-collapse: collapse; }
    th, td { padding: 14px 16px; text-align: left; border-bottom: 1px solid #f0f0f0; font-size: 14px; }
    th { background: #fafafa; font-weight: 600; color: #374151; font-size: 13px; }
    tr:hover { background: #fafbfc; }
    .short-code { font-family: 'SF Mono', Monaco, monospace; font-weight: 600; color: #667eea; }
    .url { max-width: 400px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #6b7280; }
    .tag { display: inline-block; padding: 3px 10px; border-radius: 4px; font-size: 12px; font-weight: 500; }
    .tag.active { background: #d1fae5; color: #065f46; }
    .tag.inactive { background: #fee2e2; color: #991b1b; }
    .tag.custom { background: #dbeafe; color: #1e40af; margin-left: 6px; }
    .tag.system { background: #e5e7eb; color: #374151; margin-left: 6px; }
    .actions { display: flex; gap: 8px; }
    .btn { padding: 6px 14px; border: none; border-radius: 6px; cursor: pointer; font-size: 13px; font-weight: 500; transition: all 0.15s; }
    .btn-primary { background: #667eea; color: white; }
    .btn-primary:hover { background: #5a67d8; }
    .btn-danger { background: #ef4444; color: white; }
    .btn-danger:hover { background: #dc2626; }
    .btn-success { background: #10b981; color: white; }
    .btn-success:hover { background: #059669; }
    .btn-secondary { background: #6b7280; color: white; }
    .btn-secondary:hover { background: #4b5563; }
    .btn:disabled { opacity: 0.5; cursor: not-allowed; }
    .pagination { display: flex; justify-content: space-between; align-items: center; padding: 16px; background: #fafafa; border-top: 1px solid #f0f0f0; }
    .pagination-info { font-size: 14px; color: #6b7280; }
    .pagination-buttons { display: flex; gap: 8px; }
    .modal { display: none; position: fixed; top: 0; left: 0; right: 0; bottom: 0; background: rgba(0,0,0,0.5); z-index: 1000; justify-content: center; align-items: center; }
    .modal.show { display: flex; }
    .modal-content { background: white; border-radius: 16px; padding: 32px; max-width: 600px; width: 90%; max-height: 85vh; overflow-y: auto; }
    .modal-content h2 { margin-top: 0; }
    .close-btn { float: right; background: none; border: none; font-size: 24px; cursor: pointer; color: #999; }
    .close-btn:hover { color: #333; }
    .stat-row { display: flex; justify-content: space-between; padding: 12px 0; border-bottom: 1px solid #f0f0f0; }
    .stat-row:last-child { border-bottom: none; }
    .stat-row .label { color: #6b7280; font-size: 14px; }
    .stat-row .val { font-weight: 600; color: #2c3e50; }
    .chart-container { margin-top: 20px; }
    .chart-bar { display: flex; align-items: flex-end; gap: 4px; height: 120px; padding: 0 8px; border-bottom: 1px solid #eee; }
    .chart-bar .bar { flex: 1; background: linear-gradient(180deg, #667eea 0%, #764ba2 100%); border-radius: 4px 4px 0 0; position: relative; min-height: 2px; transition: all 0.3s; }
    .chart-bar .bar:hover { opacity: 0.8; }
    .chart-labels { display: flex; gap: 4px; margin-top: 8px; padding: 0 8px; }
    .chart-labels .label { flex: 1; text-align: center; font-size: 10px; color: #999; }
    .empty-state { text-align: center; padding: 60px 20px; color: #999; }
    .empty-state .icon { font-size: 48px; margin-bottom: 16px; }
    .toast { position: fixed; top: 20px; right: 20px; padding: 12px 24px; border-radius: 8px; color: white; font-weight: 500; z-index: 2000; opacity: 0; transform: translateY(-20px); transition: all 0.3s; }
    .toast.show { opacity: 1; transform: translateY(0); }
    .toast.success { background: #10b981; }
    .toast.error { background: #ef4444; }
  </style>
</head>
<body>
  <div class="header">
    <h1>📊 管理后台</h1>
    <a href="/">← 返回首页</a>
  </div>
  
  <div class="container">
    <div class="stats-grid">
      <div class="stat-card">
        <h3>短链接总数</h3>
        <div class="value" id="totalUrls">${totalStats.totalUrls.toLocaleString()}</div>
        <div class="sub">历史累计</div>
      </div>
      <div class="stat-card">
        <h3>总访问量</h3>
        <div class="value" id="totalVisits">${totalStats.totalVisits.toLocaleString()}</div>
        <div class="sub">所有跳转</div>
      </div>
      <div class="stat-card">
        <h3>独立访客</h3>
        <div class="value" id="totalUnique">${totalStats.totalUniqueVisitors.toLocaleString()}</div>
        <div class="sub">去重IP数</div>
      </div>
      <div class="stat-card buffer" id="bufferCard">
        <h3>统计缓冲区</h3>
        <div class="value" id="bufferStatus">${bufferStatus.bufferLength}/${bufferStatus.bufferSize}</div>
        <div class="sub" id="bufferSub">使用率 ${bufferStatus.utilizationPercent}% · 上次落库: ${bufferStatus.lastFlushTimeFormatted}</div>
      </div>
    </div>

    <div class="search-bar">
      <div class="field" style="flex: 2;">
        <label>搜索短码或原链接</label>
        <input type="text" id="searchInput" placeholder="输入关键词搜索...">
      </div>
      <div class="field">
        <label>每页条数</label>
        <input type="number" id="pageSize" value="20" min="5" max="100">
      </div>
      <button onclick="loadData()">🔍 搜索</button>
      <button class="secondary" onclick="resetSearch()">重置</button>
      <button class="secondary" onclick="refreshStats()">刷新统计</button>
    </div>

    <div class="table-container">
      <table>
        <thead>
          <tr>
            <th>短码</th>
            <th>原链接</th>
            <th>类型</th>
            <th>访问量</th>
            <th>创建时间</th>
            <th>过期时间</th>
            <th>状态</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody id="urlTableBody">
          <tr><td colspan="8" class="empty-state">加载中...</td></tr>
        </tbody>
      </table>
      
      <div class="pagination">
        <div class="pagination-info" id="paginationInfo">第 0 页</div>
        <div class="pagination-buttons">
          <button class="btn btn-secondary" id="prevBtn" onclick="prevPage()" disabled>上一页</button>
          <button class="btn btn-secondary" id="nextBtn" onclick="nextPage()" disabled>下一页</button>
        </div>
      </div>
    </div>
  </div>

  <div class="modal" id="statsModal">
    <div class="modal-content">
      <button class="close-btn" onclick="closeModal()">&times;</button>
      <h2 id="modalTitle">访问统计</h2>
      <div id="modalBody"></div>
    </div>
  </div>

  <div class="toast" id="toast"></div>

  <script>
    let currentPage = 0;
    let currentKeyword = '';
    let currentTotal = 0;
    let pageSize = 20;

    function showToast(message, type = 'success') {
      const toast = document.getElementById('toast');
      toast.textContent = message;
      toast.className = 'toast show ' + type;
      setTimeout(() => toast.className = 'toast', 2500);
    }

    async function loadData() {
      const keyword = document.getElementById('searchInput').value.trim();
      pageSize = parseInt(document.getElementById('pageSize').value) || 20;
      
      if (keyword !== currentKeyword) {
        currentPage = 0;
        currentKeyword = keyword;
      }
      
      const url = keyword 
        ? \`/api/urls/search?keyword=\${encodeURIComponent(keyword)}&offset=\${currentPage * pageSize}&limit=\${pageSize}\`
        : \`/api/urls?offset=\${currentPage * pageSize}&limit=\${pageSize}\`;
      
      try {
        const res = await fetch(url);
        const data = await res.json();
        
        if (data.success) {
          currentTotal = data.data.total;
          renderTable(data.data.urls);
          renderPagination();
        }
      } catch (e) {
        console.error(e);
        showToast('加载失败', 'error');
      }
    }

    function renderTable(urls) {
      const tbody = document.getElementById('urlTableBody');
      
      if (!urls || urls.length === 0) {
        tbody.innerHTML = '<tr><td colspan="8" class="empty-state"><div class="icon">🔍</div>没有找到匹配的短链接</td></tr>';
        return;
      }

      tbody.innerHTML = urls.map(u => \`
        <tr>
          <td><span class="short-code">\${u.shortCode}</span></td>
          <td class="url" title="\${u.originalUrl}">\${u.originalUrl}</td>
          <td>
            \${u.isActive 
              ? '<span class="tag active">正常</span>' 
              : '<span class="tag inactive">停用</span>'}
            \${u.customCode 
              ? '<span class="tag custom">自定义</span>' 
              : '<span class="tag system">系统</span>'}
          </td>
          <td><strong>\${u.accessCount.toLocaleString()}</strong></td>
          <td>\${new Date(u.createdAt).toLocaleString()}</td>
          <td>\${u.expiresAt ? new Date(u.expiresAt).toLocaleDateString() : '永久'}</td>
          <td>
            \${u.isActive 
              ? '<span class="tag active">● 启用</span>' 
              : '<span class="tag inactive">● 停用</span>'}
          </td>
          <td class="actions">
            <button class="btn btn-primary" onclick="viewStats('\${u.shortCode}')">📊 统计</button>
            \${u.isActive 
              ? '<button class="btn btn-danger" onclick="toggleStatus(\\'\${u.shortCode}\\', false)">停用</button>'
              : '<button class="btn btn-success" onclick="toggleStatus(\\'\${u.shortCode}\\', true)">恢复</button>'}
          </td>
        </tr>
      \`).join('');
    }

    function renderPagination() {
      const totalPages = Math.ceil(currentTotal / pageSize);
      const info = document.getElementById('paginationInfo');
      const prevBtn = document.getElementById('prevBtn');
      const nextBtn = document.getElementById('nextBtn');
      
      info.textContent = \`第 \${currentPage + 1} / \${Math.max(1, totalPages)} 页，共 \${currentTotal} 条\`;
      prevBtn.disabled = currentPage <= 0;
      nextBtn.disabled = currentPage >= totalPages - 1;
    }

    function prevPage() {
      if (currentPage > 0) {
        currentPage--;
        loadData();
      }
    }

    function nextPage() {
      currentPage++;
      loadData();
    }

    function resetSearch() {
      document.getElementById('searchInput').value = '';
      currentPage = 0;
      loadData();
    }

    async function toggleStatus(shortCode, activate) {
      const action = activate ? 'reactivate' : 'deactivate';
      const confirmMsg = activate 
        ? '确定要恢复此短链接吗？'
        : '确定要停用此短链接吗？停用后用户访问将看到失效页面。';
      
      if (!confirm(confirmMsg)) return;

      try {
        const res = await fetch(\`/api/urls/\${shortCode}/\${action}\`, { method: 'POST' });
        const data = await res.json();
        
        if (data.success) {
          showToast(activate ? '已恢复' : '已停用');
          loadData();
        } else {
          showToast(data.error || '操作失败', 'error');
        }
      } catch (e) {
        showToast('操作失败', 'error');
      }
    }

    async function viewStats(shortCode) {
      try {
        const res = await fetch(\`/api/urls/\${shortCode}/stats\`);
        const data = await res.json();
        
        if (data.success) {
          renderStatsModal(data.data);
        } else {
          showToast(data.error || '加载失败', 'error');
        }
      } catch (e) {
        showToast('加载失败', 'error');
      }
    }

    function renderStatsModal(data) {
      document.getElementById('modalTitle').textContent = \`📊 \${data.shortCode} 访问统计\`;
      
      const basic = data.basic || {};
      const daily = data.dailyStats || [];
      const maxVisits = Math.max(1, ...daily.map(d => d.visits || 0));
      
      const chartHtml = daily.length > 0 ? \`
        <div class="chart-container">
          <h3 style="margin-top: 24px;">最近30天访问趋势</h3>
          <div class="chart-bar">
            \${daily.slice().reverse().map(d => \`
              <div class="bar" style="height: \${((d.visits || 0) / maxVisits) * 100}%" title="\${d.date}: \${d.visits} 次"></div>
            \`).join('')}
          </div>
          <div class="chart-labels">
            \${daily.slice().reverse().map((d, i) => \`
              <div class="label">\${i % 5 === 0 ? d.date.slice(5) : ''}</div>
            \`).join('')}
          </div>
        </div>
      \` : '<p style="color: #999;">暂无历史访问数据</p>';

      document.getElementById('modalBody').innerHTML = \`
        <div class="stat-row">
          <span class="label">短链接</span>
          <span class="val"><a href="\${data.shortUrl}" target="_blank">\${data.shortCode}</a></span>
        </div>
        <div class="stat-row">
          <span class="label">原链接</span>
          <span class="val" style="max-width: 300px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;" title="\${data.originalUrl}">\${data.originalUrl}</span>
        </div>
        <div class="stat-row">
          <span class="label">状态</span>
          <span class="val">\${data.isActive ? '<span class="tag active">正常</span>' : '<span class="tag inactive">已停用</span>'}</span>
        </div>
        <div class="stat-row">
          <span class="label">创建时间</span>
          <span class="val">\${new Date(data.createdAt).toLocaleString()}</span>
        </div>
        <div class="stat-row">
          <span class="label">过期时间</span>
          <span class="val">\${data.expiresAt ? new Date(data.expiresAt).toLocaleString() : '永久有效'}</span>
        </div>
        <hr style="margin: 20px 0; border: none; border-top: 1px solid #eee;">
        <h3 style="margin: 0 0 16px;">汇总数据</h3>
        <div class="stat-row">
          <span class="label">总访问量</span>
          <span class="val" style="font-size: 20px; color: #667eea;">\${(basic.totalVisits || 0).toLocaleString()}</span>
        </div>
        <div class="stat-row">
          <span class="label">独立访客</span>
          <span class="val">\${(basic.uniqueVisitors || 0).toLocaleString()}</span>
        </div>
        <div class="stat-row">
          <span class="label">首次访问</span>
          <span class="val">\${basic.firstVisit ? new Date(basic.firstVisit).toLocaleString() : '暂无'}</span>
        </div>
        <div class="stat-row">
          <span class="label">最近访问</span>
          <span class="val">\${basic.lastVisit ? new Date(basic.lastVisit).toLocaleString() : '暂无'}</span>
        </div>
        \${chartHtml}
      \`;
      
      document.getElementById('statsModal').classList.add('show');
    }

    function closeModal() {
      document.getElementById('statsModal').classList.remove('show');
    }

    function updateBufferCard(bufferData) {
      document.getElementById('bufferStatus').textContent = \`\${bufferData.bufferLength}/\${bufferData.bufferSize}\`;
      document.getElementById('bufferSub').textContent = \`使用率 \${bufferData.utilizationPercent}% · 上次落库: \${bufferData.lastFlushTimeFormatted}\`;
      const bufferCard = document.getElementById('bufferCard');
      if (bufferCard) {
        const valueEl = bufferCard.querySelector('.value');
        if (valueEl) {
          if (bufferData.utilizationPercent > 80) {
            valueEl.style.color = '#ef4444';
          } else if (bufferData.utilizationPercent > 50) {
            valueEl.style.color = '#f59e0b';
          } else {
            valueEl.style.color = '#10b981';
          }
        }
      }
    }

    async function refreshStats() {
      try {
        const [health, buffer] = await Promise.all([
          fetch('/api/health').then(r => r.json()),
          fetch('/api/stats/buffer').then(r => r.json())
        ]);
        
        document.getElementById('totalUrls').textContent = health.stats.totalUrls.toLocaleString();
        document.getElementById('totalVisits').textContent = health.stats.totalVisits.toLocaleString();
        document.getElementById('totalUnique').textContent = health.stats.uniqueVisitors.toLocaleString();
        updateBufferCard(buffer.data);
        
        showToast('统计已刷新');
        loadData();
      } catch (e) {
        showToast('刷新失败', 'error');
      }
    }

    document.getElementById('searchInput').addEventListener('keypress', (e) => {
      if (e.key === 'Enter') {
        currentPage = 0;
        loadData();
      }
    });

    document.getElementById('statsModal').addEventListener('click', (e) => {
      if (e.target.id === 'statsModal') closeModal();
    });

    loadData();
    setInterval(refreshStats, 30000);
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
    case 'deactivated':
      res.send(RedirectService.getDeactivatedPage(result.data || {}));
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
║   📊 Admin:     http://localhost:${PORT}/admin             ║
║   🔌 API Base:  http://localhost:${PORT}/api             ║
║   💾 Database:  ${config.database.path}                    ║
║                                                        ║
╚════════════════════════════════════════════════════════════╝
  `);
});

process.on('SIGTERM', () => {
  console.log('Received SIGTERM, shutting down gracefully...');
  if (statsCollector.flushTimer) {
    clearInterval(statsCollector.flushTimer);
  }
  statsCollector.isShuttingDown = true;
  statsCollector.flush();
  server.close(() => {
    try { db.close(); } catch (e) {}
    process.exit(0);
  });
});

process.on('SIGINT', () => {
  console.log('Received SIGINT, shutting down gracefully...');
  if (statsCollector.flushTimer) {
    clearInterval(statsCollector.flushTimer);
  }
  statsCollector.isShuttingDown = true;
  statsCollector.flush();
  server.close(() => {
    try { db.close(); } catch (e) {}
    process.exit(0);
  });
});

module.exports = app;
