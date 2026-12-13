import { createRequire } from 'module';
import path from 'path';

// Only the serializable parts of an Emotion cache used by extractCritical.
type Styles = Record<string, string | true>;
interface Cache {
  key: string;
  registered: Styles;
  inserted: Styles;
}

interface CacheManager {
  getCacheList(): Cache[];
  getCache(key: string): Cache | undefined;
  add(cache: Cache): Cache;
}

const scope = globalThis as typeof globalThis & {
  __ANTD_STYLE_CACHE_MANAGER_FOR_SSR__?: CacheManager;
};

// A worker renders multiple routes. Send a rule only when it first appears or
// changes, including rules inserted while the SSR entry was being loaded.
const previous = new WeakMap<Styles, Map<string, string | true>>();

function changes(styles: Styles) {
  let seen = previous.get(styles);
  if (!seen) {
    seen = new Map();
    previous.set(styles, seen);
  }
  const delta: [string, string | true][] = [];
  for (const [id, value] of Object.entries(styles)) {
    if (seen.get(id) !== value) {
      delta.push([id, value]);
      seen.set(id, value);
    }
  }
  return delta;
}

export function capture() {
  return scope.__ANTD_STYLE_CACHE_MANAGER_FOR_SSR__
    ?.getCacheList()
    .map((cache) => ({
      key: cache.key,
      registered: changes(cache.registered),
      inserted: changes(cache.inserted),
    }));
}

// The main thread may not have loaded a page's style provider. Resolve the
// site's own antd-style and its copy of Emotion, including under pnpm.
function getCache(key: string) {
  let manager = scope.__ANTD_STYLE_CACHE_MANAGER_FOR_SSR__;
  const existing = manager?.getCache(key);
  if (existing) return existing;

  const site = createRequire(
    path.resolve(process.env.APP_ROOT || '.', 'package.json'),
  );
  const managerPath = site.resolve('antd-style/lib/core/CacheManager');
  if (!manager) {
    const { CacheManager } = site(managerPath);
    manager = new CacheManager() as CacheManager;
    scope.__ANTD_STYLE_CACHE_MANAGER_FOR_SSR__ = manager;
  }
  const createCache = createRequire(managerPath)('@emotion/cache').default;
  return manager.getCache(key) ?? manager.add(createCache({ key }));
}

// Umi restores results in route order before plugins extract CSS from HTML.
export function restore(state: ReturnType<typeof capture>) {
  for (const item of state ?? []) {
    const cache = getCache(item.key);
    for (const field of ['registered', 'inserted'] as const) {
      for (const [id, value] of item[field]) {
        cache[field][id] = value;
      }
    }
  }
}
