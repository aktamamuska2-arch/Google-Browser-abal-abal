import {
  AngularNodeAppEngine,
  createNodeRequestHandler,
  isMainModule,
  writeResponseToNodeResponse,
} from '@angular/ssr/node';
import express, {type Request, type Response} from 'express';
import dns from 'node:dns/promises';
import net from 'node:net';
import {join} from 'node:path';
import zlib from 'node:zlib';

const browserDistFolder = join(import.meta.dirname, '../browser');

const app = express();
const angularApp = new AngularNodeAppEngine();

app.use(express.urlencoded({extended: true, limit: '2mb'}));
app.use(express.json({limit: '2mb'}));

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const MAX_REDIRECTS = 5;
const FETCH_TIMEOUT_MS = 12000;
const MAX_RESPONSE_BYTES = 10 * 1024 * 1024;

// Simple in-memory LRU-like cache to prevent upstream 429 rate-limits on reloads/shared assets
interface CacheEntry {
  body: Buffer;
  gzipBody?: Buffer;
  contentType: string;
  finalUrl: string;
  status: number;
  expiresAt: number;
}
const proxyCache = new Map<string, CacheEntry>();
const MAX_CACHE_ENTRIES = 240;

// Short-TTL DNS validation cache (still checks every resolved IP against private/loopback rules)
const dnsOkCache = new Map<string, number>();
const DNS_CACHE_TTL_MS = 60_000;

function sendPossiblyGzipped(
  req: Request,
  res: Response,
  status: number,
  contentType: string,
  body: Buffer,
  preGzip?: Buffer,
  cacheControl = 'no-store',
): void {
  res.setHeader('Content-Type', contentType);
  res.setHeader('Cache-Control', cacheControl);
  const acceptEnc = String(req.headers['accept-encoding'] ?? '');
  if (acceptEnc.includes('gzip') && body.byteLength > 1024 && /text\/|javascript|json|xml|svg/i.test(contentType)) {
    const gz = preGzip ?? zlib.gzipSync(body, {level: 6});
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Vary', 'Accept-Encoding');
    res.status(status).send(gz);
    return;
  }
  res.status(status).send(body);
}

function getCached(key: string): CacheEntry | null {
  const entry = proxyCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    proxyCache.delete(key);
    return null;
  }
  return entry;
}

function setCached(key: string, entry: CacheEntry): void {
  if (proxyCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = proxyCache.keys().next().value;
    if (oldest) proxyCache.delete(oldest);
  }
  proxyCache.set(key, entry);
}

const AD_HOSTS = [
  'doubleclick.net',
  'googlesyndication.com',
  'googleadservices.com',
  'adservice.google.com',
  'googletagmanager.com',
  'google-analytics.com',
  'facebook.net',
  'taboola.com',
  'outbrain.com',
  'criteo.com',
  'pubmatic.com',
  'scorecardresearch.com',
  'adnxs.com',
];

function isBlockedIpv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0 && parts[2] === 2) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true;
  return false;
}

function isBlockedIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase();
  const ver = net.isIP(ip);
  if (ver === 4) {
    return isBlockedIpv4(ip);
  }
  if (ver === 6) {
    if (ip === '::' || ip === '::1') return true;
    if (ip.startsWith('fc') || ip.startsWith('fd')) return true;
    if (ip.startsWith('fe8') || ip.startsWith('fe9') || ip.startsWith('fea') || ip.startsWith('feb')) {
      return true;
    }
    if (ip.startsWith('ff')) return true;
    if (ip.startsWith('::ffff:')) {
      return isBlockedIpv4(ip.slice(7));
    }
    return false;
  }
  return true;
}

async function validateExternalUrl(rawUrl: string): Promise<URL> {
  if (!rawUrl || typeof rawUrl !== 'string' || rawUrl.length > 4096) {
    throw new Error('URL tidak valid.');
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Format URL tidak valid.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Hanya protokol HTTP dan HTTPS yang diizinkan.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Kredensial dalam URL tidak diizinkan.');
  }
  const hostname = parsed.hostname.toLowerCase();
  if (
    !hostname ||
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname === 'metadata.google.internal' ||
    hostname === 'metadata'
  ) {
    throw new Error('Host internal tidak diizinkan.');
  }
  if (net.isIP(hostname) !== 0) {
    if (isBlockedIp(hostname)) {
      throw new Error('Alamat IP privat atau lokal diblokir.');
    }
    return parsed;
  }
  const cachedExpiry = dnsOkCache.get(hostname);
  if (cachedExpiry && Date.now() < cachedExpiry) {
    return parsed;
  }
  let records: {address: string}[];
  try {
    records = await dns.lookup(hostname, {all: true});
  } catch {
    throw new Error(`Nama domain "${hostname}" tidak dapat ditemukan.`);
  }
  if (!records.length || records.some((r) => isBlockedIp(r.address))) {
    throw new Error('Alamat jaringan tujuan tidak diizinkan.');
  }
  if (dnsOkCache.size > 500) {
    const oldest = dnsOkCache.keys().next().value;
    if (oldest) dnsOkCache.delete(oldest);
  }
  dnsOkCache.set(hostname, Date.now() + DNS_CACHE_TTL_MS);
  return parsed;
}

async function fetchWithSafeRedirects(
  initialUrl: string,
  init: RequestInit = {},
): Promise<{response: globalThis.Response; finalUrl: string}> {
  let currentUrl = initialUrl;
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    const valid = await validateExternalUrl(currentUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const response = await fetch(valid.href, {
        ...init,
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': USER_AGENT,
          'Accept-Language': 'id-ID,id;q=0.9,en-US;q=0.8,en;q=0.7',
          ...(init.headers ?? {}),
        },
      });
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get('location');
        if (!location) {
          return {response, finalUrl: valid.href};
        }
        currentUrl = new URL(location, valid.href).href;
        continue;
      }
      return {response, finalUrl: valid.href};
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error('Terlalu banyak pengalihan (redirect).');
}

function isAdHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return AD_HOSTS.some((ad) => lower === ad || lower.endsWith('.' + ad));
}

function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    });
}

function stripTags(str: string): string {
  return decodeHtmlEntities(
    str
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim(),
  );
}

function escapeHtmlAttr(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function resolveAbsoluteUrl(raw: string, baseUrl: string): string | null {
  const decoded = decodeHtmlEntities(raw).trim();
  if (
    !decoded ||
    decoded.startsWith('#') ||
    decoded.startsWith('data:') ||
    decoded.startsWith('blob:') ||
    decoded.startsWith('javascript:') ||
    decoded.startsWith('mailto:') ||
    decoded.startsWith('tel:') ||
    decoded.startsWith('about:') ||
    decoded.startsWith('mw-data:')
  ) {
    return null;
  }
  try {
    const abs = new URL(decoded, baseUrl);
    if (abs.protocol !== 'http:' && abs.protocol !== 'https:') return null;
    return abs.href;
  } catch {
    return null;
  }
}

function rewriteCss(css: string, baseUrl: string): string {
  return css
    .replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (full, quote: string, target: string) => {
      const decoded = decodeHtmlEntities(target).trim();
      if (!decoded || decoded.startsWith('data:') || decoded.startsWith('#') || decoded.startsWith('blob:')) {
        return full;
      }
      const abs = resolveAbsoluteUrl(decoded, baseUrl);
      if (!abs) return full;
      return `url(${quote}${abs}${quote})`;
    })
    .replace(/@import\s+(['"])([^'"]+)\1/gi, (full, quote: string, target: string) => {
      const abs = resolveAbsoluteUrl(target, baseUrl);
      if (!abs) return full;
      return `@import ${quote}${abs}${quote}`;
    });
}

function buildBridgeScript(
  finalUrl: string,
  flags: {adblock: boolean; dark: boolean},
  proxyOrigin = '',
): string {
  const safeBase = JSON.stringify(finalUrl).replace(/</g, '\\u003c');
  const safeOrigin = JSON.stringify(proxyOrigin).replace(/</g, '\\u003c');
  const adblockJs = flags.adblock ? 'true' : 'false';
  const darkStyle = flags.dark
    ? `<style data-chrome-dark="1">
        html { filter: invert(0.9) hue-rotate(180deg) !important; background: #18181b !important; }
        img, video, picture, canvas, svg image { filter: invert(1) hue-rotate(180deg) !important; }
      </style>`
    : '';
  const adStyle = flags.adblock
    ? `<style data-chrome-adblock="1">
        ins.adsbygoogle, [id^="google_ads_"], [class*="ad-banner"], [class*="sponsored-ad"], .taboola, #taboola-below-article-thumbnails { display: none !important; }
      </style>`
    : '';

  return `${darkStyle}${adStyle}<script data-chrome-bridge="1">
(function() {
  var BASE_URL = ${safeBase};
  var PROXY_ORIGIN = ${safeOrigin};
  var ADBLOCK = ${adblockJs};
  var ORIGIN = '';
  try { ORIGIN = new URL(BASE_URL).origin; } catch (_) {}

  // 1. Safe in-memory storage shims for sandboxed opaque origin
  var createMemStore = function() {
    var data = Object.create(null);
    return {
      getItem: function(k) { return Object.prototype.hasOwnProperty.call(data, k) ? data[k] : null; },
      setItem: function(k, v) { data[k] = String(v); },
      removeItem: function(k) { delete data[k]; },
      clear: function() { data = Object.create(null); },
      key: function(i) { return Object.keys(data)[i] || null; },
      get length() { return Object.keys(data).length; }
    };
  };
  try { void window.localStorage.length; } catch (_) {
    try { Object.defineProperty(window, 'localStorage', { value: createMemStore(), configurable: true }); } catch (__) {}
  }
  try { void window.sessionStorage.length; } catch (_) {
    try { Object.defineProperty(window, 'sessionStorage', { value: createMemStore(), configurable: true }); } catch (__) {}
  }

  // 2. Safe document.cookie shim for opaque origin
  try { void document.cookie; } catch (_) {
    var cookieJar = '';
    try {
      Object.defineProperty(document, 'cookie', {
        get: function() { return cookieJar; },
        set: function(v) { cookieJar = String(v || '').split(';')[0]; },
        configurable: true
      });
    } catch (__) {}
  }

  // 3. Safe history.pushState / replaceState wrapper (prevents SecurityError in opaque origin without killing normal behavior)
  try {
    var origPush = window.history.pushState.bind(window.history);
    var origReplace = window.history.replaceState.bind(window.history);
    window.history.pushState = function() { try { return origPush.apply(window.history, arguments); } catch (_) {} };
    window.history.replaceState = function() { try { return origReplace.apply(window.history, arguments); } catch (_) {} };
  } catch (_) {}

  // 4. Safe navigator.serviceWorker stub
  try {
    if (!('serviceWorker' in navigator)) {
      Object.defineProperty(navigator, 'serviceWorker', {
        value: {
          register: function() { return Promise.resolve({ unregister: function() { return Promise.resolve(true); } }); },
          getRegistrations: function() { return Promise.resolve([]); },
          ready: new Promise(function() {})
        },
        configurable: true
      });
    }
  } catch (_) {}

  // 5. Resolve relative fetch calls against target site origin (do NOT swallow errors into fake 204 empty responses)
  function resolveTarget(raw) {
    if (!raw) return null;
    try {
      var s = String(raw).trim();
      if (s.indexOf('/api/proxy') !== -1) {
        var u = new URL(s, PROXY_ORIGIN || 'http://localhost');
        var inner = u.searchParams.get('url');
        if (inner) return inner;
      }
      var abs = new URL(s, BASE_URL);
      if (abs.protocol === 'http:' || abs.protocol === 'https:') return abs.href;
    } catch (_) {}
    return null;
  }

  try {
    if (window.fetch) {
      var origFetch = window.fetch.bind(window);
      window.fetch = function(input, init) {
        try {
          if (ADBLOCK && typeof input === 'string' && /doubleclick|googlesyndication|google-analytics|googletagmanager|taboola|outbrain/i.test(input)) {
            return Promise.resolve(new Response('', { status: 204 }));
          }
          if (typeof input === 'string' && !/^https?:\\/\\//i.test(input) && !input.startsWith('data:') && !input.startsWith('blob:')) {
            return origFetch(new URL(input, BASE_URL).href, init);
          }
        } catch (_) {}
        return origFetch(input, init);
      };
    }
  } catch (_) {}

  // 6. Auto-fallback via proxy ONLY if a direct <img> fails to load (hotlink/CORP)
  window.addEventListener('error', function(e) {
    var el = e.target;
    if (el && el.tagName === 'IMG' && PROXY_ORIGIN && !el.getAttribute('data-proxy-retried')) {
      var cur = el.getAttribute('src') || '';
      if (/^https?:\\/\\//i.test(cur) && cur.indexOf('/api/proxy') === -1) {
        el.setAttribute('data-proxy-retried', '1');
        el.src = PROXY_ORIGIN + '/api/proxy?url=' + encodeURIComponent(cur);
      }
    }
  }, true);

  // 7. Silence third-party unhandled promise rejections inside sandbox
  window.addEventListener('unhandledrejection', function(e) {
    if (e && e.preventDefault) e.preventDefault();
  });

  function sendMeta(type) {
    try {
      window.parent.postMessage({
        type: type || 'chrome:meta',
        url: BASE_URL,
        title: document.title || ORIGIN || BASE_URL
      }, '*');
    } catch (_) {}
  }

  // Intercept anchor clicks
  document.addEventListener('click', function(e) {
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!a) return;
    var orig = a.getAttribute('data-orig-href') || a.getAttribute('href') || '';
    if (!orig || orig.charAt(0) === '#') return;
    if (/^(mailto:|tel:|javascript:)/i.test(orig)) return;
    var targetUrl = resolveTarget(orig);
    if (!targetUrl) return;
    e.preventDefault();
    e.stopPropagation();
    var isNewTab = a.getAttribute('target') === '_blank' || e.ctrlKey || e.metaKey || e.button === 1;
    window.parent.postMessage({
      type: isNewTab ? 'chrome:newtab' : 'chrome:navigate',
      url: targetUrl
    }, '*');
  }, true);

  document.addEventListener('auxclick', function(e) {
    if (e.button !== 1) return;
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!a) return;
    var orig = a.getAttribute('data-orig-href') || a.getAttribute('href') || '';
    var targetUrl = resolveTarget(orig);
    if (!targetUrl) return;
    e.preventDefault();
    window.parent.postMessage({ type: 'chrome:newtab', url: targetUrl }, '*');
  }, true);

  document.addEventListener('mouseover', function(e) {
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!a) return;
    var orig = a.getAttribute('data-orig-href') || a.getAttribute('href') || '';
    if (orig.charAt(0) === '#') return;
    var targetUrl = resolveTarget(orig);
    if (targetUrl) {
      window.parent.postMessage({ type: 'chrome:hover', url: targetUrl }, '*');
    }
  }, true);

  document.addEventListener('mouseout', function(e) {
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (a) {
      window.parent.postMessage({ type: 'chrome:hover', url: '' }, '*');
    }
  }, true);

  document.addEventListener('submit', function(e) {
    var form = e.target;
    if (!form || !form.tagName || form.tagName.toLowerCase() !== 'form') return;
    var method = (form.getAttribute('method') || 'get').toLowerCase();
    var actionOrig = form.getAttribute('data-orig-action') || form.getAttribute('action') || BASE_URL;
    var actionUrl = resolveTarget(actionOrig) || BASE_URL;
    if (method === 'get') {
      e.preventDefault();
      try {
        var u = new URL(actionUrl);
        var fd = new FormData(form);
        fd.forEach(function(val, key) {
          if (typeof val === 'string') u.searchParams.set(key, val);
        });
        window.parent.postMessage({ type: 'chrome:navigate', url: u.href }, '*');
      } catch (_) {}
    }
  }, true);

  window.open = function(url) {
    var targetUrl = resolveTarget(url);
    if (targetUrl) {
      window.parent.postMessage({ type: 'chrome:newtab', url: targetUrl }, '*');
    }
    return null;
  };

  document.addEventListener('keydown', function(e) {
    var mod = e.ctrlKey || e.metaKey;
    if (!mod) return;
    var key = e.key.toLowerCase();
    if (['t', 'w', 'l', 'r', 'f', 'h', 'j', 'd', 'b', 'n'].indexOf(key) !== -1) {
      e.preventDefault();
      window.parent.postMessage({ type: 'chrome:shortcut', key: key, shift: !!e.shiftKey }, '*');
    }
  }, true);

  window.addEventListener('message', function(e) {
    var d = e.data;
    if (!d || typeof d !== 'object') return;
    if (d.type === 'chrome:find' && typeof d.query === 'string' && d.query.length > 0) {
      try {
        if (window.find) window.find(d.query, false, d.direction === 'prev', true, false, false, false);
      } catch (_) {}
    }
    if (d.type === 'chrome:clear-find') {
      try {
        var sel = window.getSelection && window.getSelection();
        if (sel) sel.removeAllRanges();
      } catch (_) {}
    }
  });

  document.addEventListener('DOMContentLoaded', function() {
    sendMeta('chrome:meta');
    try {
      var titleEl = document.querySelector('title');
      if (titleEl && window.MutationObserver) {
        new MutationObserver(function() { sendMeta('chrome:meta'); }).observe(titleEl, { childList: true, subtree: true, characterData: true });
      }
    } catch (_) {}
  });

  window.addEventListener('load', function() { sendMeta('chrome:loaded'); });
  setTimeout(function() { sendMeta('chrome:meta'); }, 150);
})();
</script>`;
}

function rewriteHtml(
  html: string,
  finalUrl: string,
  flags: {adblock: boolean; dark: boolean},
  proxyOrigin = '',
): string {
  let baseUrl = finalUrl;
  const baseMatch = html.match(/<base[^>]*\bhref\s*=\s*(['"])([^'"]+)\1/i);
  if (baseMatch?.[2]) {
    try {
      baseUrl = new URL(decodeHtmlEntities(baseMatch[2]), finalUrl).href;
    } catch {
      baseUrl = finalUrl;
    }
  }

  let out = html;

  // 1. Strip existing <base>, CSP/XFO/refresh metas, and noisy <link> hints
  out = out.replace(/<base\b[^>]*>/gi, '');
  out = out.replace(
    /<meta[^>]*http-equiv\s*=\s*['"]?(content-security-policy|content-security-policy-report-only|x-frame-options|refresh)['"]?[^>]*>/gi,
    '',
  );
  out = out.replace(
    /<link\b[^>]*\brel\s*=\s*['"]?(?:preconnect|dns-prefetch|manifest|pingback|shortlink|edit|rsd|wlwmanifest|amphtml|modulepreload)['"]?[^>]*>/gi,
    '',
  );

  // 2. Shield <script>...</script> blocks so regex NEVER corrupts JS strings/templates!
  const scriptTokens: string[] = [];
  out = out.replace(
    /<script\b([^>]*)>([\s\S]*?)<\/script>/gi,
    (fullMatch, attrs: string, body: string) => {
      // Optionally strip known ad/tracker scripts
      const srcMatch = attrs.match(/\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
      if (srcMatch) {
        const rawSrc = srcMatch[1] ?? srcMatch[2] ?? srcMatch[3] ?? '';
        const abs = resolveAbsoluteUrl(rawSrc, baseUrl);
        if (flags.adblock && abs) {
          try {
            if (isAdHost(new URL(abs).hostname)) return '';
          } catch {
            // keep
          }
        }
        // Rewrite src cleanly to decoded absolute URL & remove integrity/crossorigin/nonce
        let cleanAttrs = attrs
          .replace(/\s+integrity\s*=\s*(['"])[^'"]*\1/gi, '')
          .replace(/\s+crossorigin(?:\s*=\s*(['"])[^'"]*\1)?/gi, '')
          .replace(/\s+nonce\s*=\s*(['"])[^'"]*\1/gi, '');
        if (abs) {
          cleanAttrs = cleanAttrs.replace(
            /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i,
            `src="${escapeHtmlAttr(abs)}"`,
          );
        }
        // Skip heavy third-party analytics/module scripts that throw opaque-origin errors
        const token = `<!--__SCRIPT_TOKEN_${scriptTokens.length}__-->`;
        scriptTokens.push(`<script${cleanAttrs}>${body}</script>`);
        return token;
      }

      // Skip inline JSON-LD / harmless inline scripts untouched (just strip nonce)
      const cleanAttrs = attrs.replace(/\s+nonce\s*=\s*(['"])[^'"]*\1/gi, '');
      const token = `<!--__SCRIPT_TOKEN_${scriptTokens.length}__-->`;
      scriptTokens.push(`<script${cleanAttrs}>${body}</script>`);
      return token || fullMatch;
    },
  );

  // 3. Shield <style>...</style> blocks and rewrite CSS URLs cleanly
  const styleTokens: string[] = [];
  out = out.replace(
    /<style\b([^>]*)>([\s\S]*?)<\/style>/gi,
    (_m, attrs: string, css: string) => {
      const cleanAttrs = attrs.replace(/\s+nonce\s*=\s*(['"])[^'"]*\1/gi, '');
      const token = `<!--__STYLE_TOKEN_${styleTokens.length}__-->`;
      styleTokens.push(`<style${cleanAttrs}>${rewriteCss(css, baseUrl)}</style>`);
      return token;
    },
  );

  // 4. Rewrite standard HTML element attributes safely (decoded BEFORE resolving!)
  out = out.replace(
    /(<(?:a|link|img|source|video|audio|form|iframe)\b)([^>]*?)(\/?)>/gi,
    (fullMatch, tagStart: string, attrs: string, selfClose: string) => {
      const tagName = tagStart.slice(1).toLowerCase();
      let newAttrs = attrs
        .replace(/\s+integrity\s*=\s*(['"])[^'"]*\1/gi, '')
        .replace(/\s+crossorigin(?:\s*=\s*(['"])[^'"]*\1)?/gi, '');

      if (tagName === 'a') {
        newAttrs = newAttrs.replace(
          /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i,
          (m, d?: string, s?: string, u?: string) => {
            const abs = resolveAbsoluteUrl(d ?? s ?? u ?? '', baseUrl);
            if (!abs) return m;
            return `href="${escapeHtmlAttr(abs)}" data-orig-href="${escapeHtmlAttr(abs)}"`;
          },
        );
      } else if (tagName === 'form') {
        newAttrs = newAttrs.replace(
          /\baction\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i,
          (m, d?: string, s?: string, u?: string) => {
            const abs = resolveAbsoluteUrl(d ?? s ?? u ?? '', baseUrl);
            if (!abs) return m;
            return `action="${escapeHtmlAttr(abs)}" data-orig-action="${escapeHtmlAttr(abs)}"`;
          },
        );
      } else if (tagName === 'link') {
        newAttrs = newAttrs.replace(
          /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i,
          (m, d?: string, s?: string, u?: string) => {
            const abs = resolveAbsoluteUrl(d ?? s ?? u ?? '', baseUrl);
            if (!abs) return m;
            return `href="${escapeHtmlAttr(abs)}"`;
          },
        );
      } else {
        newAttrs = newAttrs.replace(
          /\b(src|poster)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi,
          (m, attrName: string, d?: string, s?: string, u?: string) => {
            const abs = resolveAbsoluteUrl(d ?? s ?? u ?? '', baseUrl);
            if (!abs) return m;
            return `${attrName}="${escapeHtmlAttr(abs)}"`;
          },
        );
      }

      // Decode entities BEFORE splitting srcset!
      newAttrs = newAttrs.replace(
        /\bsrcset\s*=\s*(?:"([^"]*)"|'([^']*)')/i,
        (_m, d?: string, s?: string) => {
          const val = decodeHtmlEntities(d ?? s ?? '');
          const rewritten = val
            .split(',')
            .map((entry) => {
              const parts = entry.trim().split(/\s+/);
              if (!parts[0]) return entry;
              const abs = resolveAbsoluteUrl(parts[0], baseUrl);
              if (abs) parts[0] = abs;
              return parts.join(' ');
            })
            .join(', ');
          return `srcset="${escapeHtmlAttr(rewritten)}"`;
        },
      );

      newAttrs = newAttrs.replace(
        /\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/i,
        (_m, d?: string, s?: string) => {
          const val = decodeHtmlEntities(d ?? s ?? '');
          return `style="${escapeHtmlAttr(rewriteCss(val, baseUrl))}"`;
        },
      );

      const rebuilt = `${tagStart}${newAttrs}${selfClose}>`;
      return rebuilt === fullMatch ? fullMatch : rebuilt;
    },
  );

  // 5. Restore shielded <style> and <script> blocks
  out = out.replace(/<!--__STYLE_TOKEN_(\d+)__-->/g, (_m, idx) => styleTokens[Number(idx)] ?? '');
  out = out.replace(/<!--__SCRIPT_TOKEN_(\d+)__-->/g, (_m, idx) => scriptTokens[Number(idx)] ?? '');

  // 6. Inject <base>, no-referrer meta, and Chrome bridge script right at start of <head>
  const headInjection = `<meta name="referrer" content="no-referrer">\n<base href="${escapeHtmlAttr(baseUrl)}">\n${buildBridgeScript(finalUrl, flags, proxyOrigin)}`;
  if (/<head\b[^>]*>/i.test(out)) {
    out = out.replace(/<head\b[^>]*>/i, (m) => `${m}\n${headInjection}`);
  } else if (/<html\b[^>]*>/i.test(out)) {
    out = out.replace(/<html\b[^>]*>/i, (m) => `${m}\n<head>${headInjection}</head>`);
  } else {
    out = headInjection + out;
  }

  return out;
}

function renderProxyErrorHtml(targetUrl: string, message: string, code = 'ERR_CONNECTION_FAILED'): string {
  const safeUrl = escapeHtmlAttr(targetUrl);
  const safeMsg = escapeHtmlAttr(message);
  const jsonUrl = JSON.stringify(targetUrl).replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <title>Situs ini tidak dapat dijangkau</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #fff; color: #202124; margin: 0; padding: 80px 24px; display: flex; justify-content: center; }
    @media (prefers-color-scheme: dark) { body { background: #202124; color: #e8eaed; } .sub { color: #9aa0a6; } }
    .box { max-width: 560px; width: 100%; }
    h1 { font-size: 24px; font-weight: 500; margin: 20px 0 12px; }
    p { font-size: 14px; line-height: 1.6; color: #5f6368; margin: 0 0 12px; }
    .code { font-size: 12px; color: #70757a; margin: 20px 0 28px; font-family: ui-monospace, monospace; word-break: break-all; }
    .btn { display: inline-flex; align-items: center; padding: 9px 18px; border-radius: 999px; font-size: 13px; font-weight: 500; border: none; cursor: pointer; text-decoration: none; }
    .btn-primary { background: #0b57d0; color: #fff; margin-right: 10px; }
    .btn-secondary { background: transparent; color: #0b57d0; border: 1px solid #dadce0; }
  </style>
</head>
<body>
  <div class="box">
    <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="#5f6368" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
      <circle cx="12" cy="12" r="10"/><path d="M16 16s-1.5-2-4-2-4 2-4 2"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/>
    </svg>
    <h1>Situs ini tidak dapat dijangkau</h1>
    <p>Halaman <strong>${safeUrl}</strong> gagal dimuat melalui proxy penjelajahan Chrome.</p>
    <p class="sub">${safeMsg}</p>
    <div class="code">${escapeHtmlAttr(code)}</div>
    <div>
      <button class="btn btn-primary" onclick="window.parent.postMessage({type:'chrome:navigate',url:${jsonUrl}},'*')">Muat ulang</button>
      <button class="btn btn-secondary" onclick="window.parent.postMessage({type:'chrome:reader',url:${jsonUrl}},'*')">Coba Mode Baca</button>
    </div>
  </div>
</body>
</html>`;
}

// ---------- Fast Native YouTube Experience (real ytInitialData + official embed player) ----------
interface YtVideo {
  id: string;
  title: string;
  channel: string;
  views: string;
  duration: string;
  published: string;
  thumb: string;
}

function isYouTubeUrl(u: URL): boolean {
  const h = u.hostname.toLowerCase();
  return h === 'youtube.com' || h === 'www.youtube.com' || h === 'm.youtube.com' || h === 'youtu.be';
}

function extractYouTubeVideoId(u: URL): string | null {
  const h = u.hostname.toLowerCase();
  if (h === 'youtu.be') {
    const id = u.pathname.slice(1).split('/')[0];
    return /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
  }
  const v = u.searchParams.get('v');
  if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) return v;
  const shorts = u.pathname.match(/^\/shorts\/([a-zA-Z0-9_-]{11})/);
  if (shorts?.[1]) return shorts[1];
  const embed = u.pathname.match(/^\/embed\/([a-zA-Z0-9_-]{11})/);
  if (embed?.[1]) return embed[1];
  return null;
}

async function fetchYouTubeVideos(searchQuery: string): Promise<YtVideo[]> {
  const q = searchQuery.trim() || 'trending indonesia terbaru';
  const endpoint = `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}&hl=id&gl=ID`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const r = await fetch(endpoint, {
      signal: controller.signal,
      headers: {
        'User-Agent': USER_AGENT,
        'Accept-Language': 'id-ID,id;q=0.9,en;q=0.8',
      },
    });
    if (!r.ok) return [];
    const html = await r.text();
    const m = html.match(/var ytInitialData = (\{[\s\S]*?\});<\/script>/);
    if (!m?.[1]) return [];
    const data = JSON.parse(m[1]) as {
      contents?: {
        twoColumnSearchResultsRenderer?: {
          primaryContents?: {
            sectionListRenderer?: {
              contents?: {
                itemSectionRenderer?: {
                  contents?: {
                    videoRenderer?: {
                      videoId?: string;
                      title?: {runs?: {text?: string}[]};
                      ownerText?: {runs?: {text?: string}[]};
                      shortViewCountText?: {simpleText?: string};
                      viewCountText?: {simpleText?: string};
                      lengthText?: {simpleText?: string};
                      publishedTimeText?: {simpleText?: string};
                      thumbnail?: {thumbnails?: {url?: string}[]};
                    };
                  }[];
                };
              }[];
            };
          };
        };
      };
    };
    const items =
      data.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer
        ?.contents?.[0]?.itemSectionRenderer?.contents ?? [];
    const videos: YtVideo[] = [];
    for (const item of items) {
      const vr = item.videoRenderer;
      if (!vr?.videoId || !/^[a-zA-Z0-9_-]{11}$/.test(vr.videoId)) continue;
      const rawThumb = vr.thumbnail?.thumbnails?.slice(-1)?.[0]?.url || `https://i.ytimg.com/vi/${vr.videoId}/hqdefault.jpg`;
      const safeThumb = rawThumb.startsWith('https://i.ytimg.com/')
        ? rawThumb
        : `https://i.ytimg.com/vi/${vr.videoId}/hqdefault.jpg`;
      videos.push({
        id: vr.videoId,
        title: (vr.title?.runs ?? []).map((t) => t.text ?? '').join('').trim() || 'Video YouTube',
        channel: vr.ownerText?.runs?.[0]?.text || 'Channel',
        views: vr.shortViewCountText?.simpleText || vr.viewCountText?.simpleText || '',
        duration: vr.lengthText?.simpleText || '',
        published: vr.publishedTimeText?.simpleText || '',
        thumb: safeThumb,
      });
      if (videos.length >= 24) break;
    }
    return videos;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

function renderYouTubeShell(
  opts: {
    pageTitle: string;
    query: string;
    dark: boolean;
    activeCategory?: string;
    videos: YtVideo[];
    watch?: {id: string; title: string; author: string; embedAllowed: boolean};
  },
  finalUrl: string,
  proxyOrigin: string,
): string {
  const categories = [
    {label: 'Semua', q: ''},
    {label: 'Musik', q: 'musik indonesia terbaru'},
    {label: 'Berita', q: 'berita indonesia hari ini'},
    {label: 'Game', q: 'gaming indonesia terbaru'},
    {label: 'Teknologi', q: 'teknologi indonesia terbaru'},
    {label: 'Olahraga', q: 'olahraga sepakbola indonesia'},
    {label: 'Podcast', q: 'podcast indonesia populer'},
    {label: 'Komedi', q: 'komedi indonesia lucu'},
    {label: 'Kuliner', q: 'kuliner indonesia enak'},
    {label: 'Film', q: 'trailer film terbaru indonesia'},
  ];

  const bg = opts.dark ? '#0f0f0f' : '#ffffff';
  const fg = opts.dark ? '#f1f1f1' : '#0f0f0f';
  const muted = opts.dark ? '#aaaaaa' : '#606060';
  const chipBg = opts.dark ? '#272727' : '#f2f2f2';
  const chipActiveBg = opts.dark ? '#f1f1f1' : '#0f0f0f';
  const chipActiveFg = opts.dark ? '#0f0f0f' : '#ffffff';
  const border = opts.dark ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.08)';
  const inputBg = opts.dark ? '#121212' : '#ffffff';

  const chipsHtml = categories
    .map((c) => {
      const href = c.q
        ? `https://www.youtube.com/results?search_query=${encodeURIComponent(c.q)}`
        : 'https://www.youtube.com/';
      const active = (opts.activeCategory ?? '') === c.label || (!opts.query && !opts.activeCategory && c.label === 'Semua');
      return `<a class="chip ${active ? 'active' : ''}" href="${escapeHtmlAttr(href)}" data-orig-href="${escapeHtmlAttr(href)}">${escapeHtmlAttr(c.label)}</a>`;
    })
    .join('');

  const cardsHtml = opts.videos
    .map((v) => {
      const watchUrl = `https://www.youtube.com/watch?v=${v.id}`;
      const metaParts = [v.views, v.published].filter(Boolean).join(' · ');
      return `<a class="card" href="${watchUrl}" data-orig-href="${watchUrl}">
        <div class="thumb-wrap">
          <img src="${escapeHtmlAttr(v.thumb)}" alt="${escapeHtmlAttr(v.title)}" loading="lazy" referrerpolicy="no-referrer">
          ${v.duration ? `<span class="dur">${escapeHtmlAttr(v.duration)}</span>` : ''}
        </div>
        <div class="card-info">
          <div class="avatar">${escapeHtmlAttr((v.channel.charAt(0) || 'Y').toUpperCase())}</div>
          <div class="card-text">
            <div class="title">${escapeHtmlAttr(v.title)}</div>
            <div class="channel">${escapeHtmlAttr(v.channel)}</div>
            ${metaParts ? `<div class="meta">${escapeHtmlAttr(metaParts)}</div>` : ''}
          </div>
        </div>
      </a>`;
    })
    .join('');

  const bodyContent = opts.watch
    ? `<div class="watch-layout">
        <div class="player-col">
          <div class="player-box">
            ${
              opts.watch.embedAllowed
                ? `<iframe
              src="https://www.youtube-nocookie.com/embed/${opts.watch.id}?rel=0&modestbranding=1&autoplay=1"
              title="${escapeHtmlAttr(opts.watch.title)}"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
              allowfullscreen
              referrerpolicy="strict-origin-when-cross-origin"
            ></iframe>`
                : `<div class="embed-blocked">
              <img src="https://i.ytimg.com/vi/${opts.watch.id}/hqdefault.jpg" alt="${escapeHtmlAttr(opts.watch.title)}" referrerpolicy="no-referrer">
              <div class="embed-blocked-overlay">
                <div class="embed-blocked-title">Pemutaran tersemat dinonaktifkan oleh pemilik video</div>
                <div class="embed-blocked-sub">Pilih video terkait di samping atau telusuri video lain di YouTube.</div>
              </div>
            </div>`
            }
          </div>
          <h1 class="watch-title">${escapeHtmlAttr(opts.watch.title)}</h1>
          <div class="watch-channel">
            <div class="avatar lg">${escapeHtmlAttr((opts.watch.author.charAt(0) || 'Y').toUpperCase())}</div>
            <div>
              <div class="watch-author">${escapeHtmlAttr(opts.watch.author)}</div>
              <div class="meta">${opts.watch.embedAllowed ? 'Pemutar resmi YouTube' : 'Video terbatas untuk pemutaran tersemat'}</div>
            </div>
          </div>
        </div>
        <aside class="side-col">
          ${opts.videos
            .filter((v) => v.id !== opts.watch?.id)
            .slice(0, 12)
            .map((v) => {
              const url = `https://www.youtube.com/watch?v=${v.id}`;
              return `<a class="side-card" href="${url}" data-orig-href="${url}">
                <div class="side-thumb">
                  <img src="${escapeHtmlAttr(v.thumb)}" alt="${escapeHtmlAttr(v.title)}" loading="lazy" referrerpolicy="no-referrer">
                  ${v.duration ? `<span class="dur">${escapeHtmlAttr(v.duration)}</span>` : ''}
                </div>
                <div class="side-text">
                  <div class="side-title">${escapeHtmlAttr(v.title)}</div>
                  <div class="channel">${escapeHtmlAttr(v.channel)}</div>
                  ${v.views ? `<div class="meta">${escapeHtmlAttr(v.views)}</div>` : ''}
                </div>
              </a>`;
            })
            .join('')}
        </aside>
      </div>`
    : `<div class="chips">${chipsHtml}</div>
       ${
         opts.videos.length > 0
           ? `<div class="grid">${cardsHtml}</div>`
           : `<div class="empty">Tidak dapat memuat video saat ini. Coba ketik kata kunci di kotak telusur YouTube di atas.</div>`
       }`;

  return `<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escapeHtmlAttr(opts.pageTitle)}</title>
  ${buildBridgeScript(finalUrl, {adblock: false, dark: false}, proxyOrigin)}
  <style>
    *{box-sizing:border-box}
    body{margin:0;font-family:Roboto,system-ui,-apple-system,sans-serif;background:${bg};color:${fg}}
    a{color:inherit;text-decoration:none}
    .topbar{position:sticky;top:0;z-index:20;height:56px;display:flex;align-items:center;justify-content:space-between;gap:16px;padding:0 20px;background:${bg};border-bottom:1px solid ${border}}
    .brand{display:flex;align-items:center;gap:6px;font-weight:700;font-size:19px;letter-spacing:-0.04em;flex-shrink:0}
    .brand svg{width:28px;height:20px}
    .search-form{flex:1;max-width:580px;display:flex;height:38px}
    .search-form input{flex:1;min-width:0;border:1px solid ${border};border-right:none;border-radius:999px 0 0 999px;padding:0 16px;font-size:14px;background:${inputBg};color:${fg};outline:none}
    .search-form input:focus{border-color:#1c62b9}
    .search-form button{width:56px;border:1px solid ${border};border-radius:0 999px 999px 0;background:${chipBg};color:${fg};cursor:pointer;display:flex;align-items:center;justify-content:center}
    .search-form button:hover{opacity:.88}
    .chips{display:flex;gap:10px;padding:12px 20px;overflow-x:auto;scrollbar-width:none}
    .chips::-webkit-scrollbar{display:none}
    .chip{padding:7px 14px;border-radius:8px;background:${chipBg};font-size:13px;font-weight:500;white-space:nowrap;flex-shrink:0;transition:opacity .15s}
    .chip:hover{opacity:.85}
    .chip.active{background:${chipActiveBg};color:${chipActiveFg}}
    .grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(290px,1fr));gap:26px 16px;padding:8px 20px 36px}
    .card{display:flex;flex-direction:column;gap:10px}
    .thumb-wrap{position:relative;aspect-ratio:16/9;border-radius:12px;overflow:hidden;background:${chipBg}}
    .thumb-wrap img,.side-thumb img{width:100%;height:100%;object-fit:cover;display:block;transition:transform .2s}
    .card:hover .thumb-wrap img{transform:scale(1.02)}
    .dur{position:absolute;right:6px;bottom:6px;background:rgba(0,0,0,.82);color:#fff;font-size:11px;font-weight:600;padding:2px 5px;border-radius:4px;font-variant-numeric:tabular-nums}
    .card-info{display:flex;gap:12px;align-items:flex-start}
    .avatar{width:36px;height:36px;border-radius:50%;background:#cc0000;color:#fff;font-weight:600;font-size:14px;display:flex;align-items:center;justify-content:center;flex-shrink:0}
    .avatar.lg{width:40px;height:40px}
    .card-text{min-width:0}
    .title{font-size:15px;font-weight:500;line-height:1.35;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;margin-bottom:4px}
    .channel,.meta{font-size:12px;color:${muted};line-height:1.4}
    .watch-layout{display:grid;grid-template-columns:minmax(0,1fr) 360px;gap:24px;padding:20px;max-width:1440px;margin:0 auto}
    @media(max-width:960px){.watch-layout{grid-template-columns:1fr}}
    .player-box{position:relative;width:100%;aspect-ratio:16/9;border-radius:12px;overflow:hidden;background:#000}
    .player-box iframe{width:100%;height:100%;border:0}
    .embed-blocked{position:relative;width:100%;height:100%;display:flex;align-items:center;justify-content:center}
    .embed-blocked img{width:100%;height:100%;object-fit:cover;filter:brightness(0.45)}
    .embed-blocked-overlay{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:24px;color:#fff}
    .embed-blocked-title{font-size:18px;font-weight:600;margin-bottom:8px}
    .embed-blocked-sub{font-size:13px;color:rgba(255,255,255,0.82);max-width:420px;line-height:1.45}
    .watch-title{font-size:20px;font-weight:600;margin:14px 0 10px;line-height:1.35}
    .watch-channel{display:flex;align-items:center;gap:12px}
    .watch-author{font-size:14px;font-weight:600}
    .side-col{display:flex;flex-direction:column;gap:12px}
    .side-card{display:flex;gap:10px}
    .side-thumb{position:relative;width:168px;aspect-ratio:16/9;border-radius:8px;overflow:hidden;background:${chipBg};flex-shrink:0}
    .side-text{min-width:0}
    .side-title{font-size:13px;font-weight:500;line-height:1.35;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;margin-bottom:3px}
    .empty{padding:48px 20px;text-align:center;color:${muted};font-size:14px}
  </style>
</head>
<body>
  <header class="topbar">
    <a class="brand" href="https://www.youtube.com/" data-orig-href="https://www.youtube.com/">
      <svg viewBox="0 0 28 20" aria-hidden="true">
        <rect width="28" height="20" rx="5" fill="#FF0000"/>
        <polygon points="11,6 19,10 11,14" fill="#FFFFFF"/>
      </svg>
      <span>YouTube</span>
    </a>
    <form class="search-form" method="get" action="https://www.youtube.com/results" data-orig-action="https://www.youtube.com/results">
      <input type="text" name="search_query" value="${escapeHtmlAttr(opts.query)}" placeholder="Telusuri di YouTube" autocomplete="off">
      <button type="submit" aria-label="Telusuri">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
      </button>
    </form>
    <div style="width:28px;flex-shrink:0"></div>
  </header>
  <main>${bodyContent}</main>
</body>
</html>`;
}

async function tryHandleYouTube(
  parsedUrl: URL,
  dark: boolean,
  proxyOrigin: string,
): Promise<string | null> {
  if (!isYouTubeUrl(parsedUrl)) return null;
  const videoId = extractYouTubeVideoId(parsedUrl);
  if (videoId) {
    let title = 'Video YouTube';
    let author = 'YouTube';
    let embedAllowed = true;
    try {
      const oe = await fetch(
        `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}&format=json`,
        {headers: {'User-Agent': USER_AGENT}},
      );
      if (oe.ok) {
        const data = (await oe.json()) as {title?: string; author_name?: string};
        if (data.title) title = data.title;
        if (data.author_name) author = data.author_name;
      } else if (oe.status === 401 || oe.status === 403 || oe.status === 404) {
        embedAllowed = false;
      }
    } catch {
      // Keep default title and allow player fallback
    }
    const related = await fetchYouTubeVideos(
      title === 'Video YouTube' ? 'trending indonesia terbaru' : title.split(/\s+/).slice(0, 4).join(' '),
    );
    return renderYouTubeShell(
      {
        pageTitle: `${title} - YouTube`,
        query: '',
        dark,
        videos: related,
        watch: {id: videoId, title, author, embedAllowed},
      },
      parsedUrl.href,
      proxyOrigin,
    );
  }

  const searchQuery = parsedUrl.searchParams.get('search_query')?.trim() || '';
  const categoryMap: Record<string, string> = {
    'musik indonesia terbaru': 'Musik',
    'berita indonesia hari ini': 'Berita',
    'gaming indonesia terbaru': 'Game',
    'teknologi indonesia terbaru': 'Teknologi',
    'olahraga sepakbola indonesia': 'Olahraga',
    'podcast indonesia populer': 'Podcast',
    'komedi indonesia lucu': 'Komedi',
    'kuliner indonesia enak': 'Kuliner',
    'trailer film terbaru indonesia': 'Film',
  };
  const activeCategory = categoryMap[searchQuery.toLowerCase()];
  const videos = await fetchYouTubeVideos(searchQuery);
  const pageTitle = searchQuery ? `${searchQuery} - YouTube` : 'YouTube';
  return renderYouTubeShell(
    {pageTitle, query: searchQuery, dark, activeCategory, videos},
    parsedUrl.href,
    proxyOrigin,
  );
}

const YT_CATEGORY_MAP: Record<string, string> = {
  'musik indonesia terbaru': 'Musik',
  'berita indonesia hari ini': 'Berita',
  'gaming indonesia terbaru': 'Game',
  'teknologi indonesia terbaru': 'Teknologi',
  'olahraga sepakbola indonesia': 'Olahraga',
  'podcast indonesia populer': 'Podcast',
  'komedi indonesia lucu': 'Komedi',
  'kuliner indonesia enak': 'Kuliner',
  'trailer film terbaru indonesia': 'Film',
};

// Native JSON API so Angular can mount youtube-nocookie.com outside the opaque-origin proxy sandbox
app.get('/api/youtube', async (req: Request, res: Response) => {
  const rawUrl = String(req.query['url'] ?? '').trim();
  const rawQuery = String(req.query['q'] ?? '').trim();
  try {
    const targetUrl = rawUrl || (rawQuery
      ? `https://www.youtube.com/results?search_query=${encodeURIComponent(rawQuery)}`
      : 'https://www.youtube.com/');
    const parsedUrl = await validateExternalUrl(targetUrl);
    if (!isYouTubeUrl(parsedUrl)) {
      res.status(400).json({error: 'Bukan URL YouTube yang valid.'});
      return;
    }

    const cacheKey = `yt-json|${parsedUrl.href}`;
    const cached = getCached(cacheKey);
    if (cached) {
      sendPossiblyGzipped(req, res, 200, 'application/json; charset=utf-8', cached.body, cached.gzipBody, 'public, max-age=60');
      return;
    }

    const videoId = extractYouTubeVideoId(parsedUrl);
    let payload: Record<string, unknown>;
    if (videoId) {
      let title = 'Video YouTube';
      let author = 'YouTube';
      let embedAllowed = true;
      try {
        const oe = await fetch(
          `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}&format=json`,
          {headers: {'User-Agent': USER_AGENT}},
        );
        if (oe.ok) {
          const data = (await oe.json()) as {title?: string; author_name?: string};
          if (data.title) title = data.title;
          if (data.author_name) author = data.author_name;
        } else if (oe.status === 401 || oe.status === 403 || oe.status === 404) {
          embedAllowed = false;
        }
      } catch {
        // Keep default title and allow player fallback
      }
      const related = await fetchYouTubeVideos(
        title === 'Video YouTube' ? 'trending indonesia terbaru' : title.split(/\s+/).slice(0, 4).join(' '),
      );
      payload = {
        mode: 'watch',
        videoId,
        title,
        author,
        embedAllowed,
        related: related.filter((v) => v.id !== videoId).slice(0, 14),
      };
    } else {
      const searchQuery = parsedUrl.searchParams.get('search_query')?.trim() || '';
      const activeCategory = YT_CATEGORY_MAP[searchQuery.toLowerCase()] || (searchQuery ? '' : 'Semua');
      const videos = await fetchYouTubeVideos(searchQuery);
      payload = {
        mode: 'browse',
        query: searchQuery,
        activeCategory,
        videos,
      };
    }

    const outBuf = Buffer.from(JSON.stringify(payload), 'utf-8');
    const gzBuf = zlib.gzipSync(outBuf, {level: 6});
    setCached(cacheKey, {
      body: outBuf,
      gzipBody: gzBuf,
      contentType: 'application/json; charset=utf-8',
      finalUrl: parsedUrl.href,
      status: 200,
      expiresAt: Date.now() + 60_000,
    });
    sendPossiblyGzipped(req, res, 200, 'application/json; charset=utf-8', outBuf, gzBuf, 'public, max-age=60');
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal memuat YouTube.';
    res.status(502).json({error: message});
  }
});

// ---------- CORS preflight for read-only /api/proxy ----------
app.options('/api/proxy', (_req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept');
  res.status(204).end();
});

// ---------- /api/proxy (GET & POST) ----------
async function handleProxy(req: Request, res: Response): Promise<void> {
  const rawUrl = String(req.query['url'] ?? '');
  const adblock = req.query['adblock'] === '1';
  const dark = req.query['dark'] === '1';
  if (!rawUrl) {
    res.status(400).type('text/plain').send('Parameter url wajib diisi.');
    return;
  }

  res.setHeader('Access-Control-Allow-Origin', '*');

  const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  const rawProto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  const safeProto = rawProto === 'http' || rawProto === 'https' ? rawProto : 'https';
  const proxyOrigin = /^[a-zA-Z0-9.:-]+$/.test(rawHost) ? `${safeProto}://${rawHost}` : '';

  const cacheKey = req.method === 'GET' ? `${proxyOrigin}|${rawUrl}|${adblock ? 1 : 0}|${dark ? 1 : 0}` : '';
  if (cacheKey) {
    const cached = getCached(cacheKey);
    if (cached) {
      res.setHeader('X-Proxied-Url', encodeURIComponent(cached.finalUrl));
      sendPossiblyGzipped(
        req,
        res,
        cached.status,
        cached.contentType,
        cached.body,
        cached.gzipBody,
        cached.contentType.includes('text/html') ? 'no-store' : 'public, max-age=300',
      );
      return;
    }
  }

  try {
    // Fast path for YouTube: real ytInitialData + official youtube-nocookie embed player
    if (req.method === 'GET') {
      const parsed = await validateExternalUrl(rawUrl);
      const ytHtml = await tryHandleYouTube(parsed, dark, proxyOrigin);
      if (ytHtml) {
        const outBuf = Buffer.from(ytHtml, 'utf-8');
        const gzBuf = zlib.gzipSync(outBuf, {level: 6});
        if (cacheKey) {
          setCached(cacheKey, {
            body: outBuf,
            gzipBody: gzBuf,
            contentType: 'text/html; charset=utf-8',
            finalUrl: parsed.href,
            status: 200,
            expiresAt: Date.now() + 45_000,
          });
        }
        res.setHeader('X-Proxied-Url', encodeURIComponent(parsed.href));
        sendPossiblyGzipped(req, res, 200, 'text/html; charset=utf-8', outBuf, gzBuf, 'no-store');
        return;
      }
    }

    const fetchInit: RequestInit = {
      method: req.method === 'POST' ? 'POST' : 'GET',
      headers: {
        Accept: req.headers.accept || 'text/html,application/xhtml+xml,*/*;q=0.8',
      },
    };
    if (req.method === 'POST' && req.body) {
      const contentType = req.headers['content-type'] || 'application/x-www-form-urlencoded';
      fetchInit.headers = {
        ...fetchInit.headers,
        'Content-Type': contentType,
      };
      fetchInit.body =
        typeof req.body === 'string'
          ? req.body
          : contentType.includes('json')
            ? JSON.stringify(req.body)
            : new URLSearchParams(req.body as Record<string, string>).toString();
    }

    const {response, finalUrl} = await fetchWithSafeRedirects(rawUrl, fetchInit);
    const contentType = (response.headers.get('content-type') || 'application/octet-stream').toLowerCase();

    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.byteLength > MAX_RESPONSE_BYTES) {
      res.status(413).type('text/html; charset=utf-8').send(
        renderProxyErrorHtml(rawUrl, 'Ukuran halaman melebihi batas 10 MB.', 'ERR_CONTENT_TOO_LARGE'),
      );
      return;
    }

    res.setHeader('X-Proxied-Url', encodeURIComponent(finalUrl));

    if (response.status === 429) {
      res.status(200).setHeader('Content-Type', 'text/html; charset=utf-8').send(
        renderProxyErrorHtml(
          rawUrl,
          'Situs ini membatasi terlalu banyak permintaan sementara. Tunggu sebentar lalu klik Muat ulang, atau coba Mode Baca.',
          'HTTP_429_TOO_MANY_REQUESTS',
        ),
      );
      return;
    }

    if (contentType.includes('text/html') || contentType.includes('application/xhtml+xml')) {
      const text = buffer.toString('utf-8');
      const rewritten = rewriteHtml(text, finalUrl, {adblock, dark}, proxyOrigin);
      const outBuf = Buffer.from(rewritten, 'utf-8');
      const gzBuf = outBuf.byteLength > 1024 ? zlib.gzipSync(outBuf, {level: 6}) : undefined;
      const status = response.status === 204 ? 200 : response.status;
      if (cacheKey && status === 200) {
        setCached(cacheKey, {
          body: outBuf,
          gzipBody: gzBuf,
          contentType: 'text/html; charset=utf-8',
          finalUrl,
          status,
          expiresAt: Date.now() + 30_000,
        });
      }
      sendPossiblyGzipped(req, res, status, 'text/html; charset=utf-8', outBuf, gzBuf, 'no-store');
      return;
    }

    if (contentType.includes('text/css')) {
      const css = rewriteCss(buffer.toString('utf-8'), finalUrl);
      const outBuf = Buffer.from(css, 'utf-8');
      const gzBuf = outBuf.byteLength > 1024 ? zlib.gzipSync(outBuf, {level: 6}) : undefined;
      if (cacheKey && response.status === 200) {
        setCached(cacheKey, {
          body: outBuf,
          gzipBody: gzBuf,
          contentType: 'text/css; charset=utf-8',
          finalUrl,
          status: 200,
          expiresAt: Date.now() + 300_000,
        });
      }
      sendPossiblyGzipped(req, res, response.status, 'text/css; charset=utf-8', outBuf, gzBuf, 'public, max-age=300');
      return;
    }

    const outType = response.headers.get('content-type') || 'application/octet-stream';
    if (cacheKey && response.status === 200 && buffer.byteLength < 1024 * 1024) {
      setCached(cacheKey, {
        body: buffer,
        contentType: outType,
        finalUrl,
        status: 200,
        expiresAt: Date.now() + 300_000,
      });
    }
    sendPossiblyGzipped(req, res, response.status, outType, buffer, undefined, 'public, max-age=300');
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Terjadi kesalahan saat menghubungi situs.';
    const accept = String(req.headers.accept ?? '');
    if (accept.includes('text/html') || !accept.includes('image/')) {
      res.status(200).setHeader('Content-Type', 'text/html; charset=utf-8').send(
        renderProxyErrorHtml(rawUrl, msg),
      );
      return;
    }
    res.status(502).json({error: msg});
  }
}

app.get('/api/proxy', (req, res) => {
  void handleProxy(req, res);
});
app.post('/api/proxy', (req, res) => {
  void handleProxy(req, res);
});

// ---------- /api/favicon (always returns valid image so browser logs 0 errors) ----------
const faviconCache = new Map<string, {buf: Buffer; type: string; expiresAt: number}>();

function makeFallbackFaviconSvg(domain: string): Buffer {
  const ch = (domain.replace(/^www\./, '').charAt(0) || 'W').toUpperCase();
  const safe = ch.replace(/[^A-Z0-9]/g, 'W');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#d3e3fd"/><text x="16" y="21" text-anchor="middle" font-family="system-ui,sans-serif" font-size="16" font-weight="600" fill="#0b57d0">${safe}</text></svg>`;
  return Buffer.from(svg, 'utf-8');
}

app.get('/api/favicon', async (req, res) => {
  const domain = String(req.query['domain'] ?? '').trim().toLowerCase();
  if (!domain || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain) || domain.length > 200) {
    res.setHeader('Content-Type', 'image/svg+xml');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(makeFallbackFaviconSvg('W'));
    return;
  }

  const cached = faviconCache.get(domain);
  if (cached && Date.now() < cached.expiresAt) {
    res.setHeader('Content-Type', cached.type);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(cached.buf);
    return;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const favUrl = `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=64`;
    const r = await fetch(favUrl, {signal: controller.signal, headers: {'User-Agent': USER_AGENT}});
    if (r.ok) {
      const buf = Buffer.from(await r.arrayBuffer());
      const type = r.headers.get('content-type') || 'image/png';
      if (buf.byteLength > 0) {
        if (faviconCache.size > 300) {
          const oldest = faviconCache.keys().next().value;
          if (oldest) faviconCache.delete(oldest);
        }
        faviconCache.set(domain, {buf, type, expiresAt: Date.now() + 86_400_000});
        res.setHeader('Content-Type', type);
        res.setHeader('Cache-Control', 'public, max-age=86400');
        res.send(buf);
        return;
      }
    }
  } catch {
    // Fallback SVG below
  } finally {
    clearTimeout(timer);
  }

  const fallback = makeFallbackFaviconSvg(domain);
  res.setHeader('Content-Type', 'image/svg+xml');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.send(fallback);
});

// ---------- /api/download ----------
app.get('/api/download', async (req, res) => {
  const rawUrl = String(req.query['url'] ?? '');
  try {
    const {response, finalUrl} = await fetchWithSafeRedirects(rawUrl);
    const buf = Buffer.from(await response.arrayBuffer());
    if (buf.byteLength > MAX_RESPONSE_BYTES) {
      res.status(413).send('File terlalu besar.');
      return;
    }
    const u = new URL(finalUrl);
    const safeHost = u.hostname.replace(/[^a-zA-Z0-9.-]/g, '_');
    const filename = `${safeHost}.html`;
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Type', response.headers.get('content-type') || 'text/html; charset=utf-8');
    res.send(buf);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gagal mengunduh halaman.';
    res.status(502).type('text/plain').send(msg);
  }
});

// ---------- /api/reader ----------
app.get('/api/reader', async (req, res) => {
  const rawUrl = String(req.query['url'] ?? '');
  try {
    const {response, finalUrl} = await fetchWithSafeRedirects(rawUrl);
    const html = await response.text();
    const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const title = titleMatch ? stripTags(titleMatch[1]) : new URL(finalUrl).hostname;
    const ogImageMatch =
      html.match(/<meta[^>]*property=['"]og:image['"][^>]*content=['"]([^'"]+)['"]/i) ||
      html.match(/<meta[^>]*content=['"]([^'"]+)['"][^>]*property=['"]og:image['"]/i);
    const heroImage = ogImageMatch?.[1] ? resolveAbsoluteUrl(ogImageMatch[1], finalUrl) : null;
    const descMatch =
      html.match(/<meta[^>]*name=['"]description['"][^>]*content=['"]([^'"]+)['"]/i) ||
      html.match(/<meta[^>]*property=['"]og:description['"][^>]*content=['"]([^'"]+)['"]/i);
    const excerpt = descMatch?.[1] ? decodeHtmlEntities(descMatch[1]).trim() : '';

    let cleaned = html
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<nav[\s\S]*?<\/nav>/gi, '')
      .replace(/<header[\s\S]*?<\/header>/gi, '')
      .replace(/<footer[\s\S]*?<\/footer>/gi, '')
      .replace(/<aside[\s\S]*?<\/aside>/gi, '');

    const articleMatch = cleaned.match(/<article[\s\S]*?>([\s\S]*?)<\/article>/i);
    if (articleMatch?.[1]) cleaned = articleMatch[1];

    const blocks: {tag: string; text: string}[] = [];
    const blockRegex = /<(h1|h2|h3|p|blockquote|li)\b[^>]*>([\s\S]*?)<\/\1>/gi;
    let m: RegExpExecArray | null;
    while ((m = blockRegex.exec(cleaned)) !== null && blocks.length < 120) {
      const tag = m[1].toLowerCase();
      const text = stripTags(m[2]);
      if (text.length >= (tag === 'p' ? 35 : 8)) {
        blocks.push({tag, text});
      }
    }

    res.json({
      url: finalUrl,
      domain: new URL(finalUrl).hostname.replace(/^www\./, ''),
      title,
      excerpt,
      heroImage,
      blocks,
    });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Gagal mengekstrak mode baca.',
    });
  }
});

// ---------- /api/suggest ----------
app.get('/api/suggest', async (req, res) => {
  const q = String(req.query['q'] ?? '').trim();
  if (!q || q.length > 160) {
    res.json({suggestions: []});
    return;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const r = await fetch(
      `https://suggestqueries.google.com/complete/search?client=firefox&hl=id&q=${encodeURIComponent(q)}`,
      {signal: controller.signal, headers: {'User-Agent': USER_AGENT}},
    );
    if (r.ok) {
      const json = (await r.json()) as unknown[];
      if (Array.isArray(json) && Array.isArray(json[1])) {
        const list = json[1].filter((x): x is string => typeof x === 'string').slice(0, 7);
        res.json({suggestions: list});
        return;
      }
    }
  } catch {
    // Fallback below
  } finally {
    clearTimeout(timer);
  }

  try {
    const wr = await fetch(
      `https://id.wikipedia.org/w/api.php?action=opensearch&format=json&limit=6&search=${encodeURIComponent(q)}`,
      {headers: {'User-Agent': USER_AGENT}},
    );
    if (wr.ok) {
      const json = (await wr.json()) as unknown[];
      if (Array.isArray(json) && Array.isArray(json[1])) {
        res.json({suggestions: json[1].filter((x): x is string => typeof x === 'string').slice(0, 6)});
        return;
      }
    }
  } catch {
    // Ignore
  }
  res.json({suggestions: []});
});

// ---------- /api/search ----------
interface SearchResultItem {
  title: string;
  url: string;
  displayUrl: string;
  domain: string;
  snippet: string;
  source?: string;
  pubDate?: string;
  imageUrl?: string;
  thumbUrl?: string;
  width?: number;
  height?: number;
}

async function fetchDuckDuckGoResults(q: string): Promise<SearchResultItem[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const r = await fetch(
      `https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}&kl=id-id`,
      {
        signal: controller.signal,
        headers: {'User-Agent': USER_AGENT, Accept: 'text/html'},
      },
    );
    if (!r.ok) return [];
    const html = await r.text();
    const results: SearchResultItem[] = [];
    const blockParts = html.split(/class="result\s+results_links/i).slice(1);
    for (const part of blockParts) {
      if (results.length >= 12) break;
      const linkMatch = part.match(/class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
      if (!linkMatch) continue;
      let rawHref = decodeHtmlEntities(linkMatch[1]);
      if (rawHref.startsWith('//')) rawHref = 'https:' + rawHref;
      try {
        const parsed = new URL(rawHref);
        const uddg = parsed.searchParams.get('uddg');
        if (uddg) rawHref = uddg;
      } catch {
        continue;
      }
      if (!/^https?:\/\//i.test(rawHref)) continue;
      let domain = '';
      try {
        domain = new URL(rawHref).hostname.replace(/^www\./, '');
      } catch {
        continue;
      }
      const title = stripTags(linkMatch[2]);
      const snippetMatch = part.match(/class="result__snippet"[^>]*>([\s\S]*?)<\/(?:a|div)>/i);
      const snippet = snippetMatch ? stripTags(snippetMatch[1]) : '';
      const displayUrlMatch = part.match(/class="result__url"[^>]*>([\s\S]*?)<\/a>/i);
      const displayUrl = displayUrlMatch ? stripTags(displayUrlMatch[1]) : domain;
      if (title) {
        results.push({title, url: rawHref, displayUrl, domain, snippet});
      }
    }
    return results;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

async function fetchWikipediaKnowledge(q: string): Promise<{
  title: string;
  extract: string;
  url: string;
  thumbnail: string | null;
  lang: string;
} | null> {
  const langs = ['id', 'en'];
  for (const lang of langs) {
    try {
      const searchRes = await fetch(
        `https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(q)}&utf8=&format=json&srlimit=1`,
        {headers: {'User-Agent': USER_AGENT}},
      );
      if (!searchRes.ok) continue;
      const searchData = (await searchRes.json()) as {
        query?: {search?: {title: string}[]};
      };
      const topTitle = searchData.query?.search?.[0]?.title;
      if (!topTitle) continue;

      const summaryRes = await fetch(
        `https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(topTitle.replace(/ /g, '_'))}`,
        {headers: {'User-Agent': USER_AGENT}},
      );
      if (!summaryRes.ok) continue;
      const summary = (await summaryRes.json()) as {
        title?: string;
        extract?: string;
        type?: string;
        content_urls?: {desktop?: {page?: string}};
        thumbnail?: {source?: string};
      };
      if (!summary.extract || summary.type === 'disambiguation') continue;
      return {
        title: summary.title || topTitle,
        extract: summary.extract,
        url: summary.content_urls?.desktop?.page || `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(topTitle)}`,
        thumbnail: summary.thumbnail?.source || null,
        lang: lang.toUpperCase(),
      };
    } catch {
      continue;
    }
  }
  return null;
}

async function fetchWikipediaSearchFallback(q: string): Promise<SearchResultItem[]> {
  try {
    const r = await fetch(
      `https://id.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(q)}&utf8=&format=json&srlimit=8`,
      {headers: {'User-Agent': USER_AGENT}},
    );
    if (!r.ok) return [];
    const data = (await r.json()) as {
      query?: {search?: {title: string; snippet: string}[]};
    };
    return (data.query?.search ?? []).map((item) => {
      const url = `https://id.wikipedia.org/wiki/${encodeURIComponent(item.title.replace(/ /g, '_'))}`;
      return {
        title: `${item.title} - Wikipedia bahasa Indonesia`,
        url,
        displayUrl: `id.wikipedia.org › wiki › ${item.title}`,
        domain: 'id.wikipedia.org',
        snippet: stripTags(item.snippet),
      };
    });
  } catch {
    return [];
  }
}

async function fetchNewsRss(q: string): Promise<SearchResultItem[]> {
  try {
    const endpoint = q
      ? `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=id&gl=ID&ceid=ID:id`
      : 'https://news.google.com/rss?hl=id&gl=ID&ceid=ID:id';
    const r = await fetch(endpoint, {headers: {'User-Agent': USER_AGENT}});
    if (!r.ok) return [];
    const xml = await r.text();
    const items = xml.split(/<item>/i).slice(1);
    const out: SearchResultItem[] = [];
    for (const chunk of items) {
      if (out.length >= 16) break;
      const titleMatch = chunk.match(/<title>([\s\S]*?)<\/title>/i);
      const linkMatch = chunk.match(/<link>([\s\S]*?)<\/link>/i);
      const dateMatch = chunk.match(/<pubDate>([\s\S]*?)<\/pubDate>/i);
      const sourceMatch = chunk.match(/<source[^>]*url="([^"]+)"[^>]*>([\s\S]*?)<\/source>/i);
      const rawTitle = titleMatch ? decodeHtmlEntities(titleMatch[1].replace(/<!\[CDATA\[|\]\]>/g, '')).trim() : '';
      const rawLink = linkMatch ? decodeHtmlEntities(linkMatch[1]).trim() : '';
      const source = sourceMatch ? stripTags(sourceMatch[2]) : 'Berita';
      const sourceUrl = sourceMatch?.[1] || rawLink;
      let domain = 'news.google.com';
      try {
        domain = new URL(sourceUrl).hostname.replace(/^www\./, '');
      } catch {
        domain = 'news.google.com';
      }
      if (!rawTitle || !/^https?:\/\//i.test(rawLink)) continue;
      out.push({
        title: rawTitle,
        url: rawLink,
        displayUrl: source,
        domain,
        source,
        pubDate: dateMatch ? dateMatch[1].trim() : '',
        snippet: `Laporan terbaru dari ${source}.`,
      });
    }
    return out;
  } catch {
    return [];
  }
}

async function fetchImageSearch(q: string): Promise<SearchResultItem[]> {
  const query = q || 'Indonesia landscape';
  const wikiHeaders = {'User-Agent': 'ChromeWebEdition/1.0 (https://example.org; web-reader)'};
  try {
    const api =
      `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6` +
      `&gsrlimit=20&gsrsearch=${encodeURIComponent(query)}&prop=imageinfo` +
      `&iiprop=url|size|mime&iiurlwidth=640&format=json`;
    const r = await fetch(api, {headers: wikiHeaders});
    if (r.ok) {
      const data = (await r.json()) as {
        query?: {
          pages?: Record<
            string,
            {
              title: string;
              imageinfo?: {
                url?: string;
                thumburl?: string;
                descriptionurl?: string;
                width?: number;
                height?: number;
                mime?: string;
              }[];
            }
          >;
        };
      };
      const pages = Object.values(data.query?.pages ?? {});
      const out: SearchResultItem[] = [];
      for (const p of pages) {
        const info = p.imageinfo?.[0];
        if (!info?.thumburl || !info.mime?.startsWith('image/')) continue;
        if (info.mime.includes('svg') || info.mime.includes('tiff')) continue;
        const cleanTitle = p.title.replace(/^File:/i, '').replace(/\.[a-z0-9]+$/i, '').replace(/_/g, ' ');
        out.push({
          title: cleanTitle,
          url: info.descriptionurl || info.url || info.thumburl,
          displayUrl: 'commons.wikimedia.org',
          domain: 'commons.wikimedia.org',
          snippet: `${info.width ?? 0} × ${info.height ?? 0}`,
          imageUrl: info.url || info.thumburl,
          thumbUrl: info.thumburl,
          width: info.width,
          height: info.height,
        });
      }
      if (out.length > 0) return out;
    }
  } catch {
    // Fallback below
  }

  // Fallback to Wikipedia pageimages (Indonesian + English)
  for (const lang of ['id', 'en']) {
    try {
      const wpApi =
        `https://${lang}.wikipedia.org/w/api.php?action=query&generator=search&gsrlimit=16` +
        `&gsrsearch=${encodeURIComponent(query)}&prop=pageimages|info&inprop=url&pithumbsize=640&format=json`;
      const wr = await fetch(wpApi, {headers: wikiHeaders});
      if (!wr.ok) continue;
      const wdata = (await wr.json()) as {
        query?: {
          pages?: Record<
            string,
            {
              title: string;
              fullurl?: string;
              thumbnail?: {source?: string; width?: number; height?: number};
            }
          >;
        };
      };
      const out: SearchResultItem[] = [];
      for (const p of Object.values(wdata.query?.pages ?? {})) {
        if (!p.thumbnail?.source) continue;
        out.push({
          title: p.title,
          url: p.fullurl || `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(p.title)}`,
          displayUrl: `${lang}.wikipedia.org`,
          domain: `${lang}.wikipedia.org`,
          snippet: `${p.thumbnail.width ?? 0} × ${p.thumbnail.height ?? 0}`,
          imageUrl: p.thumbnail.source,
          thumbUrl: p.thumbnail.source,
          width: p.thumbnail.width,
          height: p.thumbnail.height,
        });
      }
      if (out.length > 0) return out;
    } catch {
      continue;
    }
  }
  return [];
}

app.get('/api/search', async (req, res) => {
  const q = String(req.query['q'] ?? '').trim();
  const type = String(req.query['type'] ?? 'all').toLowerCase();

  try {
    if (type === 'news') {
      const results = await fetchNewsRss(q);
      res.json({query: q, type: 'news', results, knowledge: null});
      return;
    }

    if (type === 'images') {
      const results = await fetchImageSearch(q);
      res.json({query: q, type: 'images', results, knowledge: null});
      return;
    }

    if (!q) {
      res.json({query: '', type: 'all', results: [], knowledge: null});
      return;
    }

    const [ddgResults, knowledge] = await Promise.all([
      fetchDuckDuckGoResults(q),
      fetchWikipediaKnowledge(q),
    ]);

    let results = ddgResults;
    if (results.length === 0) {
      results = await fetchWikipediaSearchFallback(q);
    }

    res.json({
      query: q,
      type: 'all',
      results,
      knowledge,
      related: results
        .slice(0, 4)
        .map((r) => `${q} ${r.domain.split('.')[0]}`.trim())
        .filter((v, i, arr) => arr.indexOf(v) === i),
    });
  } catch (err) {
    res.status(500).json({
      query: q,
      type,
      results: [],
      knowledge: null,
      error: err instanceof Error ? err.message : 'Gagal memuat hasil penelusuran.',
    });
  }
});

/**
 * Serve static files from /browser
 */
app.use(
  express.static(browserDistFolder, {
    maxAge: '1y',
    index: false,
    redirect: false,
  }),
);

/**
 * Handle all other requests by rendering the Angular application.
 */
app.use((req, res, next) => {
  angularApp
    .handle(req)
    .then((response) =>
      response ? writeResponseToNodeResponse(response, res) : next(),
    )
    .catch(next);
});

if (isMainModule(import.meta.url) || process.env['pm_id']) {
  const port = process.env['PORT'] || 4000;
  app.listen(port, (error) => {
    if (error) {
      throw error;
    }
    console.log(`Node Express server listening on http://localhost:${port}`);
  });
}

export const reqHandler = createNodeRequestHandler(app);
