/* ============================================================
 *  新标签页 - 配置区
 * ============================================================ */

const CONFIG_SCHEMA_VERSION = 3;
const LOCAL_VIDEO_SOURCE = 'indexeddb://active-wallpaper';
const _bgCacheAttempted = new Set();

const DEFAULT_CONFIG = {
  schemaVersion: CONFIG_SCHEMA_VERSION,
  backgroundImage: 'pumpkin-8384698_960_720.jpg',
  backgroundMode: 'image',
  backgroundVideo: '',
  videoName: '',
  bgBlur: true,
  bingDaily: false,
  bingImage: '',
  bingDate: '',
  theme: 'auto',
  language: 'auto',
  sectionOrder: [],
  customCSS: '',

  colors: {
    clock: '',
    date: '',
    searchText: '',
    searchBorder: '',
    sectionTitle: '',
    cardTitle: '',
    cardUrl: '',
    accent: '',
  },

  layout: {
    pageTop: '150px',
    clockToDate: '2px',
    dateToSearch: '100px',
    searchToNav: '100px',
    sectionTitleTop: '8px',
    titleToCards: '10px',
    cardGap: '12px',
  },

  cardLayout: {
    width: '180px',
    height: '64px',
  },

  effects: {
    bgFrostOpacity: 0.05,
    bgFrostBlur: '8px',
    searchFrostOpacity: 0.14,
    searchFrostBlur: '8px',
    dropdownOpacity: 0.25,
    cardOpacity: 1,
    cardTextOpacity: 1,
  },

  search: {
    defaultEngineId: 'engine_bing',
    defaultEngine: 'Bing',
    placeholder: '使用{engine}搜索',
  },

  engines: [
    { id: 'engine_bing', name: 'Bing', base: 'https://cn.bing.com/search?q=' },
    { id: 'engine_google', name: 'Google', base: 'https://www.google.com/search?q=' },
  ],

  sections: []
};

let CONFIG = JSON.parse(JSON.stringify(DEFAULT_CONFIG));

/* ============================================================
 *  ConfigStore
 * ============================================================ */

const ConfigStore = {
  STORAGE_KEY: 'lemon_newtab_config',
  BG_STORAGE_KEY: 'lemon_newtab_bg_url', // 仅用于旧版迁移，不再作为第二事实源
  BG_BASE64_KEY: 'lemon_newtab_bg_base64',
  BG_CACHED_URL_KEY: 'lemon_newtab_bg_cached_url',
  _saveTimer: null,

  _hasStorage() {
    return typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;
  },

  _report(actionKey, error) {
    const action = t(actionKey);
    console.error(action + ':', error);
    notify(t('notice.storageRetry', { action }), 'error');
    return false;
  },

  _keys() {
    return [this.STORAGE_KEY, this.BG_STORAGE_KEY, this.BG_BASE64_KEY, this.BG_CACHED_URL_KEY];
  },

  _parseSaved(raw) {
    if (!raw) return null;
    if (typeof raw === 'object') return raw;
    return JSON.parse(raw);
  },

  load() {
    return new Promise((resolve) => {
      if (!this._hasStorage()) {
        let needsSave = false;
        try {
          const raw = localStorage.getItem(this.STORAGE_KEY);
          const parsed = this._parseSaved(raw);
          CONFIG = normalizeConfig(parsed || {}, false);
          needsSave = !!parsed && parsed.schemaVersion !== CONFIG_SCHEMA_VERSION;
          if (!parsed || !parsed.backgroundImage) {
            const legacyUrl = sanitizeImageSource(localStorage.getItem(this.BG_STORAGE_KEY), true);
            if (legacyUrl) {
              CONFIG.backgroundImage = legacyUrl;
              needsSave = true;
            }
          }
          CONFIG._bgBase64 = localStorage.getItem(this.BG_BASE64_KEY) || (parsed && parsed._bgBase64) || '';
          CONFIG._bgCachedUrl = localStorage.getItem(this.BG_CACHED_URL_KEY) || (parsed && parsed._bgCachedUrl) || '';
        } catch (e) {
          console.warn('Config load failed:', e);
          CONFIG = normalizeConfig({}, false);
        }
        resolve(needsSave);
        return;
      }

      chrome.storage.local.get(this._keys(), async (result) => {
        if (chrome.runtime.lastError) {
          this._report('notice.configReadFailed', chrome.runtime.lastError);
          CONFIG = normalizeConfig({}, false);
          resolve(false);
          return;
        }
        try {
          const migrated = await this._migrateLegacyStorage(result);
          const parsed = this._parseSaved(result[this.STORAGE_KEY]);
          CONFIG = normalizeConfig(parsed || {}, false);
          let needsSave = migrated || (!!parsed && parsed.schemaVersion !== CONFIG_SCHEMA_VERSION);

          // 旧版背景镜像只在配置本体缺少背景时参与迁移，避免覆盖用户原图。
          if (!parsed || !parsed.backgroundImage) {
            const legacyUrl = sanitizeImageSource(result[this.BG_STORAGE_KEY], true);
            if (legacyUrl) {
              CONFIG.backgroundImage = legacyUrl;
              needsSave = true;
            }
          }
          CONFIG._bgBase64 = result[this.BG_BASE64_KEY] || (parsed && parsed._bgBase64) || '';
          CONFIG._bgCachedUrl = result[this.BG_CACHED_URL_KEY] || (parsed && parsed._bgCachedUrl) || '';
          resolve(needsSave);
        } catch (e) {
          console.warn('Config parse failed:', e);
          notify(t('notice.configFormat'), 'error');
          CONFIG = normalizeConfig({}, false);
          resolve(false);
        }
      });
    });
  },

  save() {
    const serialized = JSON.stringify(getPublicConfig(CONFIG));
    return new Promise((resolve) => {
      if (!this._hasStorage()) {
        try {
          localStorage.setItem(this.STORAGE_KEY, serialized);
          resolve(true);
        } catch (e) {
          resolve(this._report('notice.configSaveFailed', e));
        }
        return;
      }
      chrome.storage.local.set({ [this.STORAGE_KEY]: serialized }, () => {
        if (chrome.runtime.lastError) {
          resolve(this._report('notice.configSaveFailed', chrome.runtime.lastError));
        } else {
          resolve(true);
        }
      });
    });
  },

  saveDebounced(delay = 300) {
    clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => {
      this._saveTimer = null;
      this.save();
    }, delay);
  },

  flush() {
    if (!this._saveTimer) return Promise.resolve(true);
    clearTimeout(this._saveTimer);
    this._saveTimer = null;
    return this.save();
  },

  saveBgBase64(url, dataUrl) {
    CONFIG._bgBase64 = dataUrl;
    CONFIG._bgCachedUrl = url;
    return new Promise((resolve) => {
      if (!this._hasStorage()) {
        try {
          localStorage.setItem(this.BG_BASE64_KEY, dataUrl);
          localStorage.setItem(this.BG_CACHED_URL_KEY, url);
          resolve(true);
        } catch (e) {
          console.warn('Base64 cache save failed:', e);
          resolve(false);
        }
        return;
      }
      chrome.storage.local.set({
        [this.BG_BASE64_KEY]: dataUrl,
        [this.BG_CACHED_URL_KEY]: url
      }, () => {
        if (chrome.runtime.lastError) {
          console.warn('Base64 cache save failed:', chrome.runtime.lastError);
          resolve(false);
        } else {
          resolve(true);
        }
      });
    });
  },

  clearBgCache() {
    delete CONFIG._bgBase64;
    delete CONFIG._bgCachedUrl;
    _bgCacheAttempted.clear();
    return new Promise((resolve) => {
      if (!this._hasStorage()) {
        try {
          localStorage.removeItem(this.BG_BASE64_KEY);
          localStorage.removeItem(this.BG_CACHED_URL_KEY);
          resolve(true);
        } catch (e) {
          resolve(this._report('notice.imageCacheClearFailed', e));
        }
        return;
      }
      chrome.storage.local.remove([this.BG_BASE64_KEY, this.BG_CACHED_URL_KEY], () => {
        if (chrome.runtime.lastError) {
          resolve(this._report('notice.imageCacheClearFailed', chrome.runtime.lastError));
        } else {
          resolve(true);
        }
      });
    });
  },

  reset() {
    CONFIG = JSON.parse(JSON.stringify(DEFAULT_CONFIG));
    return new Promise((resolve) => {
      const finish = async () => {
        try { await VideoStore.clear(); } catch (e) { console.warn('视频清理失败:', e); }
        resolve(await this.save());
      };
      if (!this._hasStorage()) {
        try {
          localStorage.removeItem(this.BG_STORAGE_KEY);
          localStorage.removeItem(this.BG_BASE64_KEY);
          localStorage.removeItem(this.BG_CACHED_URL_KEY);
        } catch (e) {}
        finish();
        return;
      }
      chrome.storage.local.remove([this.BG_STORAGE_KEY, this.BG_BASE64_KEY, this.BG_CACHED_URL_KEY], () => {
        if (chrome.runtime.lastError) {
          resolve(this._report('notice.resetFailed', chrome.runtime.lastError));
          return;
        }
        finish();
      });
    });
  },

  _migrateLegacyStorage(result) {
    const toMigrate = {};
    this._keys().forEach((key) => {
      if (result[key] !== undefined && result[key] !== null) return;
      try {
        const value = localStorage.getItem(key);
        if (value !== null) {
          toMigrate[key] = value;
          result[key] = value;
        }
      } catch (e) {}
    });
    const keys = Object.keys(toMigrate);
    if (!keys.length) return Promise.resolve(false);

    return new Promise((resolve) => {
      chrome.storage.local.set(toMigrate, () => {
        if (chrome.runtime.lastError) {
          this._report('notice.legacyMigrationFailed', chrome.runtime.lastError);
          resolve(false);
          return;
        }
        // 只有确认写入成功后，才删除旧 localStorage 数据。
        keys.forEach((key) => { try { localStorage.removeItem(key); } catch (e) {} });
        resolve(true);
      });
    });
  }
};

/* ============================================================
 *  Utils & Config Schema
 * ============================================================ */

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function createId(prefix) {
  let id = '';
  try {
    if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
      id = globalThis.crypto.randomUUID();
    }
  } catch (e) {}
  if (!id) id = Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
  return prefix + '_' + id;
}

function t(key, params) {
  return I18n.t(key, params);
}

/** Translate fixed tokens in trusted UI templates; dynamic user data is escaped separately. */
function i18nHtml(html) {
  return String(html).replace(/\{\{([A-Za-z0-9_.-]+)\}\}/g, (match, key) => escapeHtml(t(key)));
}

function localizedError(key, params) {
  const error = new Error(t(key, params));
  error.i18nKey = key;
  error.i18nParams = params;
  return error;
}

/** Only errors created by this extension are shown; raw browser/runtime details stay in logs. */
function errorMessage(error) {
  return error && error.i18nKey ? t(error.i18nKey, error.i18nParams) : t('errors.unknown');
}

/** HTML 转义：拼接 innerHTML 时防注入。 */
function escapeHtml(str) {
  return String(str).replace(/[&<>"'{}]/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '{': '&#123;', '}': '&#125;' }[c];
  });
}

/** 链接白名单：仅允许有效的 http/https 地址。 */
function sanitizeUrl(url) {
  if (typeof url !== 'string' || !url.trim()) return '';
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.href : '';
  } catch (e) {
    return '';
  }
}

function normalizeUserUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return '';
  const raw = value.trim();
  return sanitizeUrl(/^https?:\/\//i.test(raw) ? raw : 'https://' + raw);
}

function sanitizeImageSource(value, allowLocal = false) {
  if (typeof value !== 'string' || !value.trim()) return '';
  const url = value.trim();
  if (/^data:image\//i.test(url)) return url;
  if (allowLocal && url === 'pumpkin-8384698_960_720.jpg') return url;
  return sanitizeUrl(url);
}

function sanitizeVideoSource(value) {
  if (typeof value !== 'string' || !value.trim()) return '';
  const url = value.trim();
  return url === LOCAL_VIDEO_SOURCE ? url : sanitizeUrl(url);
}

function getPublicConfig(config) {
  return JSON.parse(JSON.stringify(config, (key, value) => key.startsWith('_') ? undefined : value));
}

function makeFallbackIcon(title) {
  const text = String(title || '?').trim();
  const char = Array.from(text)[0] || '?';
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48">' +
    '<rect width="48" height="48" rx="10" fill="#e5e7eb"/>' +
    '<text x="50%" y="50%" dominant-baseline="middle" text-anchor="middle" fill="#6b7280" font-size="20">' + char + '</text></svg>';
  return 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(svg);
}

function notify(message, type = 'info') {
  if (!document.body) return;
  let el = document.getElementById('app-notice');
  if (!el) {
    el = document.createElement('div');
    el.id = 'app-notice';
    el.className = 'app-notice';
    el.setAttribute('aria-live', 'polite');
    document.body.appendChild(el);
  }
  clearTimeout(el._hideTimer);
  el.textContent = message;
  el.setAttribute('role', type === 'error' ? 'alert' : 'status');
  el.className = 'app-notice show' + (type === 'error' ? ' error' : '');
  el._hideTimer = setTimeout(() => { el.classList.remove('show'); }, type === 'error' ? 5000 : 2600);
}

function normalizeConfig(input, strict = false) {
  const fail = (key, params) => { if (strict) throw localizedError(key, params); };
  if (!isPlainObject(input)) {
    fail('errors.rootObject');
    input = {};
  }
  const cfg = JSON.parse(JSON.stringify(DEFAULT_CONFIG));
  cfg.schemaVersion = CONFIG_SCHEMA_VERSION;

  if (input.backgroundImage !== undefined) {
    const value = sanitizeImageSource(input.backgroundImage, true);
    if (!value) fail('errors.backgroundImage');
    else cfg.backgroundImage = value;
  }
  if (input.backgroundMode !== undefined) {
    if (!['image', 'video'].includes(input.backgroundMode)) fail('errors.backgroundMode');
    else cfg.backgroundMode = input.backgroundMode;
  }
  if (input.backgroundVideo !== undefined) {
    if (input.backgroundVideo === '') cfg.backgroundVideo = '';
    else {
      const value = sanitizeVideoSource(input.backgroundVideo);
      if (!value) fail('errors.videoUrl');
      else cfg.backgroundVideo = value;
    }
  }
  if (input.videoName !== undefined) {
    if (typeof input.videoName !== 'string') fail('errors.videoName');
    else cfg.videoName = input.videoName.trim().slice(0, 200);
  }
  if (input.bingImage !== undefined) {
    if (input.bingImage === '') cfg.bingImage = '';
    else {
      const value = sanitizeImageSource(input.bingImage, true);
      if (!value) fail('errors.bingImage');
      else cfg.bingImage = value;
    }
  }
  ['bgBlur', 'bingDaily'].forEach((key) => {
    if (input[key] !== undefined) {
      if (typeof input[key] !== 'boolean') fail('errors.boolean', { key });
      else cfg[key] = input[key];
    }
  });
  if (input.theme !== undefined) {
    if (!['light', 'dark', 'auto'].includes(input.theme)) fail('errors.theme');
    else cfg.theme = input.theme;
  }
  if (input.language !== undefined) {
    if (input.language !== 'auto' && (typeof input.language !== 'string' || !I18n.hasLocale(input.language))) fail('errors.language');
    else cfg.language = input.language;
  }
  if (input.customCSS !== undefined) {
    if (typeof input.customCSS !== 'string') fail('errors.customCSS');
    else cfg.customCSS = input.customCSS;
  }
  cfg.bingDate = typeof input.bingDate === 'string' ? input.bingDate :
    (typeof input._bingDate === 'string' ? input._bingDate : '');
  cfg.sectionOrder = Array.isArray(input.sectionOrder) ? input.sectionOrder.filter(k => typeof k === 'string') : [];

  if (input.colors !== undefined) {
    if (!isPlainObject(input.colors)) fail('errors.colors');
    else {
      Object.keys(cfg.colors).forEach((key) => {
        const value = input.colors[key];
        if (value === undefined || value === '') return;
        if (typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)) cfg.colors[key] = value;
        else fail('errors.colorValue', { key });
      });
    }
  }

  const readPx = (value, fallback, label, min, max) => {
    if (value === undefined) return fallback;
    const raw = typeof value === 'string' ? value.trim().replace(/px$/i, '') : value;
    const number = typeof raw === 'number' ? raw : (raw === '' ? NaN : Number(raw));
    if (!Number.isFinite(number)) {
      fail('errors.pixel', { label });
      return fallback;
    }
    return Math.min(max, Math.max(min, number)) + 'px';
  };
  if (input.layout !== undefined && !isPlainObject(input.layout)) fail('errors.layout');
  Object.keys(cfg.layout).forEach((key) => {
    const source = isPlainObject(input.layout) ? input.layout[key] : undefined;
    cfg.layout[key] = readPx(source, cfg.layout[key], t('errors.layoutItem', { key }), 0, 1000);
  });

  if (input.cardLayout !== undefined && !isPlainObject(input.cardLayout)) fail('errors.cardLayout');
  const cardLayoutInput = isPlainObject(input.cardLayout) ? input.cardLayout : {};
  cfg.cardLayout.width = readPx(cardLayoutInput.width, cfg.cardLayout.width, t('layout.cardWidth'), 120, 420);
  cfg.cardLayout.height = readPx(cardLayoutInput.height, cfg.cardLayout.height, t('layout.cardHeight'), 48, 240);

  const readCardOverride = (value, label, min, max) => {
    if (value === undefined || value === null || value === '') return '';
    const raw = typeof value === 'string' ? value.trim().replace(/px$/i, '') : value;
    const number = typeof raw === 'number' ? raw : Number(raw);
    if (!Number.isFinite(number)) {
      fail('errors.pixel', { label });
      return '';
    }
    return Math.min(max, Math.max(min, number)) + 'px';
  };

  if (input.effects !== undefined && !isPlainObject(input.effects)) fail('errors.effects');
  ['bgFrostOpacity', 'searchFrostOpacity', 'dropdownOpacity', 'cardOpacity', 'cardTextOpacity'].forEach((key) => {
    const value = isPlainObject(input.effects) ? input.effects[key] : undefined;
    if (value === undefined) return;
    const number = value === '' ? NaN : Number(value);
    if (!Number.isFinite(number)) fail('errors.opacity', { key });
    else cfg.effects[key] = Math.min(1, Math.max(0, number));
  });
  ['bgFrostBlur', 'searchFrostBlur'].forEach((key) => {
    const source = isPlainObject(input.effects) ? input.effects[key] : undefined;
    cfg.effects[key] = readPx(source, cfg.effects[key], t('errors.blurRadius', { key }), 0, 60);
  });

  if (input.search !== undefined && !isPlainObject(input.search)) fail('errors.search');
  if (isPlainObject(input.search) && input.search.placeholder !== undefined) {
    if (typeof input.search.placeholder !== 'string') fail('errors.searchPlaceholder');
    else cfg.search.placeholder = input.search.placeholder;
  }

  const engineIds = new Set();
  if (input.engines !== undefined) {
    if (!Array.isArray(input.engines)) fail('errors.engineList');
    else {
      const engines = [];
      input.engines.forEach((engine) => {
        if (!isPlainObject(engine)) { fail('errors.engineEntry'); return; }
        const name = typeof engine.name === 'string' ? engine.name.trim() : '';
        const base = sanitizeUrl(engine.base);
        if (!name || !base) { fail('errors.engineNameOrUrl', { name: name || t('errors.unnamed') }); return; }
        let id = typeof engine.id === 'string' && engine.id.trim() ? engine.id.trim() : createId('engine');
        while (engineIds.has(id)) id = createId('engine');
        engineIds.add(id);
        engines.push({ id, name, base });
      });
      if (engines.length) cfg.engines = engines;
      else fail('errors.engineRequired');
    }
  }

  const requestedEngineId = isPlainObject(input.search) ? input.search.defaultEngineId : undefined;
  const requestedEngineName = isPlainObject(input.search) ? input.search.defaultEngine : undefined;
  const selectedEngine = cfg.engines.find(e => e.id === requestedEngineId) ||
    cfg.engines.find(e => e.name === requestedEngineName) || cfg.engines[0];
  cfg.search.defaultEngineId = selectedEngine.id;
  cfg.search.defaultEngine = selectedEngine.name;

  const sectionIds = new Set();
  const cardIds = new Set();
  if (input.sections !== undefined) {
    if (!Array.isArray(input.sections)) fail('errors.sectionList');
    else {
      const sections = [];
      input.sections.forEach((section) => {
        if (!isPlainObject(section)) { fail('errors.sectionEntry'); return; }
        const title = typeof section.title === 'string' ? section.title.trim() : '';
        if (!title) { fail('errors.sectionNameRequired'); return; }
        let id = typeof section.id === 'string' && section.id.trim() ? section.id.trim() : createId('section');
        while (sectionIds.has(id)) id = createId('section');
        sectionIds.add(id);
        const items = [];
        if (section.items !== undefined && !Array.isArray(section.items)) fail('errors.sectionCards', { title });
        (Array.isArray(section.items) ? section.items : []).forEach((item) => {
          if (!isPlainObject(item)) { fail('errors.invalidCard', { title }); return; }
          const cardTitle = typeof item.title === 'string' ? item.title.trim() : '';
          const url = sanitizeUrl(item.url);
          if (!cardTitle || !url) { fail('errors.invalidCardTitleOrUrl', { title }); return; }
          let cardId = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : createId('card');
          while (cardIds.has(cardId)) cardId = createId('card');
          cardIds.add(cardId);
          let domain = typeof item.domain === 'string' ? item.domain.trim() : '';
          if (!domain) {
            try { domain = new URL(url).hostname; } catch (e) {}
          }
          const logo = sanitizeImageSource(item.logo || '', false);
          const rawScale = Number(item.scale);
          items.push({
            id: cardId,
            title: cardTitle,
            url,
            domain,
            logo,
            scale: Number.isFinite(rawScale) ? Math.min(4, Math.max(0.25, rawScale)) : 1,
            style: item.style === 'text' ? 'text' : 'image',
            width: readCardOverride(item.width, t('layout.cardWidth'), 120, 420),
            height: readCardOverride(item.height, t('layout.cardHeight'), 48, 240)
          });
        });
        sections.push({ id, title, items });
      });
      cfg.sections = sections;
    }
  }

  return cfg;
}

/* ============================================================
 *  Theme
 * ============================================================ */

const Theme = {
  _mq: null,

  init() {
    this.apply(CONFIG.theme);
    if (this._mq) {
      if (this._mq.addEventListener) {
        this._mq.addEventListener('change', () => { if (CONFIG.theme === 'auto') this.apply('auto'); });
      } else if (this._mq.addListener) {
        this._mq.addListener(() => { if (CONFIG.theme === 'auto') this.apply('auto'); });
      }
    }
  },

  apply(theme) {
    if (!['light', 'dark', 'auto'].includes(theme)) theme = 'auto';
    if (!this._mq && window.matchMedia) this._mq = window.matchMedia('(prefers-color-scheme: dark)');
    const isDark = theme === 'dark' || (theme === 'auto' && this._mq && this._mq.matches);
    document.documentElement.dataset.theme = isDark ? 'dark' : 'light';
    try { localStorage.setItem('lemon_newtab_theme', theme); } catch (e) {}
  },

  async set(theme) {
    CONFIG.theme = ['light', 'dark', 'auto'].includes(theme) ? theme : 'auto';
    this.apply(CONFIG.theme);
    return ConfigStore.save();
  }
};

/* ============================================================
 *  Clock
 * ============================================================ */

const Clock = {
  timerId: null,
  currentDateKey: '',

  formatTime(date) {
    const h = String(date.getHours()).padStart(2, '0');
    const m = String(date.getMinutes()).padStart(2, '0');
    return h + ':' + m;
  },

  formatDate(date) {
    return I18n.formatDate(date);
  },

  update() {
    const now = new Date();
    document.getElementById('clock').textContent = this.formatTime(now);
    const key = now.getFullYear() + '-' + (now.getMonth() + 1) + '-' + now.getDate();
    if (key !== this.currentDateKey) {
      document.getElementById('date-label').textContent = this.formatDate(now);
      this.currentDateKey = key;
    }
  },

  schedule() {
    const now = new Date();
    // 页面只显示到分钟，对齐到下一分钟更新，避免持续 requestAnimationFrame。
    const delay = Math.max(250, (60 - now.getSeconds()) * 1000 - now.getMilliseconds() + 30);
    this.timerId = setTimeout(() => {
      this.update();
      this.schedule();
    }, delay);
  },

  start() {
    this.stop();
    this.update();
    this.schedule();
  },

  stop() {
    if (this.timerId) {
      clearTimeout(this.timerId);
      this.timerId = null;
    }
  },

  init() {
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.stop();
      else this.start();
    });
    this.start();
  }
};

/* ============================================================
 *  Search
 * ============================================================ */

const Search = {
  currentEngine: null,

  init() {
    this.refresh();
    this.bindEvents();
  },

  findCurrentEngine() {
    return CONFIG.engines.find(e => e.id === CONFIG.search.defaultEngineId) ||
      CONFIG.engines.find(e => e.name === CONFIG.search.defaultEngine) || CONFIG.engines[0];
  },

  refresh() {
    this.currentEngine = this.findCurrentEngine();
    this.renderDropdown();
    this.updatePlaceholder();
  },

  renderDropdown() {
    const dropdown = document.getElementById('search-dropdown');
    if (!dropdown) return;
    dropdown.innerHTML = CONFIG.engines.map(engine =>
      '<button type="button" class="search-option" role="menuitemradio" aria-checked="' +
      (this.currentEngine && engine.id === this.currentEngine.id ? 'true' : 'false') +
      '" data-id="' + escapeHtml(engine.id) + '">' + escapeHtml(engine.name) + '</button>'
    ).join('');

    dropdown.querySelectorAll('.search-option').forEach(btn => {
      btn.addEventListener('click', async () => {
        const selected = CONFIG.engines.find(e => e.id === btn.dataset.id);
        if (!selected) return;
        this.currentEngine = selected;
        CONFIG.search.defaultEngineId = selected.id;
        CONFIG.search.defaultEngine = selected.name;
        this.updatePlaceholder();
        this.closeDropdown();
        await ConfigStore.save();
      });
    });
  },

  updatePlaceholder() {
    const input = document.getElementById('search-input');
    if (input && this.currentEngine) {
      const template = CONFIG.search.placeholder === DEFAULT_CONFIG.search.placeholder ? t('search.placeholder') : CONFIG.search.placeholder;
      input.placeholder = template.replace('{engine}', this.currentEngine.name);
    }
    document.querySelectorAll('.search-option').forEach(btn => {
      btn.setAttribute('aria-checked', this.currentEngine && btn.dataset.id === this.currentEngine.id ? 'true' : 'false');
    });
  },

  openDropdown(focusCurrent = false) {
    const dropdown = document.getElementById('search-dropdown');
    const icon = document.getElementById('search-icon-btn');
    if (!dropdown) return;
    dropdown.classList.add('open');
    if (icon) icon.setAttribute('aria-expanded', 'true');
    if (focusCurrent) {
      const options = Array.from(dropdown.querySelectorAll('.search-option'));
      const current = options.find(btn => this.currentEngine && btn.dataset.id === this.currentEngine.id) || options[0];
      if (current) current.focus();
    }
  },

  toggleDropdown() {
    const dropdown = document.getElementById('search-dropdown');
    if (dropdown && dropdown.classList.contains('open')) this.closeDropdown();
    else this.openDropdown();
  },

  closeDropdown() {
    const dropdown = document.getElementById('search-dropdown');
    const icon = document.getElementById('search-icon-btn');
    if (dropdown) dropdown.classList.remove('open');
    if (icon) icon.setAttribute('aria-expanded', 'false');
  },

  bindEvents() {
    const icon = document.getElementById('search-icon-btn');
    const input = document.getElementById('search-input');
    const dropdown = document.getElementById('search-dropdown');

    if (icon) icon.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleDropdown();
    });
    if (icon) icon.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        this.openDropdown(true);
      }
    });

    if (input) {
      input.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          this.openDropdown(true);
          return;
        }
        if (e.key !== 'Enter') return;
        const query = input.value.trim();
        if (!query) return;
        this.currentEngine = this.findCurrentEngine();
        if (!this.currentEngine) {
          notify(t('search.configureFirst'), 'error');
          return;
        }
        window.open(this.currentEngine.base + encodeURIComponent(query), '_self');
      });
      input.addEventListener('focus', () => {
        if (CONFIG.engines.length > 1) this.openDropdown();
      });
    }

    if (dropdown) dropdown.addEventListener('keydown', (e) => {
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
      e.preventDefault();
      const options = Array.from(dropdown.querySelectorAll('.search-option'));
      if (!options.length) return;
      const current = options.indexOf(document.activeElement);
      let next = current;
      if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = options.length - 1;
      else if (e.key === 'ArrowDown') next = (current + 1 + options.length) % options.length;
      else next = (current - 1 + options.length) % options.length;
      options[next].focus();
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && dropdown && dropdown.classList.contains('open')) {
        e.preventDefault();
        e.stopImmediatePropagation();
        this.closeDropdown();
        if (input) input.focus();
      }
    });

    document.addEventListener('click', (e) => {
      if (dropdown && icon && !icon.contains(e.target) && !dropdown.contains(e.target)) this.closeDropdown();
    });
  }
};

/* ============================================================
 *  Renderer
 * ============================================================ */

const Renderer = {
  init() {
    this.renderSections();
  },

  renderSections() {
    const page = document.querySelector('.page');
    if (!page) return;
    page.querySelectorAll('.section-block, .nav-list').forEach(el => el.remove());
    const frag = document.createDocumentFragment();

    CONFIG.sections.forEach(section => {
      const sectionEl = document.createElement('div');
      sectionEl.className = 'section-block';
      sectionEl.innerHTML = '<h2>' + escapeHtml(section.title) + '</h2>';
      frag.appendChild(sectionEl);

      const listEl = document.createElement('div');
      listEl.className = 'nav-list';

      section.items.forEach(item => {
        const card = document.createElement('a');
        const isText = item.style === 'text';
        const safeUrl = sanitizeUrl(item.url);
        card.className = 'nav-card' + (isText ? ' nav-card-text' : '');
        card.dataset.cardId = item.id;
        if (item.width) card.style.width = item.width;
        if (item.height) card.style.minHeight = item.height;
        if (item.width || item.height) card.classList.add('nav-card-custom-size');
        if (safeUrl) {
          card.href = safeUrl;
          card.target = '_self';
          card.rel = 'noopener noreferrer';
        } else {
          card.classList.add('nav-card-disabled');
          card.setAttribute('aria-disabled', 'true');
          card.title = t('nav.invalidLink');
        }

        if (isText) {
          card.innerHTML = '<div class="text-wrap text-only"><span class="title">' + escapeHtml(item.title) + '</span><span class="url">' + escapeHtml(item.domain) + '</span></div>';
        } else {
          card.innerHTML = '<div class="logo-wrap"><img alt="" loading="lazy"></div><div class="text-wrap"><span class="title">' + escapeHtml(item.title) + '</span><span class="url">' + escapeHtml(item.domain) + '</span></div>';
          const img = card.querySelector('img');
          const scale = Math.min(4, Math.max(0.25, Number(item.scale) || 1));
          const fallback = makeFallbackIcon(item.title);
          img.style.transform = 'scale(' + scale + ')';
          img.referrerPolicy = 'no-referrer';
          img.addEventListener('error', () => {
            if (img.src !== fallback) img.src = fallback;
          }, { once: true });
          img.src = sanitizeImageSource(item.logo || '', false) || fallback;
        }
        listEl.appendChild(card);
      });

      frag.appendChild(listEl);
    });
    page.appendChild(frag);
  }
};

/* ============================================================
 *  Settings
 * ============================================================ */

const Settings = {
  isOpen: false,
  initialized: false,

  init() {
    this.bindEvents();
    this.createOverlay();
    this.initialized = true;
    this.buildPanel();
  },

  createOverlay() {
    const overlay = document.createElement('div');
    overlay.className = 'settings-overlay';
    overlay.id = 'settings-overlay';
    document.body.appendChild(overlay);
    overlay.addEventListener('click', () => this.close());
  },

  // 主面板板块定义（「关于」不在其中，永远垫底）
  SECTION_DEFS: [
    { key: 'appearance', labelKey: 'settings.appearance', build: 'createSectionAppearance' },
    { key: 'layout',     labelKey: 'settings.layout',     build: 'createSectionLayout' },
    { key: 'effects',    labelKey: 'settings.effects',    build: 'createSectionEffects' },
    { key: 'engines',    labelKey: 'settings.engines',    build: 'createSectionEngines' },
    { key: 'nav',        labelKey: 'settings.nav',        build: 'createSectionNavManager' },
    { key: 'data',       labelKey: 'settings.data',       build: 'createSectionData' },
    { key: 'colors',     labelKey: 'settings.colors',     build: 'createSectionColors' },
    { key: 'advanced',   labelKey: 'settings.advanced',   build: 'createSectionAdvanced' },
  ],

  // 当前生效的板块顺序：优先用户自定义，未涵盖的板块按默认顺序补齐
  currentSectionOrder() {
    const known = this.SECTION_DEFS.map(d => d.key);
    const order = (Array.isArray(CONFIG.sectionOrder) ? CONFIG.sectionOrder : []).filter(k => known.indexOf(k) !== -1);
    known.forEach(k => { if (order.indexOf(k) === -1) order.push(k); });
    return order;
  },

  buildPanel() {
    const panelInner = document.getElementById('settings-panel-inner');
    if (!panelInner) return;
    panelInner.innerHTML = '';
    this.currentSectionOrder().forEach(k => {
      const def = this.SECTION_DEFS.find(d => d.key === k);
      this[def.build](panelInner);
    });
    // 关于永远垫底
    this.createSectionAbout(panelInner);
  },

  createSectionColors(container) {
    const section = document.createElement('div');
    section.className = 'settings-section';
    let html = i18nHtml('<div class="settings-section-title"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2s5 5.58 5 10a5 5 0 01-10 0c0-4.42 5-10 5-10z"/><path d="M7.5 15.5C4.5 14 3 11.5 3 9c2.5 0 4.5 1 6 2.5M16.5 15.5c3-1.5 4.5-4 4.5-6.5-2.5 0-4.5 1-6 2.5"/></svg>{{settings.colors}}</div>');
    Colors.ITEMS.forEach(item => {
      const cur = (CONFIG.colors && CONFIG.colors[item.key]) || '';
      const custom = cur ? ' is-custom' : '';
      html += '<div class="settings-color-row">' +
        '<span class="settings-color-label">' + t(item.labelKey) + '</span>' +
        '<input type="color" class="settings-color-input" id="color-input-' + item.key + '" value="' + (cur || item.fallback) + '">' +
        '<button type="button" class="settings-color-reset' + custom + '" data-key="' + item.key + '" title="{{common.reset}}">&#8634;</button>' +
        '</div>';
    });
    html += i18nHtml('<button type="button" class="settings-btn settings-btn-full settings-btn-secondary" id="colors-reset-all" style="margin-top:8px;">{{common.resetAll}}</button>');
    section.innerHTML = i18nHtml(html);
    container.appendChild(section);

    Colors.ITEMS.forEach(item => {
      const input = document.getElementById('color-input-' + item.key);
      const resetBtn = section.querySelector('.settings-color-reset[data-key="' + item.key + '"]');
      input.addEventListener('input', () => {
        resetBtn.classList.add('is-custom');
        Colors.set(item.key, input.value, true);
      });
      input.addEventListener('change', () => ConfigStore.flush());
      resetBtn.addEventListener('click', async () => {
        input.value = item.fallback;
        resetBtn.classList.remove('is-custom');
        await Colors.set(item.key, '');
      });
    });
    document.getElementById('colors-reset-all').addEventListener('click', async () => {
      await Colors.resetAll();
      Settings.buildPanel();
    });
  },

  createSectionAdvanced(container) {
    const section = document.createElement('div');
    section.className = 'settings-section';
    section.innerHTML = i18nHtml('<div class="settings-section-title"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M16 18l6-6-6-6M8 6l-6 6 6 6"/></svg>{{settings.advanced}}</div>' +
      '<button type="button" class="settings-advanced-entry" id="advanced-css-entry">' +
      '<span>{{settings.advancedSettings}}</span>' +
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 18l6-6-6-6"/></svg>' +
      '</button>');
    container.appendChild(section);
    document.getElementById('advanced-css-entry').addEventListener('click', () => Advanced.open());
  },

  createSectionAppearance(container) {
    const section = document.createElement('div');
    section.className = 'settings-section';
    const backgroundValue = CONFIG.backgroundImage.startsWith('data:') ? '' : CONFIG.backgroundImage;
    const videoValue = CONFIG.backgroundVideo === LOCAL_VIDEO_SOURCE ? '' : CONFIG.backgroundVideo;
    section.innerHTML = i18nHtml('<div class="settings-section-title"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3v1m0 16v1m9-9h-1M4 12H3m15.364 6.364l-.707-.707M6.343 6.343l-.707-.707m12.728 0l-.707.707M6.343 17.657l-.707.707M16 12a4 4 0 11-8 0 4 4 0 018 0z"/></svg>{{settings.appearance}}</div>' +
      '<label class="settings-label">{{appearance.backgroundType}}</label>' +
      '<div class="settings-radio-group settings-background-mode" id="background-mode-group">' +
      '<label class="settings-radio"><input type="radio" name="background-mode" value="image"' + (CONFIG.backgroundMode === 'image' ? ' checked' : '') + '><span>{{appearance.staticImage}}</span></label>' +
      '<label class="settings-radio"><input type="radio" name="background-mode" value="video"' + (CONFIG.backgroundMode === 'video' ? ' checked' : '') + '><span>{{appearance.mp4Motion}}</span></label>' +
      '</div>' +
      '<div id="image-bg-controls" class="settings-background-controls">' +
      '<label class="settings-label" for="bg-url-input">{{appearance.backgroundImage}}</label>' +
      '<div class="settings-input-wrap"><input type="text" class="settings-input" id="bg-url-input" placeholder="{{appearance.imageUrlPlaceholder}}" value="' + escapeHtml(backgroundValue) + '"><button type="button" class="settings-btn" id="bg-apply-btn">{{common.apply}}</button></div>' +
      '<div class="settings-file-wrap"><input type="file" id="bg-file-input" accept="image/*" style="display:none;"><button type="button" class="settings-btn settings-btn-full" id="bg-upload-btn"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M17 8l-5-5-5 5M12 3V15"/></svg>{{appearance.uploadImage}}</button></div>' +
      '</div>' +
      '<div id="video-bg-controls" class="settings-background-controls">' +
      '<label class="settings-label" for="bg-video-url-input">{{appearance.mp4Url}}</label>' +
      '<div class="settings-input-wrap"><input type="url" class="settings-input" id="bg-video-url-input" placeholder="https://example.com/wallpaper.mp4" value="' + escapeHtml(videoValue) + '"><button type="button" class="settings-btn" id="bg-video-apply-btn">{{common.apply}}</button></div>' +
      '<div class="settings-file-wrap"><input type="file" id="bg-video-file-input" accept=".mp4,video/mp4" style="display:none;"><button type="button" class="settings-btn settings-btn-full" id="bg-video-upload-btn"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M17 8l-5-5-5 5M12 3V15"/></svg>{{appearance.uploadMp4}}</button></div>' +
      '<p class="settings-media-status" id="video-bg-status"></p>' +
      '<p class="settings-subpanel-hint">{{appearance.videoHint}}</p>' +
      '</div>' +
      '<div class="settings-toggle-wrap" id="bg-blur-control"><span class="settings-toggle-label">{{appearance.bgBlur}}</span><label class="settings-toggle"><input type="checkbox" id="bg-blur-toggle" aria-label="{{appearance.bgBlur}}"' + (CONFIG.bgBlur ? ' checked' : '') + '><span class="settings-toggle-slider"></span></label></div>' +
      '<div class="settings-toggle-wrap" id="bing-daily-control"><span class="settings-toggle-label">{{appearance.bingDaily}}</span><label class="settings-toggle"><input type="checkbox" id="bing-daily-toggle" aria-label="{{appearance.bingDaily}}"' + (CONFIG.bingDaily ? ' checked' : '') + '><span class="settings-toggle-slider"></span></label></div>' +
      '<label class="settings-label" style="margin-top:12px;">{{appearance.theme}}</label>' +
      '<div class="settings-radio-group" id="theme-group">' +
      '<label class="settings-radio"><input type="radio" name="theme" value="light"' + (CONFIG.theme === 'light' ? ' checked' : '') + '><span>{{appearance.light}}</span></label>' +
      '<label class="settings-radio"><input type="radio" name="theme" value="dark"' + (CONFIG.theme === 'dark' ? ' checked' : '') + '><span>{{appearance.dark}}</span></label>' +
      '<label class="settings-radio"><input type="radio" name="theme" value="auto"' + (CONFIG.theme === 'auto' ? ' checked' : '') + '><span>{{appearance.system}}</span></label>' +
      '</div>');
    container.appendChild(section);

    const imageControls = document.getElementById('image-bg-controls');
    const videoControls = document.getElementById('video-bg-controls');
    const videoStatus = document.getElementById('video-bg-status');
    const syncModeControls = () => {
      const isVideo = CONFIG.backgroundMode === 'video';
      const isVideoActive = isVideo && !CONFIG.bingDaily;
      imageControls.style.display = isVideo ? 'none' : 'flex';
      videoControls.style.display = isVideo ? 'flex' : 'none';
      document.getElementById('bg-blur-control').style.display = isVideoActive ? 'none' : 'flex';
      document.getElementById('bing-daily-control').style.display = isVideoActive ? 'none' : 'flex';
      section.querySelectorAll('input[name="background-mode"]').forEach(radio => { radio.checked = radio.value === CONFIG.backgroundMode; });
      if (!CONFIG.backgroundVideo) videoStatus.textContent = t('appearance.noVideo');
      else if (CONFIG.backgroundVideo === LOCAL_VIDEO_SOURCE) videoStatus.textContent = t('appearance.localVideoSaved', { name: CONFIG.videoName ? ': ' + CONFIG.videoName : '' });
      else videoStatus.textContent = t('appearance.remoteVideo');
    };
    syncModeControls();

    section.querySelectorAll('input[name="background-mode"]').forEach(radio => {
      radio.addEventListener('change', async (e) => {
        const mode = e.target.value;
        const previous = CONFIG.backgroundMode;
        if (mode === previous) return;
        CONFIG.backgroundMode = mode;
        syncModeControls();
        try {
          if (mode === 'video' && CONFIG.backgroundVideo && !CONFIG.bingDaily) {
            await Background.showVideo(CONFIG.backgroundVideo);
          } else {
            await Background.applyActive();
          }
          const ok = await ConfigStore.save();
          if (!ok) throw localizedError('notice.backgroundSaveFailed');
          notify(t(CONFIG.bingDaily ? 'notice.savedBingActive' : (mode === 'video' && !CONFIG.backgroundVideo ? 'notice.chooseVideo' : 'notice.backgroundSwitched')));
        } catch (err) {
          CONFIG.backgroundMode = previous;
          syncModeControls();
          await Background.applyActive();
          notify(t('notice.switchFailed', { error: errorMessage(err) }), 'error');
        }
      });
    });

    const bgInput = document.getElementById('bg-url-input');
    const applyBtn = document.getElementById('bg-apply-btn');
    const applyBgUrl = async () => {
      const raw = bgInput.value.trim() || DEFAULT_CONFIG.backgroundImage;
      let url = raw;
      if (raw !== DEFAULT_CONFIG.backgroundImage && !/^data:image\//i.test(raw)) url = normalizeUserUrl(raw);
      if (!sanitizeImageSource(url, true)) {
        notify(t('notice.invalidImageUrl'), 'error');
        return;
      }
      applyBtn.disabled = true;
      applyBtn.textContent = t('common.loading');
      try {
        await loadImage(url);
        const ok = await Background.setUserImage(url);
        if (ok) {
          bgInput.value = url.startsWith('data:') ? '' : url;
          syncModeControls();
          notify(t(CONFIG.bingDaily ? 'notice.backgroundSavedBing' : 'notice.backgroundUpdated'));
        }
      } catch (e) {
        notify(t('notice.backgroundApplyFailed', { error: errorMessage(e) }), 'error');
      } finally {
        applyBtn.disabled = false;
        applyBtn.textContent = t('common.apply');
      }
    };
    applyBtn.addEventListener('click', applyBgUrl);
    bgInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') applyBgUrl(); });

    const fileInput = document.getElementById('bg-file-input');
    const uploadBtn = document.getElementById('bg-upload-btn');
    uploadBtn.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      if (!file.type.startsWith('image/')) {
        notify(t('notice.chooseImage'), 'error');
        fileInput.value = '';
        return;
      }
      if (file.size > 5 * 1024 * 1024) {
        notify(t('notice.imageTooLarge'), 'error');
        fileInput.value = '';
        return;
      }
      uploadBtn.disabled = true;
      try {
        const dataUrl = await prepareLocalImage(file);
        const ok = await Background.setUserImage(dataUrl);
        if (ok) {
          bgInput.value = '';
          syncModeControls();
          notify(t(CONFIG.bingDaily ? 'notice.localBackgroundSavedBing' : 'notice.localBackgroundUpdated'));
        }
      } catch (err) {
        notify(t('notice.imageProcessFailed', { error: errorMessage(err) }), 'error');
      } finally {
        uploadBtn.disabled = false;
        fileInput.value = '';
      }
    });

    const videoInput = document.getElementById('bg-video-url-input');
    const videoApplyBtn = document.getElementById('bg-video-apply-btn');
    const applyVideoUrl = async () => {
      const raw = videoInput.value.trim();
      const url = normalizeUserUrl(raw);
      if (!raw || !sanitizeVideoSource(url) || url === LOCAL_VIDEO_SOURCE) {
        notify(t('notice.invalidMp4Url'), 'error');
        return;
      }
      videoApplyBtn.disabled = true;
      videoApplyBtn.textContent = t('common.loading');
      try {
        const ok = await Background.setVideo(url, '');
        if (ok) {
          syncModeControls();
          notify(t(CONFIG.bingDaily ? 'notice.videoSavedBing' : 'notice.videoUpdated'));
        }
      } catch (err) {
        notify(t('notice.videoApplyFailed', { error: errorMessage(err) }), 'error');
      } finally {
        videoApplyBtn.disabled = false;
        videoApplyBtn.textContent = t('common.apply');
      }
    };
    videoApplyBtn.addEventListener('click', applyVideoUrl);
    videoInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') applyVideoUrl(); });

    const videoFileInput = document.getElementById('bg-video-file-input');
    const videoUploadBtn = document.getElementById('bg-video-upload-btn');
    videoUploadBtn.addEventListener('click', () => videoFileInput.click());
    videoFileInput.addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      if (!file.size || (file.type !== 'video/mp4' && !/\.mp4$/i.test(file.name))) {
        notify(t('notice.invalidMp4File'), 'error');
        videoFileInput.value = '';
        return;
      }
      videoUploadBtn.disabled = true;
      videoUploadBtn.textContent = t('common.savingAndLoading');
      try {
        await VideoStore.put(file);
        const ok = await Background.setVideo(LOCAL_VIDEO_SOURCE, file.name);
        if (ok) {
          videoInput.value = '';
          syncModeControls();
          notify(t(CONFIG.bingDaily ? 'notice.localVideoSavedBing' : 'notice.localVideoUpdated'));
        }
      } catch (err) {
        notify(t('notice.videoSaveFailed', { error: errorMessage(err) }), 'error');
      } finally {
        videoUploadBtn.disabled = false;
        videoUploadBtn.textContent = t('appearance.uploadMp4');
        videoFileInput.value = '';
      }
    });

    const syncBgOpacityState = () => {
      const wrap = document.getElementById('bg-opacity-wrap');
      if (!wrap) return;
      wrap.style.opacity = CONFIG.bgBlur ? '1' : '0.35';
      const slider = wrap.querySelector('input');
      if (slider) slider.disabled = !CONFIG.bgBlur;
    };
    document.getElementById('bg-blur-toggle').addEventListener('change', async (e) => {
      CONFIG.bgBlur = e.target.checked;
      document.body.classList.toggle('no-bg-blur', !CONFIG.bgBlur);
      syncBgOpacityState();
      await ConfigStore.save();
    });

    document.getElementById('bing-daily-toggle').addEventListener('change', async (e) => {
      const toggle = e.target;
      if (toggle.checked) {
        const previous = { daily: CONFIG.bingDaily, image: CONFIG.bingImage, date: CONFIG.bingDate };
        toggle.disabled = true;
        try {
          const granted = await BingWallpaper.requestPermission();
          if (granted === false) throw localizedError('notice.bingPermission');
          CONFIG.bingDaily = true;
          const ok = await BingWallpaper.enable();
          if (!ok) throw localizedError('notice.wallpaperSaveFailed');
          syncModeControls();
          notify(t('notice.bingEnabled'));
        } catch (err) {
          CONFIG.bingDaily = previous.daily;
          CONFIG.bingImage = previous.image;
          CONFIG.bingDate = previous.date;
          toggle.checked = previous.daily;
          await Background.applyActive();
          syncModeControls();
          await ConfigStore.save();
          notify(t('notice.enableFailed', { error: errorMessage(err) }), 'error');
        } finally {
          toggle.disabled = false;
        }
      } else {
        toggle.disabled = true;
        CONFIG.bingDaily = false;
        await ConfigStore.clearBgCache();
        await Background.applyActive();
        syncModeControls();
        const ok = await ConfigStore.save();
        if (ok && CONFIG.backgroundMode === 'image' && CONFIG.backgroundImage && !CONFIG.backgroundImage.startsWith('data:')) {
          setTimeout(() => cacheUrlToBase64(CONFIG.backgroundImage), 0);
        }
        toggle.disabled = false;
        if (ok) notify(t(CONFIG.backgroundMode === 'video' ? 'notice.restoredVideo' : 'notice.restoredBackground'));
      }
    });

    section.querySelectorAll('input[name="theme"]').forEach(radio => {
      radio.addEventListener('change', (e) => Theme.set(e.target.value));
    });
  },

  createSectionLayout(container) {
    const section = document.createElement('div');
    section.className = 'settings-section';
    section.innerHTML = i18nHtml('<div class="settings-section-title"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 5a1 1 0 011-1h14a1 1 0 011 1v2a1 1 0 01-1 1H5a1 1 0 01-1-1V5zM4 13a1 1 0 011-1h6a1 1 0 011 1v6a1 1 0 01-1 1H5a1 1 0 01-1-1v-6zM16 13a1 1 0 011-1h2a1 1 0 011 1v6a1 1 0 01-1 1h-2a1 1 0 01-1-1v-6z"/></svg>{{settings.layout}}</div><div class="settings-slider-group" id="layout-sliders"></div><div class="settings-subheading">{{layout.cardDefaultSize}}</div><div class="settings-slider-group" id="card-layout-sliders"></div><p class="settings-subpanel-hint">{{layout.cardOverrideHint}}</p>');
    container.appendChild(section);

    const sliderGroup = section.querySelector('#layout-sliders');
    const layoutMap = [
      { key: 'pageTop', labelKey: 'layout.pageTop', min: 50, max: 300, step: 10, unit: 'px' },
      { key: 'clockToDate', labelKey: 'layout.clockToDate', min: 0, max: 50, step: 1, unit: 'px' },
      { key: 'dateToSearch', labelKey: 'layout.dateToSearch', min: 20, max: 200, step: 10, unit: 'px' },
      { key: 'searchToNav', labelKey: 'layout.searchToNav', min: 20, max: 200, step: 10, unit: 'px' },
      { key: 'sectionTitleTop', labelKey: 'layout.sectionTitleTop', min: 0, max: 50, step: 2, unit: 'px' },
      { key: 'titleToCards', labelKey: 'layout.titleToCards', min: 0, max: 50, step: 2, unit: 'px' },
      { key: 'cardGap', labelKey: 'layout.cardGap', min: 4, max: 32, step: 2, unit: 'px' },
    ];

    layoutMap.forEach(item => {
      const currentVal = parseInt(CONFIG.layout[item.key]) || item.min;
      const wrap = document.createElement('div');
      wrap.className = 'settings-slider-wrap';
      wrap.innerHTML = '<div class="settings-slider-header"><span class="settings-slider-label">' + t(item.labelKey) + '</span><span class="settings-slider-value">' + currentVal + item.unit + '</span></div><input type="range" class="settings-slider" data-key="' + item.key + '" min="' + item.min + '" max="' + item.max + '" step="' + item.step + '" value="' + currentVal + '">';
      sliderGroup.appendChild(wrap);

      const slider = wrap.querySelector('.settings-slider');
      const valueLabel = wrap.querySelector('.settings-slider-value');
      slider.addEventListener('input', (e) => {
        const val = e.target.value;
        valueLabel.textContent = val + item.unit;
        App.updateLayout(item.key, val + item.unit);
      });
      slider.addEventListener('change', () => ConfigStore.flush());
    });

    const cardSliderGroup = section.querySelector('#card-layout-sliders');
    const cardLayoutMap = [
      { key: 'width', labelKey: 'layout.cardWidth', min: 120, max: 420, step: 10 },
      { key: 'height', labelKey: 'layout.cardHeight', min: 48, max: 240, step: 4 },
    ];
    cardLayoutMap.forEach(item => {
      const currentVal = parseInt(CONFIG.cardLayout[item.key], 10);
      const wrap = document.createElement('div');
      wrap.className = 'settings-slider-wrap';
      wrap.innerHTML = '<div class="settings-slider-header"><span class="settings-slider-label">' + t(item.labelKey) + '</span><span class="settings-slider-value">' + currentVal + 'px</span></div><input type="range" class="settings-slider" data-key="' + item.key + '" min="' + item.min + '" max="' + item.max + '" step="' + item.step + '" value="' + currentVal + '" aria-label="' + t(item.labelKey) + '">';
      cardSliderGroup.appendChild(wrap);
      const slider = wrap.querySelector('.settings-slider');
      const valueLabel = wrap.querySelector('.settings-slider-value');
      slider.addEventListener('input', (e) => {
        const value = e.target.value + 'px';
        valueLabel.textContent = value;
        App.updateCardLayout(item.key, value);
      });
      slider.addEventListener('change', () => ConfigStore.flush());
    });
  },

  createSectionEffects(container) {
    const section = document.createElement('div');
    section.className = 'settings-section';
    section.innerHTML = i18nHtml('<div class="settings-section-title"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M7 21a4 4 0 01-4-4V5a2 2 0 012-2h4a2 2 0 012 2v12a4 4 0 01-4 4zm0 0h12a2 2 0 002-2v-4a2 2 0 00-2-2h-2.343M11 7.343l1.657-1.657a2 2 0 012.828 0l2.829 2.829a2 2 0 010 2.828l-8.486 8.485M7 17h.01"/></svg>{{settings.effects}}</div><div class="settings-slider-group" id="effect-sliders"></div>');
    container.appendChild(section);

    const sliderGroup = section.querySelector('#effect-sliders');
    const effectMap = [
      { key: 'bgFrostOpacity', labelKey: 'effects.bgFrostOpacity', min: 0, max: 1, step: 0.01, cssVar: '--bg-frost-opacity' },
      { key: 'searchFrostOpacity', labelKey: 'effects.searchFrostOpacity', min: 0, max: 1, step: 0.01, cssVar: '--search-frost-opacity' },
      { key: 'dropdownOpacity', labelKey: 'effects.dropdownOpacity', min: 0, max: 1, step: 0.01, cssVar: '--dropdown-opacity' },
      { key: 'cardOpacity', labelKey: 'effects.cardOpacity', min: 0, max: 1, step: 0.01, cssVar: '--card-opacity' },
      { key: 'cardTextOpacity', labelKey: 'effects.cardTextOpacity', min: 0, max: 1, step: 0.01, cssVar: '--card-text-opacity' },
    ];

    effectMap.forEach(item => {
      const currentVal = CONFIG.effects[item.key] || 0;
      const wrap = document.createElement('div');
      wrap.className = 'settings-slider-wrap';
      if (item.key === 'bgFrostOpacity') wrap.id = 'bg-opacity-wrap';
      wrap.innerHTML = '<div class="settings-slider-header"><span class="settings-slider-label">' + t(item.labelKey) + '</span><span class="settings-slider-value">' + Math.round(currentVal * 100) + '%</span></div><input type="range" class="settings-slider" data-key="' + item.key + '" min="0" max="1" step="0.01" value="' + currentVal + '">';
      sliderGroup.appendChild(wrap);

      const slider = wrap.querySelector('.settings-slider');
      const valueLabel = wrap.querySelector('.settings-slider-value');
      slider.addEventListener('input', (e) => {
        const val = parseFloat(e.target.value);
        valueLabel.textContent = Math.round(val * 100) + '%';
        CONFIG.effects[item.key] = val;
        document.documentElement.style.setProperty(item.cssVar, String(val));
        ConfigStore.saveDebounced();
      });
      slider.addEventListener('change', () => ConfigStore.flush());
    });

    // 初始化背景遮罩不透明度滑块的锁定状态
    const bgOpacityWrap = document.getElementById('bg-opacity-wrap');
    if (bgOpacityWrap && !CONFIG.bgBlur) {
      bgOpacityWrap.style.opacity = '0.35';
      const slider = bgOpacityWrap.querySelector('input');
      if (slider) slider.disabled = true;
    }
  },

  createSectionEngines(container) {
    const section = document.createElement('div');
    section.className = 'settings-section';
    section.innerHTML = i18nHtml('<div class="settings-section-title"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/></svg>{{settings.engines}}</div><div class="settings-engine-list" id="engine-list"></div><div class="settings-add-form" id="engine-add-form" style="display:none;"><input type="text" class="settings-input" id="engine-name" placeholder="{{engines.namePlaceholder}}"><input type="text" class="settings-input" id="engine-base" placeholder="{{engines.basePlaceholder}}"><div class="settings-input-wrap"><button type="button" class="settings-btn" id="engine-save-btn">{{common.save}}</button><button type="button" class="settings-btn settings-btn-secondary" id="engine-cancel-btn">{{common.cancel}}</button></div></div><button type="button" class="settings-btn settings-btn-full" id="engine-add-btn">{{engines.add}}</button>');
    container.appendChild(section);

    this.renderEngineList();

    document.getElementById('engine-add-btn').addEventListener('click', () => {
      document.getElementById('engine-add-form').style.display = 'flex';
      document.getElementById('engine-name').focus();
    });

    document.getElementById('engine-cancel-btn').addEventListener('click', () => {
      document.getElementById('engine-add-form').style.display = 'none';
      document.getElementById('engine-name').value = '';
      document.getElementById('engine-base').value = '';
    });

    document.getElementById('engine-save-btn').addEventListener('click', async () => {
      const name = document.getElementById('engine-name').value.trim();
      const base = document.getElementById('engine-base').value.trim();
      if (!name || !base) {
        notify(t('notice.engineFields'), 'error');
        return;
      }
      const ok = await App.addEngine({ name, base });
      if (!ok) return;
      document.getElementById('engine-add-form').style.display = 'none';
      document.getElementById('engine-name').value = '';
      document.getElementById('engine-base').value = '';
      this.renderEngineList();
    });
  },

  renderEngineList() {
    const list = document.getElementById('engine-list');
    if (!list) return;
    list.innerHTML = CONFIG.engines.map((engine, idx) => {
      let html = '<div class="settings-engine-item" data-idx="' + idx + '"><span class="settings-engine-name">' + escapeHtml(engine.name) + '</span><span class="settings-engine-url">' + escapeHtml(engine.base) + '</span>';
      if (CONFIG.engines.length > 1) {
        html += '<button type="button" class="settings-engine-delete" data-idx="' + idx + '" title="{{common.delete}}">×</button>';
      }
      html += '</div>';
      return html;
    }).join('');

    list.querySelectorAll('.settings-engine-delete').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        const idx = parseInt(e.target.dataset.idx);
        if (CONFIG.engines.length <= 1) return;
        const removed = CONFIG.engines[idx];
        CONFIG.engines.splice(idx, 1);
        if (CONFIG.search.defaultEngineId === removed.id || CONFIG.search.defaultEngine === removed.name) {
          CONFIG.search.defaultEngineId = CONFIG.engines[0].id;
          CONFIG.search.defaultEngine = CONFIG.engines[0].name;
        }
        Search.refresh();
        await ConfigStore.save();
        this.renderEngineList();
      });
    });

    // 引擎拖拽排序
    this._initEngineDragAndDrop(list);
  },

  /* ---------- 搜索引擎拖拽排序 ---------- */

  _initEngineDragAndDrop(listContainer) {
    const self = this;
    let draggedItem = null;
    let draggedIdx = -1;

    const clearHighlights = () => {
      listContainer.querySelectorAll('.drag-over').forEach(el => el.classList.remove('drag-over'));
      listContainer.querySelectorAll('.drag-over-bottom').forEach(el => el.classList.remove('drag-over-bottom'));
    };

    listContainer.querySelectorAll('.settings-engine-item').forEach(item => {
      item.setAttribute('draggable', 'true');

      item.addEventListener('dragstart', (e) => {
        draggedItem = item;
        draggedIdx = parseInt(item.dataset.idx);
        item.classList.add('dragging');
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', String(draggedIdx));
      });

      item.addEventListener('dragend', () => {
        item.classList.remove('dragging');
        draggedItem = null;
        draggedIdx = -1;
        clearHighlights();
      });

      item.addEventListener('dragover', (e) => {
        e.preventDefault(); // 必须调用，否则 drop 不会触发
        if (!draggedItem || draggedItem === item) return;
        // 指针在目标上半部分 = 插到其前面，下半部分 = 插到其后面
        const rect = item.getBoundingClientRect();
        const after = (e.clientY - rect.top) > rect.height / 2;
        item.classList.toggle('drag-over', !after);
        item.classList.toggle('drag-over-bottom', after);
      });

      item.addEventListener('dragleave', () => {
        item.classList.remove('drag-over');
        item.classList.remove('drag-over-bottom');
      });

      item.addEventListener('drop', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!draggedItem || draggedItem === item) return;
        const targetIdx = parseInt(item.dataset.idx);
        const rect = item.getBoundingClientRect();
        const after = (e.clientY - rect.top) > rect.height / 2;
        item.classList.remove('drag-over');
        item.classList.remove('drag-over-bottom');
        self._moveEngine(draggedIdx, targetIdx, after);
      });
    });
  },

  async _moveEngine(fromIdx, toIdx, after) {
    if (fromIdx === toIdx) return;
    if (fromIdx < 0 || fromIdx >= CONFIG.engines.length) return;

    const engine = CONFIG.engines.splice(fromIdx, 1)[0];
    if (!engine) return;

    let insertIdx = toIdx;
    if (toIdx > fromIdx) insertIdx = toIdx - 1; // 先删除导致目标位置前移
    if (after) insertIdx += 1;
    insertIdx = Math.max(0, Math.min(insertIdx, CONFIG.engines.length));
    CONFIG.engines.splice(insertIdx, 0, engine);

    await ConfigStore.save();
    Search.renderDropdown();
    this.renderEngineList();
  },

  createSectionNavManager(container) {
    const section = document.createElement('div');
    section.className = 'settings-section';
    section.innerHTML = i18nHtml('<div class="settings-section-title"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 4v16m8-8H4"/></svg>{{settings.nav}}</div><div class="settings-nav-manager" id="nav-manager"></div>');
    container.appendChild(section);
    this.renderNavManager();
  },

  renderNavManager() {
    const container = document.getElementById('nav-manager');
    if (!container) return;

    container.innerHTML = i18nHtml('<div class="settings-nav-sections" id="nav-sections-list"></div>' +
      '<div class="settings-add-form" id="section-add-form" style="display:none;"><input type="text" class="settings-input" id="section-title-input" placeholder="{{nav.sectionName}}"><div class="settings-input-wrap"><button type="button" class="settings-btn" id="section-save-btn">{{nav.addSection}}</button><button type="button" class="settings-btn settings-btn-secondary" id="section-cancel-btn">{{common.cancel}}</button></div></div>' +
      '<button type="button" class="settings-btn settings-btn-full" id="import-bookmarks-btn"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M7 10l5 5 5-5M12 15V3"/></svg>{{nav.importBookmarks}}</button>' +
      '<input type="file" id="import-bookmarks-file" accept=".html" style="display:none;">' +
      '<button type="button" class="settings-btn settings-btn-full" id="section-add-btn">{{nav.addSectionButton}}</button>');

    this.renderNavSections();

    document.getElementById('section-add-btn').addEventListener('click', () => {
      document.getElementById('section-add-form').style.display = 'flex';
      document.getElementById('section-title-input').focus();
    });

    // 从书签导入
    const bookmarksFileInput = document.getElementById('import-bookmarks-file');
    document.getElementById('import-bookmarks-btn').addEventListener('click', () => {
      bookmarksFileInput.click();
    });
    bookmarksFileInput.addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async (ev) => {
        try {
          await App.importBookmarks(ev.target.result);
          this.renderNavManager();
          alert(t('nav.importSuccess'));
        } catch (err) {
          alert(t('nav.importFailed', { error: errorMessage(err) }));
        }
      };
      reader.readAsText(file);
      bookmarksFileInput.value = '';
    });

    document.getElementById('section-cancel-btn').addEventListener('click', () => {
      document.getElementById('section-add-form').style.display = 'none';
      document.getElementById('section-title-input').value = '';
    });

    document.getElementById('section-save-btn').addEventListener('click', async () => {
      const title = document.getElementById('section-title-input').value.trim();
      if (!title) return;
      const ok = await App.addSection({ title, items: [] });
      if (!ok) return;
      document.getElementById('section-add-form').style.display = 'none';
      document.getElementById('section-title-input').value = '';
      this.renderNavManager();
    });
  },

  renderNavSections() {
    const list = document.getElementById('nav-sections-list');
    if (!list) return;

    list.innerHTML = i18nHtml(CONFIG.sections.map((section, sIdx) => {
      let html = '<div class="settings-nav-manager-section"><div class="settings-nav-manager-header"><span class="settings-nav-manager-title">' + escapeHtml(section.title) + '</span><div class="settings-nav-manager-actions">' +
        '<button type="button" class="settings-nav-manager-action" data-action="add-card" data-section="' + sIdx + '" title="{{nav.addCard}}">+</button>' +
        '<button type="button" class="settings-nav-manager-action" data-action="delete-section" data-section="' + sIdx + '" title="{{nav.deleteSection}}">×</button>' +
        '</div></div><div class="settings-nav-manager-cards">';
      section.items.forEach((item, cIdx) => {
        html += '<div class="settings-nav-manager-card"><div class="settings-nav-manager-card-info"><span class="settings-nav-manager-card-title">' + escapeHtml(item.title) + '</span><span class="settings-nav-manager-card-url">' + escapeHtml(item.domain) + '</span></div>' +
          '<div class="settings-nav-manager-card-actions">' +
          '<button type="button" class="settings-nav-manager-card-edit" data-section="' + sIdx + '" data-card="' + cIdx + '" title="{{nav.editCard}}">✎</button>' +
          '<button type="button" class="settings-nav-manager-card-delete" data-section="' + sIdx + '" data-card="' + cIdx + '" title="{{nav.deleteCard}}">×</button>' +
          '</div></div>' +
          // 每个卡片的内联编辑表单
          '<div class="settings-card-inline-form" id="card-inline-form-' + sIdx + '-' + cIdx + '" style="display:none;">' +
          '<input type="text" class="settings-input" placeholder="{{nav.title}}" data-field="edit-title">' +
          '<input type="text" class="settings-input" placeholder="{{nav.url}}" data-field="edit-url">' +
          '<input type="text" class="settings-input" placeholder="{{nav.domain}}" data-field="edit-domain">' +
          '<input type="text" class="settings-input" placeholder="{{nav.logoOptional}}" data-field="edit-logo">' +
          '<div class="settings-radio-group" style="margin:0;"><label class="settings-radio"><input type="radio" name="card-inline-style-' + sIdx + '-' + cIdx + '" value="image" checked><span>{{nav.withImage}}</span></label><label class="settings-radio"><input type="radio" name="card-inline-style-' + sIdx + '-' + cIdx + '" value="text"><span>{{nav.textOnly}}</span></label></div>' +
          '<div class="settings-card-size-editor"><input type="number" class="settings-input" min="120" max="420" step="10" placeholder="{{nav.widthPx}}" aria-label="{{nav.singleWidth}}" data-field="edit-width"><input type="number" class="settings-input" min="48" max="240" step="4" placeholder="{{nav.heightPx}}" aria-label="{{nav.singleHeight}}" data-field="edit-height"></div>' +
          '<p class="settings-subpanel-hint">{{nav.sizeInheritHint}}</p>' +
          '<div class="settings-input-wrap"><button type="button" class="settings-btn settings-card-inline-save" data-section="' + sIdx + '" data-card="' + cIdx + '">{{common.save}}</button><button type="button" class="settings-btn settings-btn-secondary settings-card-inline-cancel" data-section="' + sIdx + '" data-card="' + cIdx + '">{{common.cancel}}</button></div>' +
          '</div>';
      });
      html += '</div>' +
        // 添加卡片表单
        '<div class="settings-card-add-form" id="card-form-' + sIdx + '" style="display:none;">' +
        '<input type="text" class="settings-input" placeholder="{{nav.title}}" data-field="title">' +
        '<input type="text" class="settings-input" placeholder="{{nav.url}}" data-field="url">' +
        '<input type="text" class="settings-input" placeholder="{{nav.domain}}" data-field="domain">' +
        '<input type="text" class="settings-input" placeholder="{{nav.logoOptional}}" data-field="logo">' +
        '<div class="settings-radio-group" style="margin:0;"><label class="settings-radio"><input type="radio" name="card-style-' + sIdx + '" value="image" checked><span>{{nav.withImage}}</span></label><label class="settings-radio"><input type="radio" name="card-style-' + sIdx + '" value="text"><span>{{nav.textOnly}}</span></label></div>' +
        '<div class="settings-input-wrap"><button type="button" class="settings-btn settings-card-save" data-section="' + sIdx + '">{{common.save}}</button><button type="button" class="settings-btn settings-btn-secondary settings-card-cancel" data-section="' + sIdx + '">{{common.cancel}}</button></div>' +
        '</div>' +

        '</div></div>';
      return html;
    }).join(''));

    // 删除分组
    list.querySelectorAll('[data-action="delete-section"]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const sIdx = parseInt(e.currentTarget.dataset.section);
        const title = CONFIG.sections[sIdx].title;
        if (confirm(t('nav.deleteSectionConfirm', { title }))) {
          App.removeSection(CONFIG.sections[sIdx].id);
          this.renderNavManager();
        }
      });
    });

    // 显示添加卡片表单
    list.querySelectorAll('[data-action="add-card"]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const sIdx = e.currentTarget.dataset.section;
        const form = document.getElementById('card-form-' + sIdx);
        if (form) {
          const wasHidden = form.style.display === 'none';
          form.style.display = wasHidden ? 'flex' : 'none';
          if (wasHidden) {
            const styleRadio = form.querySelector('input[name="card-style-' + sIdx + '"]:checked');
            const logoInput = form.querySelector('[data-field="logo"]');
            if (logoInput && styleRadio) {
              logoInput.style.display = styleRadio.value === 'text' ? 'none' : 'block';
            }
          }
        }
      });
    });

    // 删除卡片
    list.querySelectorAll('.settings-nav-manager-card-delete').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        const sIdx = parseInt(e.currentTarget.dataset.section);
        const cIdx = parseInt(e.currentTarget.dataset.card);
        CONFIG.sections[sIdx].items.splice(cIdx, 1);
        Renderer.renderSections();
        await ConfigStore.save();
        this.renderNavManager();
      });
    });

    // 编辑卡片 - 点击编辑按钮，填充内联表单并显示
    list.querySelectorAll('.settings-nav-manager-card-edit').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const sIdx = parseInt(e.currentTarget.dataset.section);
        const cIdx = parseInt(e.currentTarget.dataset.card);
        const item = CONFIG.sections[sIdx].items[cIdx];

        // 先隐藏所有其他内联编辑表单
        list.querySelectorAll('.settings-card-inline-form').forEach(f => f.style.display = 'none');

        // 显示当前卡片的内联编辑表单
        const inlineForm = document.getElementById('card-inline-form-' + sIdx + '-' + cIdx);
        if (!inlineForm) return;

        // 填充数据
        inlineForm.querySelector('[data-field="edit-title"]').value = item.title;
        inlineForm.querySelector('[data-field="edit-url"]').value = item.url;
        inlineForm.querySelector('[data-field="edit-domain"]').value = item.domain;
        inlineForm.querySelector('[data-field="edit-logo"]').value = item.logo || '';
        inlineForm.querySelector('[data-field="edit-width"]').value = parseInt(item.width, 10) || '';
        inlineForm.querySelector('[data-field="edit-height"]').value = parseInt(item.height, 10) || '';

        // 设置样式单选
        const styleVal = item.style || (item.logo ? 'image' : 'text');
        const styleRadio = inlineForm.querySelector('input[name="card-inline-style-' + sIdx + '-' + cIdx + '"][value="' + styleVal + '"]');
        if (styleRadio) styleRadio.checked = true;

        // 控制图片 URL 输入框显示/隐藏
        const logoInput = inlineForm.querySelector('[data-field="edit-logo"]');
        if (logoInput) {
          logoInput.style.display = styleVal === 'text' ? 'none' : 'block';
        }

        inlineForm.style.display = 'flex';
      });
    });

    // 内联编辑表单 - 样式切换
    list.querySelectorAll('.settings-card-inline-form').forEach(form => {
      const formId = form.id;
      if (!formId || !formId.startsWith('card-inline-form-')) return;
      const parts = formId.replace('card-inline-form-', '').split('-');
      const sIdx = parts[0];
      const cIdx = parts[1];
      form.querySelectorAll('input[name="card-inline-style-' + sIdx + '-' + cIdx + '"]').forEach(radio => {
        radio.addEventListener('change', (e) => {
          const logoInput = form.querySelector('[data-field="edit-logo"]');
          if (logoInput) {
            logoInput.style.display = e.target.value === 'text' ? 'none' : 'block';
          }
        });
      });
    });

    // 内联编辑表单 - 保存修改
    list.querySelectorAll('.settings-card-inline-save').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        const sIdx = parseInt(e.currentTarget.dataset.section);
        const cIdx = parseInt(e.currentTarget.dataset.card);
        const inlineForm = document.getElementById('card-inline-form-' + sIdx + '-' + cIdx);
        if (!inlineForm) return;

        const inputs = inlineForm.querySelectorAll('.settings-input');
        const styleRadio = inlineForm.querySelector('input[name="card-inline-style-' + sIdx + '-' + cIdx + '"]:checked');

        const title = inputs[0].value.trim();
        const url = inputs[1].value.trim();
        const domain = inputs[2].value.trim();
        const logo = inputs[3].value.trim();
        const style = styleRadio ? styleRadio.value : (logo ? 'image' : 'text');
        const width = inlineForm.querySelector('[data-field="edit-width"]').value.trim();
        const height = inlineForm.querySelector('[data-field="edit-height"]').value.trim();

        if (!title || !url || !domain) return;

        let finalUrl = url;
        if (!/^https?:\/\//i.test(finalUrl)) {
          finalUrl = 'https://' + finalUrl;
        }

        const ok = await App.editCard(sIdx, cIdx, {
          title,
          url: finalUrl,
          domain,
          logo: logo || '',
          scale: CONFIG.sections[sIdx].items[cIdx].scale,
          style,
          width,
          height
        });
        if (!ok) return;

        inlineForm.style.display = 'none';
        this.renderNavManager();
      });
    });

    // 内联编辑表单 - 取消
    list.querySelectorAll('.settings-card-inline-cancel').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const sIdx = e.currentTarget.dataset.section;
        const cIdx = e.currentTarget.dataset.card;
        const inlineForm = document.getElementById('card-inline-form-' + sIdx + '-' + cIdx);
        if (inlineForm) {
          inlineForm.style.display = 'none';
          inlineForm.querySelectorAll('.settings-input').forEach(i => i.value = '');
        }
      });
    });

    // 样式选择切换：纯文字时隐藏图片 URL 输入框
    list.querySelectorAll('.settings-card-add-form').forEach(form => {
      const sIdx = form.id.replace('card-form-', '');
      form.querySelectorAll('input[name="card-style-' + sIdx + '"]').forEach(radio => {
        radio.addEventListener('change', (e) => {
          const logoInput = form.querySelector('[data-field="logo"]');
          if (logoInput) {
            logoInput.style.display = e.target.value === 'text' ? 'none' : 'block';
          }
        });
      });
    });

    // 保存卡片
    list.querySelectorAll('.settings-card-save').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        const sIdx = parseInt(e.currentTarget.dataset.section);
        const form = document.getElementById('card-form-' + sIdx);
        if (!form) return;
        const inputs = form.querySelectorAll('.settings-input');
        const styleRadio = form.querySelector('input[name="card-style-' + sIdx + '"]:checked');

        const title = inputs[0].value.trim();
        const url = inputs[1].value.trim();
        const domain = inputs[2].value.trim();
        const logo = inputs[3].value.trim();
        const style = styleRadio ? styleRadio.value : (logo ? 'image' : 'text');

        if (!title || !url || !domain) return;

        let finalUrl = url;
        if (!/^https?:\/\//i.test(finalUrl)) {
          finalUrl = 'https://' + finalUrl;
        }

        const ok = await App.addCard(CONFIG.sections[sIdx].id, {
          title,
          url: finalUrl,
          domain,
          logo: logo || '',
          scale: 1,
          style
        });
        if (!ok) return;

        form.style.display = 'none';
        inputs.forEach(i => i.value = '');
        this.renderNavManager();
      });
    });

    // 取消添加
    list.querySelectorAll('.settings-card-cancel').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const sIdx = e.currentTarget.dataset.section;
        const form = document.getElementById('card-form-' + sIdx);
        if (form) {
          form.style.display = 'none';
          form.querySelectorAll('.settings-input').forEach(i => i.value = '');
        }
      });
    });

    // ========== 卡片拖拽排序 ==========
    this._initCardDragAndDrop(list);
  },

  _initCardDragAndDrop(listContainer) {
    const self = this;
    let draggedCard = null;
    let draggedSIdx = -1;
    let draggedCIdx = -1;

    // 清除之前可能残留的高亮
    const clearHighlights = () => {
      listContainer.querySelectorAll('.drag-over').forEach(el => el.classList.remove('drag-over'));
      listContainer.querySelectorAll('.drag-over-section').forEach(el => el.classList.remove('drag-over-section'));
      listContainer.querySelectorAll('.drag-over-header').forEach(el => el.classList.remove('drag-over-header'));
    };

    // 使所有卡片可拖拽
    listContainer.querySelectorAll('.settings-nav-manager-card').forEach(card => {
      card.setAttribute('draggable', 'true');

      card.addEventListener('dragstart', (e) => {
        draggedCard = card;
        const editBtn = card.querySelector('.settings-nav-manager-card-edit');
        draggedSIdx = parseInt(editBtn.dataset.section);
        draggedCIdx = parseInt(editBtn.dataset.card);
        card.classList.add('dragging');
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', draggedSIdx + ',' + draggedCIdx);
      });

      card.addEventListener('dragend', () => {
        card.classList.remove('dragging');
        draggedCard = null;
        clearHighlights();
      });

      // 卡片作为放置目标（同组内排序 + 跨组放置）
      card.addEventListener('dragover', (e) => {
        e.preventDefault(); // 必须调用，否则 drop 不会触发
        if (!draggedCard || draggedCard === card) return;
        const editBtn = card.querySelector('.settings-nav-manager-card-edit');
        const targetSIdx = parseInt(editBtn.dataset.section);
        const targetCIdx = parseInt(editBtn.dataset.card);

        if (targetSIdx === draggedSIdx) {
          // 同组内排序：显示顶部指示线
          card.classList.add('drag-over');
        } else {
          // 跨组：高亮整个卡片作为放置目标
          card.classList.add('drag-over-section');
        }
      });

      card.addEventListener('dragleave', () => {
        card.classList.remove('drag-over');
        card.classList.remove('drag-over-section');
      });

      card.addEventListener('drop', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!draggedCard || draggedCard === card) return;

        const editBtn = card.querySelector('.settings-nav-manager-card-edit');
        const targetSIdx = parseInt(editBtn.dataset.section);
        const targetCIdx = parseInt(editBtn.dataset.card);

        card.classList.remove('drag-over');
        card.classList.remove('drag-over-section');

        self._moveCard(draggedSIdx, draggedCIdx, targetSIdx, targetCIdx);
      });
    });

    // 分组标题作为放置区（跨组移动 - 放到该组最前面）
    listContainer.querySelectorAll('.settings-nav-manager-header').forEach(header => {
      header.addEventListener('dragover', (e) => {
        e.preventDefault();
        if (!draggedCard) return;
        const addBtn = header.querySelector('[data-action="add-card"]');
        if (!addBtn) return;
        const targetSIdx = parseInt(addBtn.dataset.section);
        if (targetSIdx !== draggedSIdx) {
          header.classList.add('drag-over-header');
          header.closest('.settings-nav-manager-section').classList.add('drag-over-section');
        }
      });

      header.addEventListener('dragleave', (e) => {
        header.classList.remove('drag-over-header');
        const section = header.closest('.settings-nav-manager-section');
        if (section) section.classList.remove('drag-over-section');
      });

      header.addEventListener('drop', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!draggedCard) return;
        const addBtn = header.querySelector('[data-action="add-card"]');
        if (!addBtn) return;
        const targetSIdx = parseInt(addBtn.dataset.section);

        header.classList.remove('drag-over-header');
        const section = header.closest('.settings-nav-manager-section');
        if (section) section.classList.remove('drag-over-section');

        if (targetSIdx === draggedSIdx) return;
        // 跨组移动：放到目标分组的第0个位置（最前面）
        self._moveCard(draggedSIdx, draggedCIdx, targetSIdx, 0);
      });
    });

    // 分组卡片区域作为放置区（跨组移动 - 放到该组最后）
    listContainer.querySelectorAll('.settings-nav-manager-cards').forEach(cardsContainer => {
      const sectionEl = cardsContainer.closest('.settings-nav-manager-section');
      if (!sectionEl) return;
      const header = sectionEl.querySelector('.settings-nav-manager-header');
      if (!header) return;
      const addBtn = header.querySelector('[data-action="add-card"]');
      if (!addBtn) return;

      cardsContainer.addEventListener('dragover', (e) => {
        e.preventDefault();
        if (!draggedCard) return;
        const targetSIdx = parseInt(addBtn.dataset.section);
        if (targetSIdx !== draggedSIdx) {
          sectionEl.classList.add('drag-over-section');
        }
      });

      cardsContainer.addEventListener('dragleave', (e) => {
        sectionEl.classList.remove('drag-over-section');
      });

      cardsContainer.addEventListener('drop', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!draggedCard) return;
        const targetSIdx = parseInt(addBtn.dataset.section);

        sectionEl.classList.remove('drag-over-section');

        if (targetSIdx === draggedSIdx) return;
        // 跨组移动：放到目标分组的末尾
        const targetCIdx = CONFIG.sections[targetSIdx].items.length;
        self._moveCard(draggedSIdx, draggedCIdx, targetSIdx, targetCIdx);
      });
    });
  },

  async _moveCard(fromSIdx, fromCIdx, toSIdx, toCIdx) {
    if (fromSIdx === toSIdx && fromCIdx === toCIdx) return;
    if (fromSIdx < 0 || fromSIdx >= CONFIG.sections.length) return;
    if (toSIdx < 0 || toSIdx >= CONFIG.sections.length) return;

    const fromSection = CONFIG.sections[fromSIdx];
    const toSection = CONFIG.sections[toSIdx];
    if (fromCIdx < 0 || fromCIdx >= fromSection.items.length) return;

    // 取出要移动的卡片
    const card = fromSection.items.splice(fromCIdx, 1)[0];
    if (!card) return;

    // 计算插入位置
    let insertIdx = toCIdx;
    if (fromSIdx === toSIdx && toCIdx > fromCIdx) {
      insertIdx = toCIdx - 1;
    }
    insertIdx = Math.max(0, Math.min(insertIdx, toSection.items.length));

    // 插入到新位置
    toSection.items.splice(insertIdx, 0, card);

    // 保存并刷新
    await ConfigStore.save();
    Renderer.renderSections();
    this.renderNavManager();
  },

  createSectionData(container) {
    const section = document.createElement('div');
    section.className = 'settings-section';
    section.innerHTML = i18nHtml('<div class="settings-section-title"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 7v10c0 2.21 3.582 4 8 4s8-1.79 8-4V7M4 7c0 2.21 3.582 4 8 4s8-1.79 8-4M4 7c0-2.21 3.582-4 8-4s8 1.79 8 4m0 5c0 2.21-3.582 4-8 4s-8-1.79-8-4"/></svg>{{settings.data}}</div><div class="settings-data-actions"><button type="button" class="settings-btn settings-btn-full" id="export-btn"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M17 8l-5-5-5 5M12 3V15"/></svg>{{data.export}}</button><button type="button" class="settings-btn settings-btn-full" id="import-btn"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M7 10l5 5 5-5M12 15V3"/></svg>{{data.import}}</button><input type="file" id="import-file" accept=".json" style="display:none;"><button type="button" class="settings-btn settings-btn-danger settings-btn-full" id="reset-btn"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"/></svg>{{common.reset}}</button></div>');
    container.appendChild(section);

    document.getElementById('export-btn').addEventListener('click', () => {
      const blob = new Blob([App.exportConfig()], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'lemon-newtab-config-' + new Date().toISOString().slice(0, 10) + '.json';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 0);
    });

    const importFile = document.getElementById('import-file');
    document.getElementById('import-btn').addEventListener('click', () => {
      importFile.click();
    });
    importFile.addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async (ev) => {
        try {
          await App.importConfig(ev.target.result);
          Advanced.dirty = false;
          notify(t('data.importSuccess'));
        } catch (err) {
          notify(t('data.importFailed', { error: errorMessage(err) }), 'error');
        }
      };
      reader.readAsText(file);
      importFile.value = '';
    });

    document.getElementById('reset-btn').addEventListener('click', async () => {
      if (confirm(t('data.resetConfirm'))) {
        const ok = await ConfigStore.reset();
        if (ok) location.reload();
      }
    });
  },

  createSectionAbout(container) {
    const section = document.createElement('div');
    section.className = 'settings-section';
    section.innerHTML = i18nHtml('<div class="settings-section-title"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/></svg>{{settings.about}}</div><div class="settings-about"><div class="settings-about-name">lemon\'s NewTab</div><div class="settings-about-version">v0.12.0</div><div class="settings-about-desc">{{app.description}}</div></div>');
    container.appendChild(section);
  },

  _activePanel() {
    return Advanced.isOpen ? document.getElementById('settings-advanced-panel') : document.getElementById('settings-panel');
  },

  _trapFocus(e) {
    const panel = this._activePanel();
    if (!panel) return;
    const focusable = Array.from(panel.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'))
      .filter(el => !el.closest('[inert]') && el.getClientRects().length > 0);
    if (!focusable.length) {
      e.preventDefault();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!panel.contains(document.activeElement)) {
      e.preventDefault();
      first.focus();
    } else if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  },

  bindEvents() {
    const trigger = document.getElementById('settings-trigger');
    trigger.addEventListener('click', () => this.open());
    document.getElementById('settings-close').addEventListener('click', () => this.close());
    document.addEventListener('keydown', (e) => {
      if (!this.isOpen) return;
      if (e.key === 'Tab') {
        this._trapFocus(e);
        return;
      }
      if (e.key === 'Escape') {
        if (e.target && e.target.id === 'custom-css-input') { e.target.blur(); return; }
        if (Advanced.isOpen) { Advanced.close(); return; }
        this.close();
      }
    });
  },

  open() {
    if (this.isOpen) return;
    this.previousFocus = document.activeElement;
    this.isOpen = true;
    Search.closeDropdown();
    const panel = document.getElementById('settings-panel');
    panel.inert = false;
    panel.setAttribute('aria-hidden', 'false');
    document.querySelector('.page').inert = true;
    document.querySelector('.settings-trigger-wrap').inert = true;
    document.documentElement.classList.add('settings-locked');
    document.body.classList.add('settings-locked', 'settings-panel-open');
    panel.classList.add('open');
    document.getElementById('settings-overlay').classList.add('open');
    requestAnimationFrame(() => document.getElementById('settings-close').focus({ preventScroll: true }));
  },

  close() {
    if (!this.isOpen) return;
    this.isOpen = false;
    Advanced.close();
    ConfigStore.flush();
    const panel = document.getElementById('settings-panel');
    panel.classList.remove('open');
    panel.setAttribute('aria-hidden', 'true');
    panel.inert = true;
    document.querySelector('.page').inert = false;
    document.querySelector('.settings-trigger-wrap').inert = false;
    document.documentElement.classList.remove('settings-locked');
    document.body.classList.remove('settings-locked', 'settings-panel-open');
    document.getElementById('settings-overlay').classList.remove('open');
    const target = this.previousFocus && this.previousFocus.isConnected ? this.previousFocus : document.getElementById('settings-trigger');
    if (target) {
      try { target.focus({ preventScroll: true }); } catch (e) {}
    }
  }

};

/* ============================================================
 *  Colors（组件配色：内联 CSS 变量覆盖，空值 = 默认）
 * ============================================================ */

const Colors = {
  ITEMS: [
    { key: 'clock',        labelKey: 'colors.clock',       cssVar: '--clock-color',         fallback: '#ffffff' },
    { key: 'date',         labelKey: 'colors.date',       cssVar: '--date-color',          fallback: '#ffffff' },
    { key: 'searchText',   labelKey: 'colors.searchText', cssVar: '--search-text',         fallback: '#ffffff' },
    { key: 'searchBorder', labelKey: 'colors.searchBorder', cssVar: '--search-border',       fallback: '#ffffff' },
    { key: 'sectionTitle', labelKey: 'colors.sectionTitle',   cssVar: '--section-title-color', fallback: '#9b9b9b' },
    { key: 'cardTitle',    labelKey: 'colors.cardTitle',   cssVar: '--card-title-color',    fallback: '#111827' },
    { key: 'cardUrl',      labelKey: 'colors.cardUrl',   cssVar: '--card-url-color',      fallback: '#9b9b9b' },
    { key: 'accent',       labelKey: 'colors.accent',     cssVar: '--accent',              fallback: '#8b5cf6' },
  ],

  hexToRgb(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
    if (!m) return null;
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255].join(', ');
  },

  apply() {
    if (!CONFIG.colors) CONFIG.colors = {};
    const root = document.documentElement;
    this.ITEMS.forEach(item => {
      const val = CONFIG.colors[item.key];
      if (val) {
        root.style.setProperty(item.cssVar, val);
        if (item.key === 'accent') {
          const rgb = this.hexToRgb(val);
          if (rgb) root.style.setProperty('--accent-rgb', rgb);
        }
      } else {
        root.style.removeProperty(item.cssVar);
        if (item.key === 'accent') root.style.removeProperty('--accent-rgb');
      }
    });
  },

  async set(key, val, debounce = false) {
    if (!CONFIG.colors) CONFIG.colors = {};
    CONFIG.colors[key] = val;
    this.apply();
    if (debounce) {
      ConfigStore.saveDebounced();
      return true;
    }
    return ConfigStore.save();
  },

  async resetAll() {
    CONFIG.colors = {};
    this.apply();
    return ConfigStore.save();
  }
};

/* ============================================================
 *  CustomCSS（自定义样式注入）
 * ============================================================ */

const CustomCSS = {
  STYLE_ID: 'custom-css-style',

  apply(cssText) {
    let el = document.getElementById(this.STYLE_ID);
    if (!el) {
      el = document.createElement('style');
      el.id = this.STYLE_ID;
      document.head.appendChild(el); // 最后注入，同优先级下覆盖默认样式
    }
    el.textContent = cssText || '';
  },

  async set(cssText) {
    CONFIG.customCSS = cssText;
    this.apply(cssText);
    return ConfigStore.save();
  }
};

/* ============================================================
 *  Advanced（高级：二级设置面板）
 * ============================================================ */

const Advanced = {
  isOpen: false,
  dirty: false,
  initialized: false,

  init() {
    this.initialized = true;
    this.buildSubpanel();
  },

  buildSubpanel() {
    const panel = document.createElement('aside');
    panel.id = 'settings-advanced-panel';
    panel.className = 'settings-panel settings-subpanel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-label', t('settings.advancedSettings'));
    panel.setAttribute('aria-hidden', 'true');
    panel.inert = true;
    const localeOptions = I18n.availableLocales().map((locale) =>
      '<option value="' + escapeHtml(locale.code) + '">' + escapeHtml(locale.name) + '</option>'
    ).join('');
    panel.innerHTML = i18nHtml(
      '<div class="settings-panel-inner">' +
        '<div class="settings-subpanel-header">' +
          '<button type="button" class="settings-subpanel-back" id="advanced-back-btn" aria-label="{{common.back}}">' +
          '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M15 18l-6-6 6-6"/></svg></button>' +
          '<span class="settings-subpanel-title">{{settings.advanced}}</span>' +
        '</div>' +
        '<label class="settings-label" for="language-select" style="margin-top:4px;">{{advanced.language}}</label>' +
        '<select class="settings-input" id="language-select" aria-label="{{advanced.language}}">' +
          '<option value="auto">{{advanced.languageAuto}}</option>' + localeOptions +
        '</select>' +
        '<p class="settings-subpanel-hint" style="margin:6px 0 0;">{{advanced.languageHint}}</p>' +
        '<div class="settings-label" style="margin-top:16px;">{{advanced.sectionOrder}}</div>' +
        '<div class="settings-engine-list settings-order-list" id="section-order-list"></div>' +
        '<p class="settings-subpanel-hint" style="margin:6px 0 0;">{{advanced.sectionOrderHint}}</p>' +
        '<label class="settings-label" for="custom-css-input" style="margin-top:16px;">{{advanced.customCSS}}</label>' +
        '<textarea class="settings-input settings-css-editor" id="custom-css-input" spellcheck="false" placeholder="{{advanced.cssPlaceholder}}"></textarea>' +
        '<div class="settings-input-wrap">' +
          '<button type="button" class="settings-btn" id="custom-css-apply">{{common.applyAndSave}}</button>' +
          '<button type="button" class="settings-btn settings-btn-secondary" id="custom-css-clear">{{common.clear}}</button>' +
        '</div>' +
        '<p class="settings-subpanel-hint">{{advanced.cssHint}}</p>' +
      '</div>'
    );
    document.body.appendChild(panel);
    const languageSelect = document.getElementById('language-select');
    languageSelect.value = CONFIG.language || 'auto';
    languageSelect.addEventListener('change', async () => {
      const previous = CONFIG.language || 'auto';
      CONFIG.language = languageSelect.value;
      await App.applyLanguage();
      const ok = await ConfigStore.save();
      if (!ok) {
        CONFIG.language = previous;
        languageSelect.value = previous;
        await App.applyLanguage();
      }
    });
    this.renderSectionOrder();

    const input = document.getElementById('custom-css-input');
    input.value = CONFIG.customCSS || '';
    input.setAttribute('aria-label', t('advanced.customCSS'));
    input.addEventListener('input', () => { this.dirty = input.value !== (CONFIG.customCSS || ''); });

    document.getElementById('advanced-back-btn').addEventListener('click', () => this.close());

    document.getElementById('custom-css-apply').addEventListener('click', async (e) => {
      const ok = await CustomCSS.set(input.value);
      const btn = e.currentTarget;
      this.dirty = !ok && input.value !== (CONFIG.customCSS || '');
      if (ok) this.dirty = false;
      btn.textContent = ok ? t('common.applied') : t('common.saveFailed');
      setTimeout(() => { btn.textContent = t('common.applyAndSave'); }, 1200);
    });

    document.getElementById('custom-css-clear').addEventListener('click', async () => {
      if (!input.value) return;
      input.value = '';
      const ok = await CustomCSS.set('');
      if (ok) this.dirty = false;
    });
  },

  refreshLocale() {
    const oldPanel = document.getElementById('settings-advanced-panel');
    if (!oldPanel) return;
    const wasOpen = this.isOpen;
    const draft = document.getElementById('custom-css-input')?.value || '';
    const languageHadFocus = document.activeElement && document.activeElement.id === 'language-select';
    this.isOpen = false;
    oldPanel.remove();
    this.buildSubpanel();
    const input = document.getElementById('custom-css-input');
    if (this.dirty) input.value = draft;
    if (wasOpen) {
      this.open();
      if (languageHadFocus) requestAnimationFrame(() => document.getElementById('language-select')?.focus({ preventScroll: true }));
    }
  },

  /* ---------- 板块排列（拖拽排序） ---------- */

  renderSectionOrder() {
    const list = document.getElementById('section-order-list');
    if (!list) return;
    const order = Settings.currentSectionOrder();
    list.innerHTML = order.map((k, i) => {
      const def = Settings.SECTION_DEFS.find(d => d.key === k);
      return '<div class="settings-engine-item" data-idx="' + i + '" data-key="' + k + '">' +
        '<span class="settings-engine-name">' + escapeHtml(t(def.labelKey)) + '</span></div>';
    }).join('');
    this._initOrderDragAndDrop(list);
  },

  _initOrderDragAndDrop(listContainer) {
    const self = this;
    let draggedItem = null;
    let draggedIdx = -1;

    const clearHighlights = () => {
      listContainer.querySelectorAll('.drag-over').forEach(el => el.classList.remove('drag-over'));
      listContainer.querySelectorAll('.drag-over-bottom').forEach(el => el.classList.remove('drag-over-bottom'));
    };

    listContainer.querySelectorAll('.settings-engine-item').forEach(item => {
      item.setAttribute('draggable', 'true');

      item.addEventListener('dragstart', (e) => {
        draggedItem = item;
        draggedIdx = parseInt(item.dataset.idx);
        item.classList.add('dragging');
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', String(draggedIdx));
      });

      item.addEventListener('dragend', () => {
        item.classList.remove('dragging');
        draggedItem = null;
        draggedIdx = -1;
        clearHighlights();
      });

      item.addEventListener('dragover', (e) => {
        e.preventDefault();
        if (!draggedItem || draggedItem === item) return;
        const rect = item.getBoundingClientRect();
        const after = (e.clientY - rect.top) > rect.height / 2;
        item.classList.toggle('drag-over', !after);
        item.classList.toggle('drag-over-bottom', after);
      });

      item.addEventListener('dragleave', () => {
        item.classList.remove('drag-over');
        item.classList.remove('drag-over-bottom');
      });

      item.addEventListener('drop', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!draggedItem || draggedItem === item) return;
        const targetIdx = parseInt(item.dataset.idx);
        const rect = item.getBoundingClientRect();
        const after = (e.clientY - rect.top) > rect.height / 2;
        clearHighlights();
        self._moveSection(draggedIdx, targetIdx, after);
      });
    });
  },

  async _moveSection(fromIdx, toIdx, after) {
    if (fromIdx === toIdx) return;
    const order = Settings.currentSectionOrder();
    if (fromIdx < 0 || fromIdx >= order.length) return;

    const moved = order.splice(fromIdx, 1)[0];
    let insertIdx = toIdx;
    if (toIdx > fromIdx) insertIdx = toIdx - 1;
    if (after) insertIdx += 1;
    insertIdx = Math.max(0, Math.min(insertIdx, order.length));
    order.splice(insertIdx, 0, moved);

    CONFIG.sectionOrder = order;
    await ConfigStore.save();
    Settings.buildPanel();      // 主面板实时应用新顺序
    this.renderSectionOrder();  // 重渲染列表（更新 data-idx）
  },

  open() {
    this.isOpen = true;
    this.renderSectionOrder();
    const panel = document.getElementById('settings-advanced-panel');
    const mainPanel = document.getElementById('settings-panel');
    mainPanel.inert = true;
    panel.inert = false;
    panel.setAttribute('aria-hidden', 'false');
    panel.classList.add('open');
    const input = document.getElementById('custom-css-input');
    document.getElementById('language-select').value = CONFIG.language || 'auto';
    if (!this.dirty) input.value = CONFIG.customCSS || '';
    requestAnimationFrame(() => document.getElementById('advanced-back-btn').focus({ preventScroll: true }));
  },

  close() {
    const wasOpen = this.isOpen;
    this.isOpen = false;
    const panel = document.getElementById('settings-advanced-panel');
    if (panel) {
      panel.classList.remove('open');
      panel.setAttribute('aria-hidden', 'true');
      panel.inert = true;
    }
    if (wasOpen && Settings.isOpen) {
      const mainPanel = document.getElementById('settings-panel');
      mainPanel.inert = false;
      const entry = document.getElementById('advanced-css-entry');
      if (entry) entry.focus({ preventScroll: true });
    }
  }

};

/* ============================================================
 *  Background & Image Helpers
 * ============================================================ */

const VideoStore = {
  DB_NAME: 'lemon_newtab_media',
  STORE_NAME: 'wallpapers',
  KEY: 'active',
  _dbPromise: null,

  open() {
    if (this._dbPromise) return this._dbPromise;
    this._dbPromise = new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(localizedError('errors.videoStorageUnsupported'));
        return;
      }
      const request = indexedDB.open(this.DB_NAME, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(this.STORE_NAME)) db.createObjectStore(this.STORE_NAME, { keyPath: 'id' });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || localizedError('errors.videoStorageOpen'));
      request.onblocked = () => reject(localizedError('errors.videoStorageBlocked'));
    }).catch((error) => {
      this._dbPromise = null;
      throw error;
    });
    return this._dbPromise;
  },

  async put(file) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(this.STORE_NAME, 'readwrite');
      tx.objectStore(this.STORE_NAME).put({
        id: this.KEY,
        blob: file,
        name: file.name || 'wallpaper.mp4',
        type: file.type || 'video/mp4',
        updatedAt: Date.now()
      });
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error || localizedError('errors.videoWrite'));
      tx.onabort = () => reject(tx.error || localizedError('errors.videoWriteAborted'));
    });
  },

  async get() {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(this.STORE_NAME, 'readonly');
      const request = tx.objectStore(this.STORE_NAME).get(this.KEY);
      request.onsuccess = () => resolve(request.result || null);
      request.onerror = () => reject(request.error || localizedError('errors.videoRead'));
    });
  },

  async clear() {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(this.STORE_NAME, 'readwrite');
      tx.objectStore(this.STORE_NAME).delete(this.KEY);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error || localizedError('errors.videoClear'));
      tx.onabort = () => reject(tx.error || localizedError('errors.videoClearAborted'));
    });
  }
};

const Background = {
  LOCAL_BG: 'pumpkin-8384698_960_720.jpg',
  _requestId: 0,
  _imageRequestId: 0,
  _objectUrl: '',
  _eventsBound: false,
  _motionQuery: null,

  activeUrl() {
    return (CONFIG.bingDaily && CONFIG.bingImage) ? CONFIG.bingImage : CONFIG.backgroundImage;
  },

  activeVideo() {
    return (!CONFIG.bingDaily && CONFIG.backgroundMode === 'video') ? CONFIG.backgroundVideo : '';
  },

  cssValue(url) {
    return 'url(' + JSON.stringify(url) + ')';
  },

  _video() {
    return document.getElementById('background-video');
  },

  _bindVideoEvents() {
    if (this._eventsBound) return;
    const video = this._video();
    if (!video) return;
    this._eventsBound = true;
    video.addEventListener('error', () => {
      if (!video.getAttribute('src')) return;
      console.warn('视频背景播放失败，已回退到静态背景');
      this.hideVideo();
    });
    document.addEventListener('visibilitychange', () => this._syncPlayback());
    if (window.matchMedia) {
      this._motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
      const onChange = () => this._syncPlayback();
      if (this._motionQuery.addEventListener) this._motionQuery.addEventListener('change', onChange);
      else if (this._motionQuery.addListener) this._motionQuery.addListener(onChange);
    }
  },

  _syncPlayback() {
    const video = this._video();
    if (!video || !video.getAttribute('src') || !document.body.classList.contains('has-video-background')) return;
    const reduceMotion = this._motionQuery && this._motionQuery.matches;
    if (document.hidden || reduceMotion) {
      video.pause();
    } else {
      const playing = video.play();
      if (playing && typeof playing.catch === 'function') {
        playing.catch((error) => {
          if (error && error.name !== 'AbortError') console.warn('视频自动播放未启动:', error);
        });
      }
    }
  },

  hideVideo() {
    this._requestId += 1;
    const video = this._video();
    document.body.classList.remove('has-video-background');
    if (video) {
      video.pause();
      video.removeAttribute('src');
      video.removeAttribute('poster');
      video.load();
    }
    if (this._objectUrl) {
      URL.revokeObjectURL(this._objectUrl);
      this._objectUrl = '';
    }
  },

  show(url) {
    this.hideVideo();
    this._requestId += 1;
    this._imageRequestId += 1;
    document.body.style.setProperty('--bg-image', this.cssValue(url || this.LOCAL_BG));
  },

  async showVideo(url) {
    const safe = sanitizeVideoSource(url);
    if (!safe) throw localizedError('notice.invalidMp4Url');
    this._bindVideoEvents();
    const video = this._video();
    if (!video) throw localizedError('errors.videoBackgroundUnsupported');

    const requestId = ++this._requestId;
    let source = safe;
    let objectUrl = '';
    if (safe === LOCAL_VIDEO_SOURCE) {
      const record = await VideoStore.get();
      if (!record || !record.blob) throw localizedError('errors.localVideoMissing');
      objectUrl = URL.createObjectURL(record.blob);
      source = objectUrl;
    }
    if (requestId !== this._requestId) {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      return false;
    }

    if (this._objectUrl) URL.revokeObjectURL(this._objectUrl);
    this._objectUrl = objectUrl;
    const poster = sanitizeImageSource(this.activeUrl(), true);
    if (poster) video.poster = poster;

    try {
      await new Promise((resolve, reject) => {
        let settled = false;
        const cleanup = () => {
          clearTimeout(timer);
          video.removeEventListener('loadedmetadata', onLoaded);
          video.removeEventListener('error', onError);
        };
        const finish = (callback, value) => {
          if (settled) return;
          settled = true;
          cleanup();
          callback(value);
        };
        const onLoaded = () => finish(resolve);
        const onError = () => finish(reject, localizedError('errors.videoLoad'));
        const timer = setTimeout(() => finish(reject, localizedError('errors.videoTimeout')), 20000);
        video.addEventListener('loadedmetadata', onLoaded);
        video.addEventListener('error', onError);
        video.src = source;
        video.load();
      });
      if (requestId !== this._requestId) return false;
      document.body.classList.add('has-video-background');
      this._syncPlayback();
      return true;
    } catch (error) {
      if (requestId === this._requestId) this.hideVideo();
      throw error;
    }
  },

  async applyActive() {
    return this.init();
  },

  async init() {
    this._bindVideoEvents();
    let urlBg = sanitizeImageSource(this.activeUrl(), true) || this.LOCAL_BG;
    const cachedBase64 = CONFIG._bgBase64;
    const cachedUrl = CONFIG._bgCachedUrl;
    const isDefaultUrl = urlBg === this.LOCAL_BG || urlBg.indexOf('pumpkin-8384698') !== -1;

    if (urlBg.startsWith('data:')) {
      this.show(urlBg);
    } else if (cachedBase64 && cachedUrl === urlBg) {
      this.show(cachedBase64);
    } else if (isDefaultUrl) {
      this.show(this.LOCAL_BG);
    } else {
      this.show(this.LOCAL_BG);
      const imageRequestId = this._imageRequestId;
      const img = new Image();
      img.onload = () => {
        if (this._imageRequestId === imageRequestId && this.activeUrl() === urlBg) {
          document.body.style.setProperty('--bg-image', this.cssValue(urlBg));
        }
      };
      img.onerror = () => console.warn('Background load failed:', urlBg);
      img.src = urlBg;
      cacheUrlToBase64(urlBg);
    }

    const videoUrl = this.activeVideo();
    if (videoUrl) {
      try {
        await this.showVideo(videoUrl);
      } catch (error) {
        this.hideVideo();
        console.warn('动态壁纸初始化失败，已使用静态背景:', error);
      }
    } else {
      this.hideVideo();
    }
  },

  async setUserImage(url) {
    const safe = sanitizeImageSource(url, true);
    if (!safe) throw localizedError('notice.invalidImageUrl');
    const changed = safe !== CONFIG.backgroundImage;
    CONFIG.backgroundImage = safe;
    CONFIG.backgroundMode = 'image';
    if (changed) await ConfigStore.clearBgCache();
    await this.applyActive();
    const ok = await ConfigStore.save();
    if (ok && !CONFIG.bingDaily && !safe.startsWith('data:')) {
      setTimeout(() => cacheUrlToBase64(safe), 0);
    }
    return ok;
  },

  async setVideo(url, name = '') {
    const safe = sanitizeVideoSource(url);
    if (!safe) throw localizedError('notice.invalidMp4Url');
    const previous = {
      mode: CONFIG.backgroundMode,
      video: CONFIG.backgroundVideo,
      name: CONFIG.videoName
    };
    try {
      const shown = await this.showVideo(safe);
      if (!shown) throw localizedError('errors.backgroundRequestUpdated');
      CONFIG.backgroundMode = 'video';
      CONFIG.backgroundVideo = safe;
      CONFIG.videoName = typeof name === 'string' ? name.trim().slice(0, 200) : '';
      const ok = await ConfigStore.save();
      if (!ok) throw localizedError('errors.videoConfigSave');
      return true;
    } catch (error) {
      CONFIG.backgroundMode = previous.mode;
      CONFIG.backgroundVideo = previous.video;
      CONFIG.videoName = previous.name;
      await this.applyActive();
      throw error;
    }
  }
};

function loadImage(src, timeout = 15000) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    let settled = false;
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      callback(value);
    };
    const timer = setTimeout(() => finish(reject, localizedError('errors.imageTimeout')), timeout);
    img.onload = () => finish(resolve, img);
    img.onerror = () => finish(reject, localizedError('errors.imageLoad'));
    img.src = src;
  });
}

function imageToDataUrl(img, maxEdge = 1920, quality = 0.86) {
  const naturalWidth = img.naturalWidth;
  const naturalHeight = img.naturalHeight;
  if (!naturalWidth || !naturalHeight) throw localizedError('errors.imageDimensions');
  const scale = Math.min(1, maxEdge / Math.max(naturalWidth, naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(naturalHeight * scale));
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/webp', quality);
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(localizedError('errors.fileRead'));
    reader.readAsDataURL(file);
  });
}

async function prepareLocalImage(file) {
  const source = await readFileAsDataUrl(file);
  const img = await loadImage(source);
  // 限制超长边，避免原图 Base64 占满扩展存储。
  return imageToDataUrl(img, 2560, 0.9);
}

function cacheUrlToBase64(url) {
  if (!url || url.startsWith('data:') || url.indexOf('pumpkin-8384698') !== -1) return;
  if (_bgCacheAttempted.has(url)) return;
  _bgCacheAttempted.add(url);

  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = function() {
    try {
      const dataUrl = imageToDataUrl(img, 1920, 0.86);
      ConfigStore.saveBgBase64(url, dataUrl);
    } catch (e) {
      console.warn('Base64 cache failed:', e);
    }
  };
  img.onerror = function() {
    // 无 CORS 的远程图片仍可直接显示，只是不生成离线缓存。
    console.warn('Base64 cache download failed:', url);
  };
  img.src = url;
}

/* ============================================================
 *  Shortcuts（键盘快捷键）
 * ============================================================ */

const Shortcuts = {
  init() {
    document.addEventListener('keydown', (e) => {
      // Ctrl/Cmd + K：打开 / 关闭设置面板
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        Settings.isOpen ? Settings.close() : Settings.open();
        return;
      }

      // /：聚焦搜索框（不在输入框中、设置面板未打开时）
      if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !Settings.isOpen) {
        const t = e.target;
        const isEditable = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
        if (isEditable) return;
        e.preventDefault();
        const input = document.getElementById('search-input');
        if (input) input.focus();
      }
    });
  }
};

/* ============================================================
 *  BingWallpaper（Bing 每日壁纸）
 * ============================================================
 *  接口：https://www.bing.com/HPImageArchive.aspx（无需密钥）
 *  注意：接口不返回 CORS 头，纯网页环境无法直接 fetch；
 *        扩展环境通过 optional_host_permissions 授权后不受限。
 *  图片本身带 Access-Control-Allow-Origin: *，base64 缓存可用。
 * ============================================================ */

const BingWallpaper = {
  API: 'https://www.bing.com/HPImageArchive.aspx?format=js&idx=0&n=1&mkt=zh-CN',
  ORIGIN: 'https://www.bing.com/',
  RES: '_1920x1080.jpg',

  _today() {
    const d = new Date();
    return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
  },

  hasPermission() {
    return new Promise((resolve) => {
      if (typeof chrome === 'undefined' || !chrome.permissions) { resolve(null); return; }
      chrome.permissions.contains({ origins: [this.ORIGIN] }, (granted) => resolve(!!granted));
    });
  },

  requestPermission() {
    return new Promise((resolve) => {
      if (typeof chrome === 'undefined' || !chrome.permissions) { resolve(null); return; }
      chrome.permissions.request({ origins: [this.ORIGIN] }, (granted) => resolve(!!granted));
    });
  },

  async fetchTodayUrl() {
    const resp = await fetch(this.API);
    if (!resp.ok) throw new Error('HTTP ' + resp.status);
    const data = await resp.json();
    const img = data && data.images && data.images[0];
    const base = img && (img.urlbase || (img.url || '').replace(/_\d+x\d+\.jpg.*$/, ''));
    if (!base) throw localizedError('errors.apiFormat');
    const url = sanitizeUrl('https://www.bing.com' + base + this.RES);
    if (!url) throw localizedError('errors.wallpaperUrl');
    return url;
  },

  async applyUrl(url) {
    const safe = sanitizeUrl(url);
    if (!safe) throw localizedError('errors.wallpaperUrl');
    CONFIG.bingImage = safe;
    CONFIG.bingDate = this._today();
    await ConfigStore.clearBgCache();
    Background.show(safe);
    const ok = await ConfigStore.save();
    if (ok) setTimeout(() => cacheUrlToBase64(safe), 0);
    return ok;
  },

  async enable() {
    const url = await this.fetchTodayUrl();
    return this.applyUrl(url);
  },

  async maybeUpdate() {
    if (!CONFIG.bingDaily || CONFIG.bingDate === this._today()) return;
    const granted = await this.hasPermission();
    if (granted === false) {
      console.warn('Bing 每日壁纸：未授权访问 bing.com，跳过更新');
      return;
    }
    try {
      const url = await this.fetchTodayUrl();
      if (url !== CONFIG.bingImage) {
        await this.applyUrl(url);
      } else {
        CONFIG.bingDate = this._today();
        await ConfigStore.save();
      }
    } catch (e) {
      console.warn('Bing 每日壁纸更新失败，保留当前背景:', e);
    }
  }
};

/* ============================================================
 *  App
 * ============================================================ */

const App = {
  _languageRequestId: 0,

  _findSection(ref) {
    return CONFIG.sections.find(s => s.id === ref) || CONFIG.sections.find(s => s.title === ref);
  },

  async addEngine(engine) {
    const name = engine && typeof engine.name === 'string' ? engine.name.trim() : '';
    const base = normalizeUserUrl(engine && engine.base);
    if (!name || !base) {
      notify(t('notice.engineValid'), 'error');
      return false;
    }
    if (CONFIG.engines.some(e => e.name.toLowerCase() === name.toLowerCase())) {
      notify(t('notice.engineDuplicate'), 'error');
      return false;
    }
    CONFIG.engines.push({ id: createId('engine'), name, base });
    Search.renderDropdown();
    return ConfigStore.save();
  },

  async addSection(section) {
    try {
      const normalized = normalizeConfig({ sections: [section] }, true).sections[0];
      CONFIG.sections.push(normalized);
      Renderer.renderSections();
      return ConfigStore.save();
    } catch (e) {
      notify(errorMessage(e), 'error');
      return false;
    }
  },

  async addCard(sectionRef, card) {
    const section = this._findSection(sectionRef);
    if (!section) return false;
    try {
      const normalized = normalizeConfig({ sections: [{ title: t('nav.temporarySection'), items: [card] }] }, true).sections[0].items[0];
      section.items.push(normalized);
      Renderer.renderSections();
      return ConfigStore.save();
    } catch (e) {
      notify(errorMessage(e), 'error');
      return false;
    }
  },

  async editCard(sectionIdx, cardIdx, card) {
    const section = CONFIG.sections[sectionIdx];
    if (!section || !section.items[cardIdx]) return false;
    try {
      const normalized = normalizeConfig({ sections: [{ title: t('nav.temporarySection'), items: [card] }] }, true).sections[0].items[0];
      normalized.id = section.items[cardIdx].id;
      section.items[cardIdx] = normalized;
      Renderer.renderSections();
      return ConfigStore.save();
    } catch (e) {
      notify(errorMessage(e), 'error');
      return false;
    }
  },

  async removeSection(ref) {
    const section = this._findSection(ref);
    if (!section) return false;
    CONFIG.sections = CONFIG.sections.filter(s => s !== section);
    Renderer.renderSections();
    return ConfigStore.save();
  },

  setTheme(themeName) {
    return Theme.set(themeName);
  },

  syncLayout() {
    const root = document.documentElement;
    const L = CONFIG.layout;
    root.style.setProperty('--spacing-page-top', L.pageTop);
    root.style.setProperty('--spacing-clock-date', L.clockToDate);
    root.style.setProperty('--spacing-date-search', L.dateToSearch);
    root.style.setProperty('--spacing-search-nav', L.searchToNav);
    root.style.setProperty('--spacing-section-title', L.sectionTitleTop);
    root.style.setProperty('--spacing-section-list', L.titleToCards);
    root.style.setProperty('--spacing-card', L.cardGap);
    root.style.setProperty('--card-width', CONFIG.cardLayout.width);
    root.style.setProperty('--card-height', CONFIG.cardLayout.height);
  },

  syncEffects() {
    const root = document.documentElement;
    const E = CONFIG.effects;
    root.style.setProperty('--bg-frost-opacity', String(E.bgFrostOpacity));
    root.style.setProperty('--search-frost-opacity', String(E.searchFrostOpacity));
    root.style.setProperty('--dropdown-opacity', String(E.dropdownOpacity));
    root.style.setProperty('--card-opacity', String(E.cardOpacity));
    root.style.setProperty('--card-text-opacity', String(E.cardTextOpacity));
    root.style.setProperty('--bg-frost-blur', E.bgFrostBlur);
    root.style.setProperty('--search-frost-blur', E.searchFrostBlur);
  },

  updateLayout(key, value) {
    if (CONFIG.layout[key] === undefined) return;
    CONFIG.layout[key] = value;
    this.syncLayout();
    ConfigStore.saveDebounced();
  },

  updateCardLayout(key, value) {
    if (!CONFIG.cardLayout || CONFIG.cardLayout[key] === undefined) return false;
    try {
      const normalized = normalizeConfig({ cardLayout: { [key]: value } }, true);
      CONFIG.cardLayout[key] = normalized.cardLayout[key];
      this.syncLayout();
      Renderer.renderSections();
      ConfigStore.saveDebounced();
      return true;
    } catch (e) {
      notify(errorMessage(e), 'error');
      return false;
    }
  },

  exportConfig() {
    const exported = getPublicConfig(CONFIG);
    // 本地 MP4 的二进制数据不属于 JSON 配置，导出时回退为静态背景。
    if (exported.backgroundVideo === LOCAL_VIDEO_SOURCE) {
      exported.backgroundVideo = '';
      exported.videoName = '';
      exported.backgroundMode = 'image';
    }
    return JSON.stringify(exported, null, 2);
  },

  async importBookmarks(htmlContent) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(htmlContent, 'text/html');

    // 根容器名称列表（会被跳过，只解析其子内容）
    const ROOT_CONTAINERS = ['书签栏', '收藏夹栏', 'Bookmarks', 'Bookmarks Bar', 'Favorites Bar'];

    // 递归解析 DL 结构
    const parseDL = (dlElement, parentTitle, depth) => {
      const sections = [];
      let currentSection = null;
      const children = Array.from(dlElement.children);

      for (let i = 0; i < children.length; i++) {
        const child = children[i];
        if (child.tagName !== 'DT') continue;

        const h3 = child.querySelector(':scope > H3');
        const a = child.querySelector(':scope > A');
        const nestedDL = child.querySelector(':scope > DL');

        if (h3) {
          // 这是一个分组标题
          const title = h3.textContent.trim();
          if (!title) continue;

          const isRootContainer = ROOT_CONTAINERS.includes(title);

          if (nestedDL) {
            // 有嵌套内容，递归解析
            const nestedSections = parseDL(nestedDL, title, depth + 1);

            if (isRootContainer) {
              // 根容器（书签栏/收藏夹栏等）：直接添加子分组，不把自己当作分组
              sections.push(...nestedSections);
            } else if (depth === 0) {
              // 根级别但不是已知根容器：当作实际分组处理
              currentSection = { title, items: [] };
              nestedSections.forEach(ns => {
                currentSection.items.push(...ns.items);
              });
              if (currentSection.items.length > 0) {
                sections.push(currentSection);
              }
            } else {
              // 非根级别：这是一个实际分组
              currentSection = { title, items: [] };
              nestedSections.forEach(ns => {
                currentSection.items.push(...ns.items);
              });
              // 也包含直接在这个 DT 下的 A 标签（但通常 A 在 DL 里）
              if (currentSection.items.length > 0) {
                sections.push(currentSection);
              }
            }
          } else {
            // 空分组，跳过
          }
        } else if (a) {
          // 这是一个书签
          const title = a.textContent.trim();
          const url = a.getAttribute('HREF');
          const icon = a.getAttribute('ICON');
          if (!title || !url) continue;

          // 提取 domain
          let domain = '';
          try {
            const urlObj = new URL(url);
            domain = urlObj.hostname;
          } catch (e) {
            domain = url.replace(/^https?:\/\//, '').split('/')[0];
          }

          const card = {
            title,
            url,
            domain,
            logo: icon || '',
            scale: 1,
            style: icon ? 'image' : 'text'
          };

          if (currentSection) {
            currentSection.items.push(card);
          } else {
            // 如果没有当前分组，创建一个默认分组
            const defaultTitle = ROOT_CONTAINERS.includes(parentTitle) ? t('nav.ungrouped') : (parentTitle || t('nav.ungrouped'));
            if (sections.length === 0 || sections[sections.length - 1].title !== defaultTitle) {
              sections.push({ title: defaultTitle, items: [] });
            }
            sections[sections.length - 1].items.push(card);
          }
        }
      }

      return sections;
    };

    // 找到根 DL
    const rootDL = doc.querySelector('DL');
    if (!rootDL) {
      throw localizedError('errors.bookmarksParse');
    }

    const importedSections = parseDL(rootDL, t('nav.importedBookmarks'), 0);

    // 过滤掉空分组
    const validSections = importedSections.filter(s => s.items.length > 0);
    if (validSections.length === 0) {
      throw localizedError('errors.bookmarksEmpty');
    }

    // 导入前清理已存在的根容器分组（避免旧数据干扰）
    CONFIG.sections = CONFIG.sections.filter(s => !ROOT_CONTAINERS.includes(s.title));

    // 合并到现有配置中（避免重复标题）
    validSections.forEach(newSection => {
      const existing = CONFIG.sections.find(s => s.title === newSection.title);
      if (existing) {
        // 如果分组已存在，追加卡片（去重）
        newSection.items.forEach(card => {
          const dup = existing.items.find(i => i.url === card.url);
          if (!dup) existing.items.push(card);
        });
      } else {
        CONFIG.sections.push(newSection);
      }
    });

    CONFIG.sections = normalizeConfig({ sections: CONFIG.sections }, false).sections;
    Renderer.renderSections();
    return ConfigStore.save();
  },

  async applyLanguage() {
    const requestId = ++this._languageRequestId;
    const preference = CONFIG.language || 'auto';
    const result = await I18n.loadLocaleFor(preference);
    if (requestId !== this._languageRequestId) return false;
    // Use English if a local pack is unavailable. The saved config still keeps its preference.
    I18n.setLanguage(result.fallback ? result.locale : preference);
    I18n.apply(document);
    Clock.currentDateKey = '';
    Clock.update();
    Search.refresh();
    Renderer.renderSections();
    if (Settings.initialized) Settings.buildPanel();
    if (Advanced.initialized) Advanced.refreshLocale();
    return true;
  },

  async applyCurrentConfig() {
    await this.applyLanguage();
    this.syncLayout();
    this.syncEffects();
    CustomCSS.apply(CONFIG.customCSS || '');
    Colors.apply();
    Theme.apply(CONFIG.theme);
    Search.refresh();
    Renderer.renderSections();
    document.body.classList.toggle('no-bg-blur', !CONFIG.bgBlur);
    void Background.init().catch(error => console.warn('背景初始化失败:', error));
  },

  async importConfig(json) {
    let data;
    try { data = JSON.parse(json); } catch (error) { throw localizedError('errors.jsonParse'); }
    // 先完整校验候选配置，验证通过前不修改运行中的 CONFIG。
    const candidate = normalizeConfig(data, true);
    const previous = CONFIG;
    CONFIG = candidate;
    try {
      await ConfigStore.clearBgCache();
      await this.applyCurrentConfig();
      const ok = await ConfigStore.save();
      if (!ok) throw localizedError('errors.configStorage');
      return true;
    } catch (e) {
      CONFIG = previous;
      await this.applyCurrentConfig();
      throw e;
    }
  },

  async toggleCardStyle(sectionRef, cardRef) {
    const section = this._findSection(sectionRef);
    if (!section) return false;
    const card = section.items.find(i => i.id === cardRef) || section.items.find(i => i.title === cardRef);
    if (!card) return false;
    card.style = card.style === 'text' ? 'image' : 'text';
    Renderer.renderSections();
    return ConfigStore.save();
  },

  async setCardStyle(sectionRef, cardRef, style) {
    const section = this._findSection(sectionRef);
    if (!section) return false;
    const card = section.items.find(i => i.id === cardRef) || section.items.find(i => i.title === cardRef);
    if (!card) return false;
    card.style = style === 'text' ? 'text' : 'image';
    Renderer.renderSections();
    return ConfigStore.save();
  },

  async setSectionStyle(sectionRef, style) {
    const section = this._findSection(sectionRef);
    if (!section) return false;
    section.items.forEach(item => { item.style = style === 'text' ? 'text' : 'image'; });
    Renderer.renderSections();
    return ConfigStore.save();
  },

  async init() {
    // English is the error-message fallback and is loaded before storage parsing.
    await I18n.loadLocale('en');
    const needsSave = await ConfigStore.load();
    let legacyBingMigrated = false;
    if (CONFIG.bingDaily && !CONFIG.bingImage && CONFIG.backgroundImage.indexOf('bing.com') !== -1) {
      CONFIG.bingImage = CONFIG.backgroundImage;
      CONFIG.backgroundImage = DEFAULT_CONFIG.backgroundImage;
      legacyBingMigrated = true;
    }

    await this.applyLanguage();
    this.syncLayout();
    this.syncEffects();
    CustomCSS.apply(CONFIG.customCSS || '');
    Colors.apply();
    // Do not block the first render on a remote image or a local video decode.
    void Background.init().catch(error => console.warn('背景初始化失败:', error));
    document.body.classList.toggle('no-bg-blur', !CONFIG.bgBlur);
    Theme.init();
    Clock.init();
    Search.init();
    Renderer.init();
    Settings.init();
    Advanced.init();
    Shortcuts.init();
    window.addEventListener('languagechange', () => {
      if ((CONFIG.language || 'auto') === 'auto') this.applyLanguage().catch(error => console.warn('语言切换失败:', error));
    });

    document.addEventListener('dragstart', () => document.body.classList.add('sort-dragging'), true);
    document.addEventListener('dragend', () => document.body.classList.remove('sort-dragging'), true);
    document.addEventListener('drop', () => document.body.classList.remove('sort-dragging'), true);

    // 仅在旧配置迁移或结构升级时写入，普通新标签页启动不再全量保存。
    if (needsSave || legacyBingMigrated) await ConfigStore.save();
    BingWallpaper.maybeUpdate().catch(e => console.warn('Bing 每日壁纸检查失败:', e));
  }
};

document.addEventListener('DOMContentLoaded', () => {
  App.init().catch(e => {
    console.error('App initialization failed:', e);
    notify(t('notice.pageInitFailed'), 'error');
  });
});
