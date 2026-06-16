const UrlModel = require('../models/url.model');
const statsCollector = require('./statsCollector');
const malwareGuard = require('./malwareGuard');
const config = require('../config');

class RedirectService {
  static async resolve(shortCode, request) {
    const url = UrlModel.findByShortCode(shortCode, true);
    
    if (!url) {
      return {
        success: false,
        error: 'Short URL not found',
        statusCode: 404,
        page: 'not-found'
      };
    }

    if (!url.isActive) {
      return {
        success: false,
        error: 'Short URL has been deactivated',
        statusCode: 410,
        page: 'deactivated',
        data: {
          shortCode,
          originalUrl: url.originalUrl
        }
      };
    }

    if (url.expiresAt && url.expiresAt < Date.now()) {
      return {
        success: false,
        error: 'Short URL has expired',
        statusCode: 410,
        page: 'expired',
        data: {
          shortCode,
          originalUrl: url.originalUrl,
          expiredAt: url.expiresAt
        }
      };
    }

    const malwareCheck = malwareGuard.checkUrl(url.originalUrl);
    if (!malwareCheck.safe) {
      return {
        success: false,
        error: 'This URL has been blocked for security reasons',
        statusCode: 403,
        page: 'blocked',
        reasons: malwareCheck.reasons
      };
    }

    setImmediate(() => {
      statsCollector.trackAccess(url.id, request);
    });

    const cacheControl = this._getCacheControl(url);
    
    return {
      success: true,
      redirectUrl: url.originalUrl,
      statusCode: 302,
      cacheControl,
      data: {
        shortCode,
        originalUrl: url.originalUrl,
        customCode: url.customCode,
        expiresAt: url.expiresAt
      }
    };
  }

  static resolvePreview(shortCode) {
    const url = UrlModel.findByShortCode(shortCode, true);
    
    if (!url) {
      return {
        success: false,
        error: 'Short URL not found',
        statusCode: 404
      };
    }

    if (!url.isActive) {
      return {
        success: false,
        error: 'Short URL has been deactivated',
        statusCode: 410,
        data: {
          shortCode,
          originalUrl: url.originalUrl,
          isActive: false
        }
      };
    }

    if (url.expiresAt && url.expiresAt < Date.now()) {
      return {
        success: false,
        error: 'Short URL has expired',
        statusCode: 410,
        data: {
          shortCode,
          originalUrl: url.originalUrl,
          expiredAt: url.expiresAt,
          isActive: false
        }
      };
    }

    const malwareCheck = malwareGuard.checkUrl(url.originalUrl);

    return {
      success: true,
      data: {
        shortCode,
        originalUrl: url.originalUrl,
        customCode: url.customCode,
        createdAt: url.createdAt,
        expiresAt: url.expiresAt,
        accessCount: url.accessCount || 0,
        isActive: true,
        securityCheck: malwareCheck
      }
    };
  }

  static _getCacheControl(url) {
    if (url.expiresAt) {
      const maxAge = Math.max(0, Math.floor((url.expiresAt - Date.now()) / 1000));
      if (maxAge < 60) {
        return 'no-store, no-cache, must-revalidate';
      }
      return `public, max-age=${Math.min(maxAge, 3600)}`;
    }
    
    return 'public, max-age=300';
  }

  static getDeactivatedPage(data) {
    return `
<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>链接已失效</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; display: flex; justify-content: center; align-items: center; min-height: 100vh; margin: 0; background: linear-gradient(135deg, #fa709a 0%, #fee140 100%); }
    .card { background: white; padding: 48px; border-radius: 16px; box-shadow: 0 20px 60px rgba(0,0,0,0.3); text-align: center; max-width: 480px; }
    h1 { color: #e67e22; font-size: 28px; margin: 0 0 16px; }
    p { color: #666; line-height: 1.6; margin: 0 0 24px; }
    .original-url { word-break: break-all; background: #f5f5f5; padding: 12px; border-radius: 6px; font-family: monospace; font-size: 13px; color: #555; margin-bottom: 24px; }
    a.btn { display: inline-block; padding: 12px 32px; background: #e67e22; color: white; text-decoration: none; border-radius: 8px; font-weight: 500; transition: transform 0.2s; }
    a.btn:hover { transform: translateY(-2px); background: #d35400; }
    .status-tag { display: inline-block; padding: 4px 12px; background: #fff3e0; color: #e67e22; border-radius: 4px; font-size: 12px; margin-bottom: 16px; font-weight: 500; }
  </style>
</head>
<body>
  <div class="card">
    <span class="status-tag">已失效</span>
    <h1>🚫 链接已失效</h1>
    <p>抱歉，该短链接已被管理员手动停用。</p>
    <p style="font-size: 14px; color: #999;">如需恢复访问，请联系链接创建者或管理员。</p>
    <div class="original-url" title="${data.originalUrl || ''}">
      原链接：${data.originalUrl || '未知'}
    </div>
    <a href="${config.server.baseUrl}" class="btn">返回首页</a>
  </div>
</body>
</html>`;
  }

  static getExpiredPage(data) {
    const expiredDate = data.expiredAt ? new Date(data.expiredAt).toLocaleString() : 'Unknown';
    
    return `
<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>链接已过期</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; display: flex; justify-content: center; align-items: center; min-height: 100vh; margin: 0; background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); }
    .card { background: white; padding: 48px; border-radius: 16px; box-shadow: 0 20px 60px rgba(0,0,0,0.3); text-align: center; max-width: 480px; }
    .status-tag { display: inline-block; padding: 4px 12px; background: #e8eaf6; color: #667eea; border-radius: 4px; font-size: 12px; margin-bottom: 16px; font-weight: 500; }
    h1 { color: #e74c3c; font-size: 28px; margin: 0 0 16px; }
    p { color: #666; line-height: 1.6; margin: 0 0 24px; }
    .expired-info { background: #fef3f2; padding: 16px; border-radius: 8px; margin-bottom: 24px; }
    .expired-info p { margin: 0; color: #c0392b; font-size: 14px; }
    .original-url { word-break: break-all; background: #f5f5f5; padding: 12px; border-radius: 6px; font-family: monospace; font-size: 13px; color: #555; margin-bottom: 24px; }
    a.btn { display: inline-block; padding: 12px 32px; background: #667eea; color: white; text-decoration: none; border-radius: 8px; font-weight: 500; transition: transform 0.2s; }
    a.btn:hover { transform: translateY(-2px); background: #5a67d8; }
  </style>
</head>
<body>
  <div class="card">
    <span class="status-tag">已过期</span>
    <h1>🔗 链接已过期</h1>
    <p>抱歉，您访问的短链接已超过有效期。</p>
    <div class="expired-info">
      <p>过期时间：${expiredDate}</p>
    </div>
    <div class="original-url" title="${data.originalUrl || ''}">
      原链接：${data.originalUrl || '未知'}
    </div>
    <a href="${config.server.baseUrl}" class="btn">返回首页</a>
  </div>
</body>
</html>`;
  }

  static getNotFoundPage() {
    return `
<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>链接不存在</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; display: flex; justify-content: center; align-items: center; min-height: 100vh; margin: 0; background: linear-gradient(135deg, #11998e 0%, #38ef7d 100%); }
    .card { background: white; padding: 48px; border-radius: 16px; box-shadow: 0 20px 60px rgba(0,0,0,0.3); text-align: center; max-width: 480px; }
    .status-tag { display: inline-block; padding: 4px 12px; background: #e8f5e9; color: #11998e; border-radius: 4px; font-size: 12px; margin-bottom: 16px; font-weight: 500; }
    h1 { color: #2c3e50; font-size: 28px; margin: 0 0 16px; }
    p { color: #666; line-height: 1.6; margin: 0 0 24px; }
    a.btn { display: inline-block; padding: 12px 32px; background: #11998e; color: white; text-decoration: none; border-radius: 8px; font-weight: 500; transition: transform 0.2s; }
    a.btn:hover { transform: translateY(-2px); background: #0f7c72; }
  </style>
</head>
<body>
  <div class="card">
    <span class="status-tag">不存在</span>
    <h1>🔍 链接不存在</h1>
    <p>抱歉，您访问的短链接不存在或已被删除。</p>
    <p style="font-size: 14px; color: #999;">请检查链接是否正确，或联系链接创建者。</p>
    <a href="${config.server.baseUrl}" class="btn">返回首页</a>
  </div>
</body>
</html>`;
  }

  static getBlockedPage(reasons) {
    return `
<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>链接已被阻止</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; display: flex; justify-content: center; align-items: center; min-height: 100vh; margin: 0; background: linear-gradient(135deg, #f093fb 0%, #f5576c 100%); }
    .card { background: white; padding: 48px; border-radius: 16px; box-shadow: 0 20px 60px rgba(0,0,0,0.3); text-align: center; max-width: 480px; }
    .status-tag { display: inline-block; padding: 4px 12px; background: #fce4ec; color: #e74c3c; border-radius: 4px; font-size: 12px; margin-bottom: 16px; font-weight: 500; }
    h1 { color: #e74c3c; font-size: 28px; margin: 0 0 16px; }
    p { color: #666; line-height: 1.6; margin: 0 0 24px; }
    .reasons { text-align: left; background: #fef3f2; padding: 16px; border-radius: 8px; margin-bottom: 24px; }
    .reasons ul { margin: 0; padding-left: 20px; }
    .reasons li { color: #c0392b; font-size: 14px; margin-bottom: 8px; }
    a.btn { display: inline-block; padding: 12px 32px; background: #e74c3c; color: white; text-decoration: none; border-radius: 8px; font-weight: 500; transition: transform 0.2s; }
    a.btn:hover { transform: translateY(-2px); background: #c0392b; }
  </style>
</head>
<body>
  <div class="card">
    <span class="status-tag">已阻止</span>
    <h1>⚠️ 安全警告</h1>
    <p>此链接已被安全系统阻止访问。</p>
    ${reasons && reasons.length > 0 ? `
    <div class="reasons">
      <p style="margin: 0 0 12px; color: #c0392b; font-weight: 500;">检测到以下安全风险：</p>
      <ul>
        ${reasons.map(r => `<li>${r}</li>`).join('')}
      </ul>
    </div>
    ` : ''}
    <p style="font-size: 14px; color: #999;">为了保护您的安全，我们阻止了此链接的跳转。</p>
    <a href="${config.server.baseUrl}" class="btn">返回首页</a>
  </div>
</body>
</html>`;
  }
}

module.exports = RedirectService;
