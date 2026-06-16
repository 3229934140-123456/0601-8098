const config = require('../config');
const StatsModel = require('../models/stats.model');
const UrlModel = require('../models/url.model');

class StatsCollector {
  constructor() {
    this.buffer = [];
    this.bufferSize = config.stats.asyncBufferSize;
    this.flushInterval = config.stats.flushInterval;
    this.flushTimer = null;
    this.isShuttingDown = false;
    this._startAutoFlush();
    this._setupShutdownHandlers();
  }

  _startAutoFlush() {
    this.flushTimer = setInterval(() => {
      if (this.buffer.length > 0) {
        this.flush();
      }
    }, this.flushInterval);

    this.flushTimer.unref();
  }

  _setupShutdownHandlers() {
    const shutdown = () => {
      if (this.isShuttingDown) return;
      this.isShuttingDown = true;
      
      console.log('[StatsCollector] Shutting down, flushing remaining stats...');
      
      if (this.flushTimer) {
        clearInterval(this.flushTimer);
        this.flushTimer = null;
      }
      
      if (this.buffer.length > 0) {
        this.flush();
      }
      
      process.exit(0);
    };

    process.on('SIGTERM', shutdown);
    process.on('SIGINT', shutdown);
    process.on('exit', () => {
      if (!this.isShuttingDown) {
        shutdown();
      }
    });
  }

  trackAccess(urlId, request = null) {
    if (!urlId) return;

    const record = {
      urlId,
      accessedAt: Date.now(),
      ipAddress: request ? this._getClientIp(request) : null,
      userAgent: request ? request.headers['user-agent'] : null,
      referer: request ? request.headers['referer'] : null
    };

    this.buffer.push(record);

    if (this.buffer.length >= this.bufferSize) {
      setImmediate(() => this.flush());
    }
  }

  trackAccessSync(urlId, request = null) {
    if (!urlId) return;

    const record = {
      urlId,
      accessedAt: Date.now(),
      ipAddress: request ? this._getClientIp(request) : null,
      userAgent: request ? request.headers['user-agent'] : null,
      referer: request ? request.headers['referer'] : null
    };

    try {
      UrlModel.incrementAccessCount(urlId);
      StatsModel.insert(record);
    } catch (e) {
      console.error('[StatsCollector] Sync track error:', e.message);
    }
  }

  flush() {
    if (this.buffer.length === 0) return 0;

    const records = [...this.buffer];
    this.buffer = [];

    try {
      const insertedCount = StatsModel.bulkInsert(records);
      
      const urlIdCounts = new Map();
      records.forEach(r => {
        urlIdCounts.set(r.urlId, (urlIdCounts.get(r.urlId) || 0) + 1);
      });

      for (const [urlId, count] of urlIdCounts) {
        this._incrementCountBatch(urlId, count);
      }

      console.log(`[StatsCollector] Flushed ${insertedCount} records, updated ${urlIdCounts.size} URL counters`);
      return insertedCount;
    } catch (e) {
      console.error('[StatsCollector] Flush error:', e.message);
      this.buffer.unshift(...records);
      
      if (this.buffer.length > this.bufferSize * 2) {
        console.warn('[StatsCollector] Buffer overflow, dropping oldest records');
        this.buffer = this.buffer.slice(-this.bufferSize);
      }
      
      return 0;
    }
  }

  _incrementCountBatch(urlId, count) {
    const stmt = UrlModel.incrementAccessCount;
    for (let i = 0; i < count; i++) {
      try {
        stmt(urlId);
      } catch (e) {
        console.error('[StatsCollector] Increment count error:', e.message);
      }
    }
  }

  _getClientIp(request) {
    const forwardedFor = request.headers['x-forwarded-for'];
    if (forwardedFor) {
      return forwardedFor.split(',')[0].trim();
    }
    
    const realIp = request.headers['x-real-ip'];
    if (realIp) {
      return realIp;
    }
    
    return request.ip || (request.connection && request.connection.remoteAddress);
  }

  getBufferStatus() {
    return {
      bufferLength: this.buffer.length,
      bufferSize: this.bufferSize,
      flushInterval: this.flushInterval,
      isShuttingDown: this.isShuttingDown
    };
  }

  getUrlStats(urlId, startDate = null, endDate = null) {
    const basicStats = StatsModel.getUrlStats(urlId, startDate, endDate);
    const dailyStats = StatsModel.getDailyStats(urlId, 30);
    
    return {
      totalVisits: basicStats.total_visits,
      uniqueVisitors: basicStats.unique_visitors,
      firstVisit: basicStats.first_visit,
      lastVisit: basicStats.last_visit,
      dailyStats
    };
  }

  getTopUrls(limit = 10) {
    const startDate = Date.now() - 7 * 24 * 60 * 60 * 1000;
    return StatsModel.getTopUrls(limit, startDate);
  }

  getTotalStats() {
    return StatsModel.getTotalStats();
  }

  cleanupOldStats(retentionDays = 90) {
    return StatsModel.cleanupOldRecords(retentionDays);
  }
}

module.exports = new StatsCollector();
