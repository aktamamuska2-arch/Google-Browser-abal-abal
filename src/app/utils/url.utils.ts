import type {SearchEngineId} from '../models/browser.models';

export const INTERNAL_PREFIX = 'chrome://';

export function isInternalUrl(url: string): boolean {
  return url.startsWith(INTERNAL_PREFIX);
}

export function isNewTabUrl(url: string): boolean {
  return url === 'chrome://newtab' || url === '' || url === 'about:blank';
}

export function isSearchUrl(url: string): boolean {
  return url.startsWith('chrome://search');
}

export function parseSearchUrl(url: string): {q: string; type: 'all' | 'news' | 'images'} {
  if (!isSearchUrl(url)) return {q: '', type: 'all'};
  const idx = url.indexOf('?');
  if (idx === -1) return {q: '', type: 'all'};
  const params = new URLSearchParams(url.slice(idx + 1));
  const rawType = (params.get('type') || 'all').toLowerCase();
  const type: 'all' | 'news' | 'images' =
    rawType === 'news' || rawType === 'images' ? rawType : 'all';
  return {q: params.get('q') || '', type};
}

export function buildSearchUrl(q: string, type: 'all' | 'news' | 'images' = 'all'): string {
  const params = new URLSearchParams();
  if (q.trim()) params.set('q', q.trim());
  if (type !== 'all') params.set('type', type);
  const qs = params.toString();
  return qs ? `chrome://search?${qs}` : 'chrome://search';
}

export function resolveOmniboxInput(raw: string, engine: SearchEngineId = 'google'): string {
  const input = raw.trim();
  if (!input) return 'chrome://newtab';
  if (input.startsWith('chrome://')) return input;
  if (/^https?:\/\//i.test(input)) return input;

  // Detect domain / URL pattern (no spaces, contains a dot and valid TLD)
  const looksLikeHost =
    !input.includes(' ') &&
    /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z]{2,})+(:\d+)?(\/.*)?$/i.test(input);
  if (looksLikeHost) {
    return `https://${input}`;
  }

  if (engine === 'wikipedia') {
    return `https://id.wikipedia.org/wiki/Special:Search?search=${encodeURIComponent(input)}`;
  }
  return buildSearchUrl(input, 'all');
}

export function looksLikeUrl(raw: string): boolean {
  const input = raw.trim();
  if (!input) return false;
  if (input.startsWith('chrome://') || /^https?:\/\//i.test(input)) return true;
  return (
    !input.includes(' ') &&
    /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z]{2,})+(:\d+)?(\/.*)?$/i.test(input)
  );
}

export function extractDomain(url: string): string {
  if (!url || isInternalUrl(url)) return '';
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

export function getDisplayUrlParts(url: string): {protocol: string; host: string; path: string} {
  if (!url || isNewTabUrl(url)) return {protocol: '', host: '', path: ''};
  if (isInternalUrl(url)) {
    const clean = url.replace('chrome://', '');
    return {protocol: 'chrome://', host: clean, path: ''};
  }
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./, '');
    const path = `${parsed.pathname === '/' ? '' : parsed.pathname}${parsed.search}${parsed.hash}`;
    return {protocol: parsed.protocol + '//', host, path};
  } catch {
    return {protocol: '', host: url, path: ''};
  }
}

export function getFaviconApiUrl(url: string): string {
  const domain = extractDomain(url);
  if (!domain) return '';
  return `/api/favicon?domain=${encodeURIComponent(domain)}`;
}

export function buildProxyIframeUrl(
  targetUrl: string,
  opts: {adblock: boolean; dark: boolean},
): string {
  const params = new URLSearchParams({url: targetUrl});
  if (opts.adblock) params.set('adblock', '1');
  if (opts.dark) params.set('dark', '1');
  return `/api/proxy?${params.toString()}`;
}

export function getInternalTitle(url: string, incognito = false): string {
  if (isNewTabUrl(url)) return incognito ? 'Tab Samaran Baru' : 'Tab baru';
  if (isSearchUrl(url)) {
    const {q, type} = parseSearchUrl(url);
    if (type === 'news' && !q) return 'Berita Terbaru - Penelusuran';
    if (type === 'images' && !q) return 'Gambar - Penelusuran';
    return q ? `${q} - Penelusuran Google` : 'Penelusuran';
  }
  if (url === 'chrome://history') return 'Histori';
  if (url === 'chrome://bookmarks') return 'Pengelola bookmark';
  if (url === 'chrome://downloads') return 'Download';
  if (url === 'chrome://settings') return 'Setelan';
  if (url === 'chrome://about') return 'Tentang Chrome';
  return extractDomain(url) || url;
}

export function formatRelativeTime(timestamp: number): string {
  const diffSec = Math.floor((Date.now() - timestamp) / 1000);
  if (diffSec < 60) return 'Baru saja';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} mnt lalu`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} jam lalu`;
  const d = new Date(timestamp);
  return d.toLocaleDateString('id-ID', {day: 'numeric', month: 'short', year: 'numeric'});
}

export function formatTimeClock(timestamp: number): string {
  const d = new Date(timestamp);
  return d.toLocaleTimeString('id-ID', {hour: '2-digit', minute: '2-digit'});
}

export function getDateBucket(timestamp: number): string {
  const d = new Date(timestamp);
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startYesterday = startToday - 86400000;
  if (timestamp >= startToday) {
    return `Hari ini — ${d.toLocaleDateString('id-ID', {weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'})}`;
  }
  if (timestamp >= startYesterday) {
    return `Kemarin — ${d.toLocaleDateString('id-ID', {weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'})}`;
  }
  return d.toLocaleDateString('id-ID', {weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'});
}

export function isValidHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function domainInitial(url: string): string {
  const d = extractDomain(url);
  if (!d) return 'C';
  return d.charAt(0).toUpperCase();
}

export function isYouTubeBrowserUrl(url: string): boolean {
  if (!url || isInternalUrl(url)) return false;
  try {
    const h = new URL(url).hostname.toLowerCase();
    return (
      h === 'youtube.com' ||
      h === 'www.youtube.com' ||
      h === 'm.youtube.com' ||
      h === 'music.youtube.com' ||
      h === 'youtu.be'
    );
  } catch {
    return false;
  }
}
