const Joi = require('joi');
const config = require('../config');
const UrlModel = require('../models/url.model');
const { ShortCodeGenerator } = require('./encoder');
const malwareGuard = require('./malwareGuard');
const statsCollector = require('./statsCollector');

const createUrlSchema = Joi.object({
  originalUrl: Joi.string()
    .uri({ scheme: ['http', 'https'] })
    .max(config.security.maxUrlLength)
    .required(),
  customCode: Joi.string()
    .min(config.shortCode.minLength)
    .max(config.shortCode.maxLength)
    .pattern(new RegExp(`^[${config.shortCode.charset.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')}]+$`))
    .optional(),
  expiresAt: Joi.number()
    .integer()
    .min(Date.now())
    .optional(),
  expirationDays: Joi.number()
    .integer()
    .min(1)
    .max(3650)
    .optional(),
  allowDuplicate: Joi.boolean().default(false)
});

class UrlService {
  static async createShortUrl(data, clientIp = null) {
    const { error, value } = createUrlSchema.validate(data);
    if (error) {
      return { success: false, error: error.details[0].message };
    }

    const { originalUrl, customCode, expiresAt, expirationDays, allowDuplicate } = value;

    const malwareCheck = malwareGuard.checkUrl(originalUrl);
    if (!malwareCheck.safe) {
      return {
        success: false,
        error: '该URL因安全原因被阻止',
        errorCode: 'SECURITY_BLOCKED',
        reasons: malwareCheck.reasons
      };
    }

    if (!allowDuplicate && !customCode) {
      const existingUrls = UrlModel.findByOriginalUrl(originalUrl);
      if (existingUrls.length > 0) {
        const existing = existingUrls[0];
        const now = Date.now();
        if (!existing.expiresAt || existing.expiresAt > now) {
          return {
            success: true,
            data: {
              id: existing.id,
              shortCode: existing.shortCode,
              originalUrl: existing.originalUrl,
              shortUrl: `${config.server.baseUrl}/${existing.shortCode}`,
              createdAt: existing.createdAt,
              expiresAt: existing.expiresAt,
              accessCount: existing.accessCount,
              isNew: false,
              warnings: malwareCheck.warnings
            }
          };
        }
      }
    }

    let shortCode;
    let isCustom = false;

    if (customCode) {
      const validation = ShortCodeGenerator.isValidCustomCode(customCode);
      if (!validation.valid) {
        return {
          success: false,
          error: validation.errors[0] || '自定义短码无效',
          errorCode: 'INVALID_CUSTOM_CODE',
          details: validation.errors
        };
      }

      const conflictDetails = ShortCodeGenerator.getConflictDetails(customCode);
      if (conflictDetails) {
        return {
          success: false,
          error: `自定义短码 '${customCode}' 已被占用`,
          errorCode: 'CUSTOM_CODE_CONFLICT',
          conflict: {
            shortCode: conflictDetails.shortCode,
            createdAt: conflictDetails.createdAt,
            isActive: conflictDetails.isActive,
            isCustom: conflictDetails.customCode
          }
        };
      }

      shortCode = customCode;
      isCustom = true;
    } else {
      let retries = 0;
      const maxRetries = 20;
      const finalExpiresAt = expiresAt || (expirationDays ? Date.now() + expirationDays * 24 * 60 * 60 * 1000 : null);
      
      while (retries < maxRetries) {
        try {
          shortCode = await ShortCodeGenerator.generate();
        } catch (e) {
          console.error(`[UrlService] ShortCodeGenerator failed: ${e.message}`);
          retries++;
          continue;
        }
        
        const urlId = UrlModel.create({
          shortCode,
          originalUrl,
          customCode: false,
          expiresAt: finalExpiresAt,
          createdByIp: clientIp
        });

        if (urlId !== -1) {
          const createdUrl = UrlModel.findById(urlId);
          return {
            success: true,
            data: {
              id: createdUrl.id,
              shortCode: createdUrl.shortCode,
              originalUrl: createdUrl.originalUrl,
              shortUrl: `${config.server.baseUrl}/${createdUrl.shortCode}`,
              customCode: createdUrl.customCode,
              createdAt: createdUrl.createdAt,
              expiresAt: createdUrl.expiresAt,
              accessCount: createdUrl.accessCount || 0,
              isNew: true,
              warnings: malwareCheck.warnings
            }
          };
        }

        retries++;
        console.warn(`[UrlService] DB unique conflict for ${shortCode}, retrying (${retries}/${maxRetries}) with new code...`);
      }

      return {
        success: false,
        error: '生成短码失败，请重试',
        errorCode: 'GENERATE_FAILED'
      };
    }

    let finalExpiresAt = expiresAt;
    if (!finalExpiresAt && expirationDays) {
      finalExpiresAt = Date.now() + expirationDays * 24 * 60 * 60 * 1000;
    }

    const urlId = UrlModel.create({
      shortCode,
      originalUrl,
      customCode: isCustom,
      expiresAt: finalExpiresAt,
      createdByIp: clientIp
    });

    if (urlId === -1) {
      return {
        success: false,
        error: '短码创建失败，数据库冲突',
        errorCode: 'DB_CONFLICT'
      };
    }

    const createdUrl = UrlModel.findById(urlId);

    return {
      success: true,
      data: {
        id: createdUrl.id,
        shortCode: createdUrl.shortCode,
        originalUrl: createdUrl.originalUrl,
        shortUrl: `${config.server.baseUrl}/${createdUrl.shortCode}`,
        customCode: createdUrl.customCode,
        createdAt: createdUrl.createdAt,
        expiresAt: createdUrl.expiresAt,
        accessCount: createdUrl.accessCount,
        isNew: true,
        warnings: malwareCheck.warnings
      }
    };
  }

  static getShortUrlInfo(shortCode, includeInactive = false) {
    const url = UrlModel.findByShortCode(shortCode, includeInactive);
    if (!url) {
      return { success: false, error: '短链接不存在', errorCode: 'NOT_FOUND' };
    }

    return {
      success: true,
      data: {
        id: url.id,
        shortCode: url.shortCode,
        originalUrl: url.originalUrl,
        shortUrl: `${config.server.baseUrl}/${url.shortCode}`,
        customCode: url.customCode,
        createdAt: url.createdAt,
        expiresAt: url.expiresAt,
        accessCount: url.accessCount || 0,
        isActive: url.isActive
      }
    };
  }

  static getShortUrlStats(shortCode) {
    statsCollector.forceFlush();

    const urlResult = this.getShortUrlInfo(shortCode, true);
    if (!urlResult.success) {
      return urlResult;
    }

    const url = urlResult.data;
    const detailedStats = statsCollector.getUrlStats(url.id);

    return {
      success: true,
      data: {
        shortCode: url.shortCode,
        shortUrl: url.shortUrl,
        originalUrl: url.originalUrl,
        isActive: url.isActive,
        createdAt: url.createdAt,
        expiresAt: url.expiresAt,
        basic: {
          totalVisits: url.accessCount || 0,
          uniqueVisitors: detailedStats.uniqueVisitors || 0,
          firstVisit: detailedStats.firstVisit,
          lastVisit: detailedStats.lastVisit
        },
        dailyStats: detailedStats.dailyStats || []
      }
    };
  }

  static listUrls(offset = 0, limit = 100, includeInactive = true) {
    offset = Math.max(0, parseInt(offset) || 0);
    limit = Math.min(500, Math.max(1, parseInt(limit) || 100));

    const urls = UrlModel.list(offset, limit, includeInactive);
    const total = UrlModel.count(includeInactive);

    return {
      success: true,
      data: {
        urls: urls.map(u => ({
          id: u.id,
          shortCode: u.shortCode,
          originalUrl: u.originalUrl,
          shortUrl: `${config.server.baseUrl}/${u.shortCode}`,
          customCode: u.customCode,
          createdAt: u.createdAt,
          expiresAt: u.expiresAt,
          accessCount: u.accessCount || 0,
          isActive: u.isActive
        })),
        total,
        offset,
        limit,
        hasMore: offset + limit < total
      }
    };
  }

  static searchUrls(keyword, offset = 0, limit = 100) {
    if (!keyword || typeof keyword !== 'string' || keyword.trim().length === 0) {
      return this.listUrls(offset, limit);
    }

    offset = Math.max(0, parseInt(offset) || 0);
    limit = Math.min(500, Math.max(1, parseInt(limit) || 100));
    keyword = keyword.trim();

    const urls = UrlModel.search(keyword, offset, limit);
    const total = UrlModel.searchCount(keyword);

    return {
      success: true,
      data: {
        keyword,
        urls: urls.map(u => ({
          id: u.id,
          shortCode: u.shortCode,
          originalUrl: u.originalUrl,
          shortUrl: `${config.server.baseUrl}/${u.shortCode}`,
          customCode: u.customCode,
          createdAt: u.createdAt,
          expiresAt: u.expiresAt,
          accessCount: u.accessCount || 0,
          isActive: u.isActive
        })),
        total,
        offset,
        limit,
        hasMore: offset + limit < total
      }
    };
  }

  static deactivateShortUrl(shortCode) {
    const url = UrlModel.findByShortCode(shortCode, true);
    if (!url) {
      return { success: false, error: '短链接不存在', errorCode: 'NOT_FOUND' };
    }

    if (!url.isActive) {
      return {
        success: true,
        data: { shortCode, isActive: false, message: '该短链接已处于停用状态' }
      };
    }

    const result = UrlModel.deactivate(url.id);
    return {
      success: true,
      data: {
        shortCode,
        deactivated: result,
        isActive: false
      }
    };
  }

  static reactivateShortUrl(shortCode) {
    const url = UrlModel.findByShortCode(shortCode, true);
    if (!url) {
      return { success: false, error: '短链接不存在', errorCode: 'NOT_FOUND' };
    }

    if (url.isActive) {
      return {
        success: true,
        data: { shortCode, isActive: true, message: '该短链接已处于激活状态' }
      };
    }

    if (url.expiresAt && url.expiresAt < Date.now()) {
      return {
        success: false,
        error: '该短链接已过期，无法恢复，请重新创建',
        errorCode: 'EXPIRED'
      };
    }

    const result = UrlModel.reactivate(url.id);
    return {
      success: true,
      data: {
        shortCode,
        reactivated: result,
        isActive: true
      }
    };
  }

  static cleanupExpiredUrls() {
    const deletedCount = UrlModel.deleteExpired();
    return { success: true, data: { deletedCount } };
  }
}

module.exports = UrlService;
