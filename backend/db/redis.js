const Redis = require('ioredis');
const config = require('../config');

class MemoryStore {
  constructor() {
    this.values = new Map();
    this.timers = new Map();
  }

  async get(key) {
    const entry = this.values.get(key);
    if (!entry) return null;
    if (entry.expiresAt && entry.expiresAt <= Date.now()) {
      await this.del(key);
      return null;
    }
    return entry.value;
  }

  async set(key, value, ttlSeconds = null) {
    const expiresAt = ttlSeconds ? Date.now() + ttlSeconds * 1000 : null;
    if (this.timers.has(key)) clearTimeout(this.timers.get(key));
    this.values.set(key, { value: String(value), expiresAt });
    if (expiresAt) {
      const timer = setTimeout(() => this.del(key), Math.max(1, ttlSeconds * 1000));
      if (timer.unref) timer.unref();
      this.timers.set(key, timer);
    }
    return true;
  }

  async del(key) {
    if (this.timers.has(key)) {
      clearTimeout(this.timers.get(key));
      this.timers.delete(key);
    }
    return this.values.delete(key) ? 1 : 0;
  }

  async exists(key) {
    return (await this.get(key)) !== null ? 1 : 0;
  }

  async incr(key, ttlSeconds = null) {
    const current = Number((await this.get(key)) || 0) + 1;
    const remainingTtl = ttlSeconds || null;
    await this.set(key, String(current), remainingTtl);
    return current;
  }

  async keys(pattern = '*') {
    const regex = new RegExp(
      `^${String(pattern)
        .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
        .replace(/\*/g, '.*')}$`
    );
    const out = [];
    for (const key of this.values.keys()) {
      if (regex.test(key) && (await this.get(key)) !== null) out.push(key);
    }
    return out;
  }

  async scanStream({ match = '*' } = {}) {
    const keys = await this.keys(match);
    let emitted = false;
    return {
      async *[Symbol.asyncIterator]() {
        if (!emitted) {
          emitted = true;
          yield keys;
        }
      },
    };
  }
}

class RedisStoreAdapter {
  constructor(client) {
    this.client = client;
    this.prefix = config.env === 'test' ? '' : 'cm:';
  }

  key(key) {
    return `${this.prefix}${key}`;
  }

  async get(key) {
    return this.client.get(this.key(key));
  }

  async set(key, value, ttlSeconds = null) {
    if (ttlSeconds) return this.client.set(this.key(key), String(value), 'EX', ttlSeconds);
    return this.client.set(this.key(key), String(value));
  }

  async del(key) {
    return this.client.del(this.key(key));
  }

  async exists(key) {
    return this.client.exists(this.key(key));
  }

  async incr(key, ttlSeconds = null) {
    const full = this.key(key);
    const value = await this.client.incr(full);
    if (value === 1 && ttlSeconds) await this.client.expire(full, ttlSeconds);
    return value;
  }

  async keys(pattern = '*') {
    const fullPattern = this.key(pattern);
    let cursor = '0';
    const out = [];
    do {
      const [next, batch] = await this.client.scan(cursor, 'MATCH', fullPattern, 'COUNT', 200);
      cursor = next;
      out.push(...batch.map((item) => item.slice(this.prefix.length)));
    } while (cursor !== '0');
    return out;
  }
}

let storeInstance = null;

function getRedisClient() {
  if (!config.redisUrl) return null;
  if (!storeInstance || storeInstance instanceof MemoryStore) {
    const client = new Redis(config.redisUrl, {
      maxRetriesPerRequest: 2,
      enableReadyCheck: true,
      lazyConnect: false,
      retryStrategy(times) {
        return Math.min(times * 100, 2000);
      },
    });
    client.on('error', () => {
      // Never log connection strings/credentials.
    });
    storeInstance = new RedisStoreAdapter(client);
    storeInstance.raw = client;
  }
  return storeInstance;
}

function getStore() {
  if (storeInstance) return storeInstance;
  if (config.redisUrl) return getRedisClient();
  if (config.isProduction) {
    throw new Error('REDIS_URL is required in production');
  }
  storeInstance = new MemoryStore();
  return storeInstance;
}

function setStoreForTests(store) {
  storeInstance = store;
}

async function closeRedis() {
  if (storeInstance && storeInstance.raw) {
    await storeInstance.raw.quit();
  }
  storeInstance = null;
}

module.exports = {
  MemoryStore,
  getStore,
  getRedisClient,
  setStoreForTests,
  closeRedis,
};
