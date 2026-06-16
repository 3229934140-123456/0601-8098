const express = require('express');
const router = express.Router();
const UrlService = require('../services/urlService');
const RedirectService = require('../services/redirectService');
const statsCollector = require('../services/statsCollector');
const malwareGuard = require('../services/malwareGuard');
const { getClientIp } = require('../middleware');
const { ShortCodeGenerator } = require('../services/encoder');

router.get('/health', (req, res) => {
  const bufferStatus = statsCollector.getBufferStatus();
  const totalStats = statsCollector.getTotalStats();
  
  res.json({
    status: 'ok',
    timestamp: Date.now(),
    uptime: process.uptime(),
    stats: {
      totalUrls: totalStats.total_urls,
      totalVisits: totalStats.total_visits,
      uniqueVisitors: totalStats.total_unique_visitors
    },
    buffer: bufferStatus
  });
});

router.post('/urls', async (req, res) => {
  const clientIp = getClientIp(req);
  const result = await UrlService.createShortUrl(req.body, clientIp);
  
  if (!result.success) {
    return res.status(400).json(result);
  }
  
  res.status(201).json(result);
});

router.get('/urls', (req, res) => {
  const offset = parseInt(req.query.offset) || 0;
  const limit = Math.min(parseInt(req.query.limit) || 100, 1000);
  
  const result = UrlService.listUrls(offset, limit);
  res.json(result);
});

router.get('/urls/:shortCode', (req, res) => {
  const { shortCode } = req.params;
  const result = UrlService.getShortUrlInfo(shortCode);
  
  if (!result.success) {
    return res.status(404).json(result);
  }
  
  res.json(result);
});

router.get('/urls/:shortCode/preview', (req, res) => {
  const { shortCode } = req.params;
  const result = RedirectService.resolvePreview(shortCode);
  
  if (!result.success) {
    return res.status(result.statusCode || 404).json(result);
  }
  
  res.json(result);
});

router.get('/urls/:shortCode/stats', (req, res) => {
  const { shortCode } = req.params;
  const urlResult = UrlService.getShortUrlInfo(shortCode);
  
  if (!urlResult.success) {
    return res.status(404).json(urlResult);
  }
  
  const stats = statsCollector.getUrlStats(urlResult.data.id);
  
  res.json({
    success: true,
    data: {
      shortCode,
      basic: {
        accessCount: urlResult.data.accessCount,
        createdAt: urlResult.data.createdAt,
        expiresAt: urlResult.data.expiresAt
      },
      detailed: stats
    }
  });
});

router.delete('/urls/:shortCode', (req, res) => {
  const { shortCode } = req.params;
  const result = UrlService.deleteShortUrl(shortCode);
  
  if (!result.success) {
    return res.status(404).json(result);
  }
  
  res.json(result);
});

router.get('/stats/top', (req, res) => {
  const limit = Math.min(parseInt(req.query.limit) || 10, 100);
  const topUrls = statsCollector.getTopUrls(limit);
  
  res.json({
    success: true,
    data: {
      period: 'last_7_days',
      topUrls
    }
  });
});

router.get('/stats/total', (req, res) => {
  const totalStats = statsCollector.getTotalStats();
  
  res.json({
    success: true,
    data: {
      totalUrls: totalStats.total_urls,
      totalVisits: totalStats.total_visits,
      uniqueVisitors: totalStats.total_unique_visitors
    }
  });
});

router.post('/admin/cleanup-expired', (req, res) => {
  const result = UrlService.cleanupExpiredUrls();
  res.json(result);
});

router.get('/admin/blocklist', (req, res) => {
  const blockList = malwareGuard.getBlockList();
  res.json({
    success: true,
    data: { blockList, count: blockList.length }
  });
});

router.post('/admin/blocklist', (req, res) => {
  const { domain } = req.body;
  
  if (!domain || typeof domain !== 'string') {
    return res.status(400).json({
      success: false,
      error: 'Domain is required'
    });
  }
  
  malwareGuard.addToBlockList(domain);
  res.json({
    success: true,
    data: { domain, added: true }
  });
});

router.delete('/admin/blocklist/:domain', (req, res) => {
  const { domain } = req.params;
  const removed = malwareGuard.removeFromBlockList(domain);
  
  res.json({
    success: true,
    data: { domain, removed }
  });
});

router.post('/admin/blocklist/reload', (req, res) => {
  const count = malwareGuard.reloadBlockList();
  res.json({
    success: true,
    data: { count }
  });
});

router.post('/admin/stats/flush', (req, res) => {
  const count = statsCollector.flush();
  res.json({
    success: true,
    data: { flushedCount: count }
  });
});

router.post('/admin/stats/cleanup', (req, res) => {
  const retentionDays = parseInt(req.body.retentionDays) || 90;
  const deletedCount = statsCollector.cleanupOldStats(retentionDays);
  
  res.json({
    success: true,
    data: { retentionDays, deletedCount }
  });
});

router.post('/check-url', (req, res) => {
  const { url } = req.body;
  
  if (!url) {
    return res.status(400).json({
      success: false,
      error: 'URL is required'
    });
  }
  
  const result = malwareGuard.checkUrl(url);
  res.json({ success: true, data: result });
});

router.get('/encoder/test', (req, res) => {
  const id = parseInt(req.query.id) || Date.now() % 1000000;
  const { Base62Encoder } = require('../services/encoder');
  
  const normal = Base62Encoder.encode(id);
  const obfuscated = Base62Encoder.encodeObfuscated(id);
  
  res.json({
    success: true,
    data: {
      id,
      normalEncoding: normal,
      obfuscatedEncoding: obfuscated,
      decodedFromObfuscated: Base62Encoder.decodeObfuscated(obfuscated),
      isSystemGenerated: ShortCodeGenerator.isSystemGenerated(obfuscated)
    }
  });
});

module.exports = router;
