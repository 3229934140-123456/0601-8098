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
    this.lastFlushTime = null;
    this.totalFlushed = 0;
    this.totalDropped = 0;
    this.flushCount = 0;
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
    const shutdown = (signal) => {
      if (this.isShuttingDown) return;
      this.isShuttingDown = true;
      
      console.log(`[StatsCollector] Received ${signal}, flushing remaining stats (${this.buffer.length} records)...`);
      
      if (this.flushTimer) {
        clearInterval(this.flushTimer);
        this.flushTimer = null;
      }
      
      let attempts = 0;
      const maxAttempts = 5;
      const flushRemaining = () => {
        if (this.buffer.length > 0 && attempts < maxAttempts) {
          attempts++;
          const flushed = this.flush();
          console.log(`[StatsCollector] Flush attempt ${attempts}: ${flushed} records, remaining: ${this.buffer.length}`);
          if (this.buffer.length > 0) {
            setTimeout(flushRemaining, 100);
          } else {
            console.log('[StatsCollector] All stats flushed successfully.');
          }
        } else if (this.buffer.length > 0) {
          console.error(`[StatsCollector] Failed to flush ${this.buffer.length} records after ${maxAttempts} attempts.`);
        }
      };
      
      try {
        flushRemaining();
      } catch (e) {
        console.error('[StatsCollector] Error during shutdown flush:', e.message);
      }
    };

    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));
    process.on('beforeExit', () => {
      if (!this.isShuttingDown) {
        shutdown('beforeExit');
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
    if (this.buffer.length === 0) {
      this.lastFlushTime = Date.now();
      return 0;
    }

    const records = [...this.buffer];
    this.buffer = [];

    try {
      const insertedCount = StatsModel.bulkInsert(records);
      
      const urlIdCounts = new Map();
      records.forEach(r => {
        urlIdCounts.set(r.urlId, (urlIdCounts.get(r.urlId) || 0) + 1);
      });

      const stmt = UrlModel.incrementAccessCount;
      for (const [urlId, count] of urlIdCounts) {
        for (let i = 0; i < count; i++) {
          try {
            stmt(urlId);
          } catch (e) {
            console.error('[StatsCollector] Increment count error:', e.message);
          }
        }
      }

      this.lastFlushTime = Date.now();
      this.totalFlushed += insertedCount;
      this.flushCount++;

      console.log(`[StatsCollector] Flush #${this.flushCount}: ${insertedCount} records, updated ${urlIdCounts.size} URLs. Total: ${this.totalFlushed}`);
      return insertedCount;
    } catch (e) {
      console.error('[StatsCollector] Flush error:', e.message);
      this.buffer.unshift(...records);
      
      if (this.buffer.length > this.bufferSize * 2) {
        const dropCount = this.buffer.length - this.bufferSize;
        console.warn(`[StatsCollector] Buffer overflow, dropping ${dropCount} oldest records (total dropped: ${this.totalDropped + dropCount})`);
        this.totalDropped += dropCount;
        this.buffer = this.buffer.slice(-this.bufferSize);
      }
      
      return 0;
    }
  }

  forceFlush() {
    if (this.buffer.length > 0) {
      return this.flush();
    }
    return 0;
  }

  _getClientIp(request) {
    if (!request) return null;
    
    const forwardedFor = request.headers && request.headers['x-forwarded-for'];
    if (forwardedFor) {
      return forwardedFor.split(',')[0].trim();
    }
    
    const realIp = request.headers && request.headers['x-real-ip'];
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
      isShuttingDown: this.isShuttingDown,
      lastFlushTime: this.lastFlushTime,
      lastFlushTimeFormatted: this.lastFlushTime ? new Date(this.lastFlushTime).toLocaleString() : 'Never',
      totalFlushed: this.totalFlushed,
      totalDropped: this.totalDropped,
      flushCount: this.flushCount,
      utilizationPercent: Math.round((this.buffer.length / this.bufferSize) * 100)
    };
  }

  getUrlStats(urlId, startDate = null, endDate = null) {
    this.forceFlush();

    const basicStats = StatsModel.getUrlStats(urlId, startDate, endDate);
    const dailyStats = StatsModel.getDailyStats(urlId, 30);
    
    return {
      totalVisits: basicStats && basicStats.total_visits ? basicStats.total_visits : 0,
      uniqueVisitors: basicStats && basicStats.unique_visitors ? basicStats.unique_visitors : 0,
      firstVisit: basicStats && basicStats.first_visit ? basicStats.first_visit : null,
      lastVisit: basicStats && basicStats.last_visit ? basicStats.last_visit : null,
      dailyStats: dailyStats || []
    };
  }

  getTopUrls(limit = 10) {
    const startDate = Date.now() - 7 * 24 * 60 * 60 * 1000;
    return StatsModel.getTopUrls(limit, startDate);
  }

  getTotalStats() {
    const stats = StatsModel.getTotalStats();
    return {
      totalUrls: stats && stats.total_urls ? stats.total_urls : 0,
      totalVisits: stats && stats.total_visits ? stats.total_visits : 0,
      totalUniqueVisitors: stats && stats.total_unique_visitors ? stats.total_unique_visitors : 0
    };
  }

  cleanupOldStats(retentionDays = 90) {
    return StatsModel.cleanupOldRecords(retentionDays);
  }
}

module.exports = new StatsCollector();
