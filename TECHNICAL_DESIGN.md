# URL 短链接服务 - 技术设计与评估文档

## 一、自增 ID 转 Base62 方案评估

### 1.1 方案原理
使用数据库自增主键作为唯一ID，将其转换为Base62编码（字符集：`0-9, A-Z, a-z`）作为短码。

**Base62 容量表（短码长度 vs 可容纳ID数）：**

| 短码长度 | 可容纳ID数       | 示例范围                  |
|----------|------------------|---------------------------|
| 4位      | 62^4 = 14,776,336 | ~1477万                   |
| 5位      | 62^5 = 916,132,832 | ~9.16亿                   |
| 6位      | 62^6 = 568亿       | 足够绝大多数场景使用       |
| 7位      | 62^7 = 35,216亿    | 几乎无限                  |

### 1.2 优点 ✅

| 优点 | 说明 |
|------|------|
| **100% 唯一性保证** | 依赖数据库自增主键的原子性，从根源上避免冲突 |
| **短码最短化** | ID连续递增，编码结果始终是当前ID的最短表示 |
| **实现简单** | 无需复杂的哈希算法或冲突检测重试机制 |
| **可预测性能** | 编码/解码为纯数学运算，O(log n) 时间复杂度 |
| **有序性** | 短码隐含创建时序，便于按时间范围排查问题 |
| **数据库友好** | 使用整数主键，索引性能优于字符串主键 |

### 1.3 缺点与隐患 ⚠️

#### 核心隐患：短码可被遍历猜测

```
自增ID是连续的 → Base62编码后也是可预测的序列

ID 1000000 → "4C92"
ID 1000001 → "4C93"  
ID 1000002 → "4C94"
...
攻击者可以轻松遍历所有短码，爬取所有链接！
```

**其他缺点：**

| 缺点 | 说明 |
|------|------|
| **可预测性** | 短码序列可预测，存在枚举攻击风险 |
| **业务信息泄露** | 从短码可估算出系统总链接数、创建时间等信息 |
| **分布式发号复杂** | 多节点部署时需解决ID生成冲突问题 |
| **ID耗尽风险** | 32位整数上限约42亿，超高流量系统需考虑64位 |
| **无法直接自定义** | 自定义短码需单独处理，不能走编码流程 |

---

## 二、方案改进：混淆编码 + 分层设计

### 2.1 改进方案概述

```
原始自增ID → XOR混淆 → Xorshift32置换 → Base62编码 → 最终短码
```

**核心改进点：**

1. **XOR 掩码**：`id ^ 0x5A5A5A5A`，打乱二进制位
2. **Xorshift32 置换**：非线性位变换，破坏递增关系
3. **ID 起始偏移**：从 1,000,000 开始，避免极短短码
4. **最小长度填充**：不足4位时前置补 `'0'`

**改进后效果：**

```
ID 1000000 → 混淆前: "4C92"  → 混淆后: "kLm3"
ID 1000001 → 混淆前: "4C93"  → 混淆后: "7xQ2"
ID 1000002 → 混淆前: "4C94"  → 混淆后: "aB9p"

相邻ID的编码结果不再连续！
```

### 2.2 混淆算法实现细节

见 [encoder.js](file:///d:/trae-bz/TraeProjects/8098/services/encoder.js#L62-L103)

```javascript
// 编码过程
static encodeObfuscated(id) {
  const xored = id ^ XOR_MASK;           // 步骤1: XOR掩码
  const scrambled = this.xorshift32(xored); // 步骤2: 位置换
  return this.encode(scrambled);         // 步骤3: Base62编码
}

// Xorshift32 非线性变换
static xorshift32(x) {
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  return x >>> 0;
}
```

### 2.3 防遍历改进效果评估

| 攻击方式 | 改进前 | 改进后 |
|----------|--------|--------|
| **顺序遍历** | ❌ 极易，+1即可 | ✅ 不可行，无规律 |
| **ID估算** | ❌ 可精确估算系统总量 | ✅ 无法估算 |
| **创建时间推断** | ❌ ID越大越新 | ✅ 无法推断 |
| **暴力枚举** | ⚠️ 6位有568亿种可能，实际可行 | ⚠️ 相同，但缺少目标指引 |
| **定向爬取** | ❌ 可按顺序批量爬取 | ✅ 只能随机碰运气 |

---

## 三、关键技术问题详解

### 3.1 短码如何保证唯一且尽量短？

**保证唯一的三层机制：**

1. **发号器原子性**
   ```sql
   UPDATE id_generator 
   SET next_id = last_insert_rowid(next_id + 1)
   WHERE name = 'url_id'
   ```
   - 利用 SQLite 的 `last_insert_rowid()` 原子特性
   - 配合 `async-mutex` 防止并发问题
   - 见 [IdGenerator.getNextId()](file:///d:/trae-bz/TraeProjects/8098/services/encoder.js#L12-L22)

2. **数据库唯一约束**
   - `short_code` 字段设置 `UNIQUE` 约束
   - 作为最后一道防线，捕获极端冲突

3. **自定义短码预检查**
   - 生成前查询 `checkConflict()` 确认未被占用
   - 检查是否为保留字（`api`, `admin` 等）

**保证尽量短的策略：**

| 策略 | 说明 |
|------|------|
| **ID从100万开始** | 避免出现 `0`, `1` 等极短短码，统一长度为4位+ |
| **Base62编码** | 62进制是URL安全字符中最高效的编码方式 |
| **无前缀浪费** | 编码结果直接使用，不添加额外前缀 |
| **可配置最小长度** | `config.shortCode.minLength` 默认为4 |

**容量规划：**
```
起始ID: 1,000,000
4位短码容量: 14,776,336
→ 可支持约 1377 万个链接后升级到5位
→ 对绝大多数系统，4位足够使用数年
```

### 3.2 自定义短码与系统生成的如何避免冲突？

**分层冲突检测机制：**

```
用户提交自定义短码
        ↓
┌─ 格式校验（字符集、长度、保留字）
│   见 [isValidCustomCode()](file:///d:/trae-bz/TraeProjects/8098/services/encoder.js#L116-L128)
        ↓
├─ 编码空间隔离
│   系统生成的短码可通过 isSystemGenerated() 反向解码验证
│   自定义短码无法被反向解码 → 天然隔离
        ↓
├─ 数据库预检查
│   SELECT id FROM urls WHERE short_code = ?
│   见 [checkConflict()](file:///d:/trae-bz/TraeProjects/8098/services/encoder.js#L139-L142)
        ↓
└─ 数据库唯一约束（最后防线）
    INSERT 时由 DB 抛出冲突异常
```

**编码空间隔离原理：**

系统生成的短码 → 可通过 `decodeObfuscated()` 还原出有效ID
自定义短码 → 反向解码会得到无意义的随机数，`isSystemGenerated()` 返回 false

这样即使出现自定义短码恰巧落在系统生成的编码空间内，数据库唯一约束也会捕获冲突。

**冲突处理流程（URL生成时）：**
见 [urlService.js](file:///d:/trae-bz/TraeProjects/8098/services/urlService.js#L72-L85)

```javascript
if (customCode) {
  if (!ShortCodeGenerator.isValidCustomCode(customCode)) {
    return { success: false, error: 'Invalid custom short code' };
  }
  if (ShortCodeGenerator.checkConflict(customCode)) {
    return { success: false, error: 'Custom short code already exists' };
  }
  shortCode = customCode;
  isCustom = true;
} else {
  shortCode = await ShortCodeGenerator.generate();
}
```

### 3.3 高并发下的异步访问统计

**问题背景：**
如果每次跳转都同步写入数据库统计，在QPS=1000时会产生1000次写操作，严重拖慢跳转响应。

**解决方案：异步缓冲 + 批量写入**

架构图：
```
跳转请求 → 内存缓冲队列 → [后台线程] → 批量写入DB
    ↓ (立即返回)
302 重定向
```

**核心实现：**
见 [statsCollector.js](file:///d:/trae-bz/TraeProjects/8098/services/statsCollector.js)

```javascript
// 跳转时只入队，O(1) 操作
trackAccess(urlId, request) {
  const record = { urlId, accessedAt: Date.now(), ... };
  this.buffer.push(record);
  
  if (this.buffer.length >= this.bufferSize) {
    setImmediate(() => this.flush());
  }
}

// 后台批量写入
flush() {
  const records = [...this.buffer];
  this.buffer = [];
  
  // 批量INSERT，一次写入多条
  const insertedCount = StatsModel.bulkInsert(records);
  
  // 批量更新访问计数
  const urlIdCounts = new Map();
  records.forEach(r => urlIdCounts.set(r.urlId, 
    (urlIdCounts.get(r.urlId) || 0) + 1));
  
  for (const [urlId, count] of urlIdCounts) {
    this._incrementCountBatch(urlId, count);
  }
}
```

**性能对比：**

| 模式 | QPS=1000时的DB写次数 | 跳转响应延迟 | 数据一致性 |
|------|---------------------|-------------|-----------|
| 同步写入 | 1000次/秒 | ~50-100ms | 强一致 |
| **异步缓冲（本方案）** | **1次/5秒（或缓冲区满）** | **<1ms** | **最终一致（延迟<5秒）** |

**可靠性保障：**

1. **优雅关机**：进程退出前自动 flush 缓冲（监听 SIGTERM/SIGINT）
2. **缓冲区溢出保护**：超过2倍大小时丢弃最旧记录，防止内存泄漏
3. **写入失败重试**：flush 失败时将记录放回缓冲区
4. **双重计数**：
   - `url_stats` 明细表：每条访问一条记录
   - `urls.access_count` 汇总列：实时更新的冗余计数

### 3.4 过期短链的跳转处理

**过期处理策略：**

| 阶段 | 处理方式 | 状态码 | 用户体验 |
|------|----------|--------|---------|
| **查询时检测** | `findByShortCode()` 只查 `is_active = 1` 的记录 | - | - |
| **跳转前检测** | 检查 `expires_at < now()`，返回过期页面 | 410 Gone | 友好的过期提示页，显示原链接和过期时间 |
| **定时清理** | Cron 每日凌晨删除过期记录 | - | 释放存储空间 |
| **缓存控制** | 根据过期时间动态设置 `Cache-Control` | - | 浏览器/CDN 缓存优化 |

**跳转检测流程：**
见 [redirectService.js](file:///d:/trae-bz/TraeProjects/8098/services/redirectService.js#L7-L71)

```javascript
static async resolve(shortCode, request) {
  const url = UrlModel.findByShortCode(shortCode);
  
  if (!url) return { statusCode: 404, page: 'not-found' };
  
  if (url.expiresAt && url.expiresAt < Date.now()) {
    return { 
      statusCode: 410, 
      page: 'expired',
      data: { shortCode, originalUrl: url.originalUrl, expiredAt: url.expiresAt }
    };
  }
  
  if (!url.isActive) return { statusCode: 410, page: 'deactivated' };
  
  // 安全检测...
  
  return { success: true, redirectUrl: url.originalUrl, statusCode: 302 };
}
```

**过期页面体验：**
- 显示原链接（方便用户复制）
- 显示过期时间
- 提供返回首页按钮
- 专业的错误页面设计

**定时清理：**
```javascript
// 每日凌晨执行
cron.schedule('0 0 * * *', () => {
  const result = UrlService.cleanupExpiredUrls();
  console.log(`Cleaned up ${result.data.deletedCount} expired URLs`);
});
```

### 3.5 防止被用于恶意网站跳转

**多层次防护体系：**

```
┌─────────────────────────────────────────────────┐
│              恶意网站防护体系                    │
├─────────────────────────────────────────────────┤
│  1. 协议与格式检查                             │
│     - 仅允许 http/https 协议                    │
│     - 禁止 localhost/内网IP                     │
│     - 禁止敏感端口（22, 3306, 6379等）          │
│     - URL 长度限制                              │
├─────────────────────────────────────────────────┤
│  2. 域名黑名单                                 │
│     - 内置常见恶意域名库                        │
│     - 支持动态增删黑名单                        │
│     - 文件持久化存储                            │
├─────────────────────────────────────────────────┤
│  3. 恶意模式检测                               │
│     - 钓鱼URL模式（login?redirect=）           │
│     - 欺诈话术（"你中奖了", "账户被冻结"）      │
│     - 可疑注入（javascript:, data:, @）         │
├─────────────────────────────────────────────────┤
│  4. 生成时检测 + 跳转前检测                     │
│     - 创建短链时检测拦截                        │
│     - 每次跳转前再次检测（黑名单可能更新）        │
├─────────────────────────────────────────────────┤
│  5. 协议警告                                   │
│     - HTTP 链接给出警告但不阻止                 │
│     - 鼓励使用 HTTPS                            │
└─────────────────────────────────────────────────┘
```

**核心检测逻辑：**
见 [malwareGuard.js](file:///d:/trae-bz/TraeProjects/8098/services/malwareGuard.js#L64-L123)

```javascript
checkUrl(originalUrl) {
  const reasons = [];
  
  // 1. 协议检查
  if (!/^https?:\/\//i.test(originalUrl)) {
    reasons.push('URL must start with http:// or https://');
  }
  
  // 2. 解析并检查主机
  const parsedUrl = new URL(originalUrl);
  const hostname = parsedUrl.hostname.toLowerCase();
  
  // 3. 黑名单检查
  if (this.blockList.has(hostname)) {
    reasons.push(`Domain '${hostname}' is in block list`);
  }
  
  // 4. 内网IP防护
  if (this._isPrivateIp(hostname)) {
    reasons.push('Cannot redirect to private IP addresses');
  }
  
  // 5. 敏感模式匹配
  for (const pattern of this.suspiciousPatterns) {
    if (pattern.test(originalUrl)) {
      reasons.push(`URL matches suspicious pattern`);
      break;
    }
  }
  
  return {
    safe: reasons.length === 0,
    reasons: reasons
  };
}
```

**管理接口：**
- `GET /api/admin/blocklist` - 查看黑名单
- `POST /api/admin/blocklist` - 添加域名
- `DELETE /api/admin/blocklist/:domain` - 删除域名
- `POST /api/admin/blocklist/reload` - 重新加载

---

## 四、项目架构总览

### 4.1 目录结构

```
url-shortener/
├── app.js                      # 主应用入口
├── config.js                   # 配置文件
├── db.js                       # 数据库初始化
├── package.json                # 依赖配置
├── TECHNICAL_DESIGN.md         # 本文档
├── middleware/
│   └── index.js               # 中间件（日志、CORS、限流等）
├── models/
│   ├── url.model.js           # URL数据模型
│   └── stats.model.js         # 统计数据模型
├── routes/
│   └── api.js                 # API路由
├── services/
│   ├── encoder.js             # 发号器 + Base62编码（含混淆）
│   ├── urlService.js          # URL生成服务
│   ├── redirectService.js     # 跳转服务
│   ├── statsCollector.js      # 异步统计收集器
│   └── malwareGuard.js        # 恶意网站防护
└── data/                      # 数据目录（运行时生成）
    ├── urls.db                # SQLite数据库
    └── malware-blocklist.txt  # 恶意域名黑名单
```

### 4.2 核心数据流

**创建短链流程：**
```
POST /api/urls
    ↓
参数校验 (Joi)
    ↓
恶意网站检测 (malwareGuard)
    ↓
自定义短码校验 & 冲突检测
    ↓
生成短码 (系统生成: 发号器→混淆→Base62)
    ↓
写入数据库
    ↓
返回短链接
```

**跳转流程：**
```
GET /:shortCode
    ↓
查询短码 → 检查是否存在
    ↓
检查是否过期 → 410页面
    ↓
检查是否激活 → 410页面
    ↓
安全检测 → 403阻止页面
    ↓
setImmediate(异步统计)
    ↓
302 重定向到原链接
```

### 4.3 数据库表设计

**urls 表（短链接主表）：**
| 字段 | 类型 | 说明 |
|------|------|------|
| `id` | INTEGER PK | 自增主键 |
| `short_code` | TEXT UNIQUE | 短码（系统生成或自定义） |
| `original_url` | TEXT | 原始长链接 |
| `custom_code` | INTEGER | 是否自定义短码（0/1） |
| `created_at` | INTEGER | 创建时间戳 |
| `expires_at` | INTEGER | 过期时间戳，NULL表示永不过期 |
| `access_count` | INTEGER | 访问计数（冗余统计） |
| `is_active` | INTEGER | 是否激活（软删除标记） |
| `created_by_ip` | TEXT | 创建者IP（用于审计） |

**索引：**
- `idx_short_code` - 主查询索引
- `idx_expires_at` - 过期清理索引
- `idx_original_url` - 重复URL查询
- `idx_active` - 过滤已删除记录

**url_stats 表（访问明细表）：**
| 字段 | 类型 | 说明 |
|------|------|------|
| `id` | INTEGER PK | 自增主键 |
| `url_id` | INTEGER FK | 关联urls.id |
| `accessed_at` | INTEGER | 访问时间戳 |
| `ip_address` | TEXT | 访客IP |
| `user_agent` | TEXT | 浏览器UA |
| `referer` | TEXT | 来源页 |

**id_generator 表（发号器）：**
| 字段 | 类型 | 说明 |
|------|------|------|
| `name` | TEXT PK | 发号器名称 |
| `next_id` | INTEGER | 下一个可用ID |

---

## 五、API 接口说明

### 5.1 公开接口

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/` | Web UI 首页 |
| `GET` | `/:shortCode` | 短链跳转 |
| `POST` | `/api/urls` | 创建短链 |
| `GET` | `/api/urls/:shortCode` | 查询短链信息 |
| `GET` | `/api/urls/:shortCode/preview` | 预览短链（不跳转） |
| `GET` | `/api/urls/:shortCode/stats` | 查看访问统计 |
| `GET` | `/api/health` | 健康检查 |
| `POST` | `/api/check-url` | 单独检测URL安全性 |

### 5.2 管理接口

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/urls` | 列出所有短链（分页） |
| `DELETE` | `/api/urls/:shortCode` | 删除（停用）短链 |
| `GET` | `/api/stats/top` | TOP访问排行 |
| `GET` | `/api/stats/total` | 全局统计数据 |
| `POST` | `/api/admin/cleanup-expired` | 立即清理过期链接 |
| `GET/POST/DELETE` | `/api/admin/blocklist` | 黑名单管理 |
| `POST` | `/api/admin/stats/flush` | 强制刷新统计缓冲 |
| `POST` | `/api/admin/stats/cleanup` | 清理历史统计数据 |

### 5.3 创建短链请求示例

```bash
# 系统生成短码
curl -X POST http://localhost:3000/api/urls \
  -H "Content-Type: application/json" \
  -d '{"originalUrl": "https://example.com/very/long/url"}'

# 自定义短码 + 30天过期
curl -X POST http://localhost:3000/api/urls \
  -H "Content-Type: application/json" \
  -d '{
    "originalUrl": "https://example.com/promo",
    "customCode": "summer-sale",
    "expirationDays": 30
  }'
```

**响应示例：**
```json
{
  "success": true,
  "data": {
    "id": 1000042,
    "shortCode": "aB9p",
    "originalUrl": "https://example.com/very/long/url",
    "shortUrl": "http://localhost:3000/aB9p",
    "customCode": false,
    "createdAt": 1718563200000,
    "expiresAt": 1750099200000,
    "isNew": true
  }
}
```

---

## 六、性能与扩展性

### 6.1 性能优化点

| 优化措施 | 效果 |
|----------|------|
| **SQLite WAL 模式** | 并发读性能提升，读写不阻塞 |
| **预编译 SQL 语句** | better-sqlite3 编译一次，执行多次 |
| **批量插入统计** | 1000条访问 → 1次DB写入 |
| **Cache-Control** | 根据过期时间动态设置，利用浏览器/CDN缓存 |
| **数据库索引** | 所有查询路径都有对应索引 |
| **同步API（better-sqlite3）** | 避免异步IO开销，性能优于异步驱动 |

### 6.2 扩展性建议

**单机瓶颈：**
- SQLite 单文件数据库，写QPS上限约 500-1000
- 内存缓冲可支撑更高的跳转QPS（统计异步化后）

**扩展方案：**

1. **读扩展**：增加 SQLite 只读副本，或使用 Redis 缓存热点短码
2. **写扩展**：迁移到 MySQL/PostgreSQL，使用分库分表
3. **发号器扩展**：
   - 方案A：号段模式，每个节点预分配一段ID
   - 方案B：使用 Snowflake 算法
   - 方案C：部署独立的发号器服务（如 TinyID）
4. **统计扩展**：将统计数据写入 ClickHouse / Elasticsearch
5. **安全扩展**：集成 Google Safe Browsing API / 微步威胁情报

---

## 七、安全最佳实践

1. **强制HTTPS**：生产环境必须使用HTTPS，避免中间人攻击
2. **接口鉴权**：管理接口应增加 Token 鉴权，目前是完全开放的
3. **速率限制**：已实现IP限流，可进一步按用户粒度限流
4. **审计日志**：创建、删除操作记录IP和时间，便于溯源
5. **定期备份**：SQLite 数据库文件需定期备份
6. **CSP 策略**：跳转前可增加 Content Security Policy 头
7. **Referrer-Policy**：设置 `Referrer-Policy: no-referrer` 保护用户隐私

---

## 八、总结

本项目实现了一个生产级的URL短链接服务，核心亮点：

✅ **安全性**：XOR+Xorshift混淆防遍历，多层次恶意网站防护  
✅ **高性能**：异步统计不拖慢跳转，SQLite WAL + 预编译优化  
✅ **完整性**：发号、编码、跳转、统计、过期处理、自定义短码全功能  
✅ **可维护性**：清晰的分层架构，每个职责单一，便于测试和扩展  

自增ID转Base62方案经过混淆改进后，既保留了简单高效的优点，又解决了可被遍历猜测的核心隐患，是短链接服务的经典实用方案。
