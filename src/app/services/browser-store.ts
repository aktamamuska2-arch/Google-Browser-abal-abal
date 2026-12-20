import {isPlatformBrowser} from '@angular/common';
import {Injectable, PLATFORM_ID, computed, effect, inject, signal} from '@angular/core';
import type {
  BookmarkItem,
  BrowserExtensions,
  BrowserSettings,
  BrowserTab,
  ClosedTabRecord,
  DownloadItem,
  HistoryItem,
  ShortcutItem,
  TabGroup,
  TabGroupColor,
} from '../models/browser.models';
import {
  extractDomain,
  getFaviconApiUrl,
  getInternalTitle,
  isInternalUrl,
  isNewTabUrl,
  resolveOmniboxInput,
} from '../utils/url.utils';

const STORAGE_KEY = 'chrome_clone_state_v1';

const DEFAULT_BOOKMARKS: BookmarkItem[] = [
  {
    id: 'bm-wiki',
    title: 'Wikipedia Indonesia',
    url: 'https://id.wikipedia.org/wiki/Halaman_Utama',
    folder: 'bar',
    createdAt: 1700000001000,
  },
  {
    id: 'bm-bbc',
    title: 'BBC Indonesia',
    url: 'https://www.bbc.com/indonesia',
    folder: 'bar',
    createdAt: 1700000002000,
  },
  {
    id: 'bm-hn',
    title: 'Hacker News',
    url: 'https://news.ycombinator.com',
    folder: 'bar',
    createdAt: 1700000003000,
  },
  {
    id: 'bm-mdn',
    title: 'MDN Web Docs',
    url: 'https://developer.mozilla.org/en-US/',
    folder: 'bar',
    createdAt: 1700000004000,
  },
  {
    id: 'bm-news',
    title: 'Berita Utama',
    url: 'chrome://search?type=news',
    folder: 'bar',
    createdAt: 1700000005000,
  },
  {
    id: 'bm-images',
    title: 'Galeri Gambar',
    url: 'chrome://search?type=images&q=Indonesia',
    folder: 'bar',
    createdAt: 1700000006000,
  },
  {
    id: 'bm-github',
    title: 'GitHub',
    url: 'https://github.com/explore',
    folder: 'other',
    createdAt: 1700000007000,
  },
];

const DEFAULT_SHORTCUTS: ShortcutItem[] = [
  {id: 'sc-wiki', title: 'Wikipedia', url: 'https://id.wikipedia.org/wiki/Halaman_Utama'},
  {id: 'sc-bbc', title: 'BBC Indonesia', url: 'https://www.bbc.com/indonesia'},
  {id: 'sc-news', title: 'Berita Hari Ini', url: 'chrome://search?type=news'},
  {id: 'sc-hn', title: 'Hacker News', url: 'https://news.ycombinator.com'},
  {id: 'sc-mdn', title: 'MDN Docs', url: 'https://developer.mozilla.org/en-US/'},
  {id: 'sc-img', title: 'Gambar', url: 'chrome://search?type=images&q=Alam+Indonesia'},
  {id: 'sc-example', title: 'Example.com', url: 'https://example.com'},
];

const DEFAULT_SETTINGS: BrowserSettings = {
  themeMode: 'light',
  colorTheme: 'classic',
  showBookmarkBar: true,
  showHomeButton: true,
  showShortcuts: true,
  wallpaperUrl: '',
  defaultSearchEngine: 'google',
  zoomLevel: 100,
};

const DEFAULT_EXTENSIONS: BrowserExtensions = {
  adblock: true,
  darkPages: false,
  autoReader: false,
};

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function createTab(url = 'chrome://newtab', incognito = false, groupId: string | null = null): BrowserTab {
  const title = getInternalTitle(url, incognito);
  const internal = isInternalUrl(url);
  return {
    id: makeId('tab'),
    url,
    title,
    favicon: internal ? '' : getFaviconApiUrl(url),
    loading: !internal,
    pinned: false,
    muted: false,
    groupId,
    history: [url],
    historyIndex: 0,
    reloadKey: 0,
    readerMode: false,
    incognito,
  };
}

interface PersistedData {
  bookmarks?: BookmarkItem[];
  shortcuts?: ShortcutItem[];
  history?: HistoryItem[];
  downloads?: DownloadItem[];
  settings?: Partial<BrowserSettings>;
  extensions?: Partial<BrowserExtensions>;
}

@Injectable({providedIn: 'root'})
export class BrowserStore {
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  readonly tabs = signal<BrowserTab[]>([createTab('chrome://newtab', false)]);
  readonly activeTabId = signal<string>('');
  readonly incognitoMode = signal(false);
  readonly incognitoTabs = signal<BrowserTab[]>([]);
  readonly activeIncognitoTabId = signal<string>('');

  readonly groups = signal<TabGroup[]>([]);
  readonly closedTabs = signal<ClosedTabRecord[]>([]);

  readonly bookmarks = signal<BookmarkItem[]>(DEFAULT_BOOKMARKS);
  readonly shortcuts = signal<ShortcutItem[]>(DEFAULT_SHORTCUTS);
  readonly history = signal<HistoryItem[]>([]);
  readonly downloads = signal<DownloadItem[]>([]);
  readonly settings = signal<BrowserSettings>(DEFAULT_SETTINGS);
  readonly extensions = signal<BrowserExtensions>(DEFAULT_EXTENSIONS);

  readonly customizeDrawerOpen = signal(false);
  readonly findBarOpen = signal(false);
  readonly findQuery = signal('');
  readonly statusHoverUrl = signal('');
  readonly toastMessage = signal<string | null>(null);
  private toastTimer: ReturnType<typeof setTimeout> | null = null;

  readonly currentTabs = computed(() =>
    this.incognitoMode() ? this.incognitoTabs() : this.tabs(),
  );

  readonly currentActiveTabId = computed(() =>
    this.incognitoMode() ? this.activeIncognitoTabId() : this.activeTabId(),
  );

  readonly activeTab = computed<BrowserTab | null>(() => {
    const list = this.currentTabs();
    const id = this.currentActiveTabId();
    return list.find((t) => t.id === id) ?? list[0] ?? null;
  });

  readonly bookmarkBarItems = computed(() =>
    this.bookmarks().filter((b) => b.folder === 'bar'),
  );

  readonly canGoBack = computed(() => {
    const tab = this.activeTab();
    return !!tab && tab.historyIndex > 0;
  });

  readonly canGoForward = computed(() => {
    const tab = this.activeTab();
    return !!tab && tab.historyIndex < tab.history.length - 1;
  });

  readonly activeTabIsBookmarked = computed(() => {
    const tab = this.activeTab();
    if (!tab || isNewTabUrl(tab.url)) return false;
    return this.bookmarks().some((b) => b.url === tab.url);
  });

  constructor() {
    const initial = this.tabs()[0];
    this.activeTabId.set(initial.id);

    if (this.isBrowser) {
      this.loadFromStorage();
      effect(() => {
        this.applyThemeClasses();
      });
      effect(() => {
        this.persistToStorage();
      });
    }
  }

  private loadFromStorage(): void {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as PersistedData;
      if (Array.isArray(parsed.bookmarks) && parsed.bookmarks.length > 0) {
        this.bookmarks.set(parsed.bookmarks);
      }
      if (Array.isArray(parsed.shortcuts)) {
        this.shortcuts.set(parsed.shortcuts);
      }
      if (Array.isArray(parsed.history)) {
        this.history.set(parsed.history.slice(0, 500));
      }
      if (Array.isArray(parsed.downloads)) {
        this.downloads.set(parsed.downloads.slice(0, 100));
      }
      if (parsed.settings) {
        this.settings.set({...DEFAULT_SETTINGS, ...parsed.settings});
      }
      if (parsed.extensions) {
        this.extensions.set({...DEFAULT_EXTENSIONS, ...parsed.extensions});
      }
    } catch {
      // Ignore corrupt storage
    }
  }

  private persistToStorage(): void {
    const payload: PersistedData = {
      bookmarks: this.bookmarks(),
      shortcuts: this.shortcuts(),
      history: this.history().slice(0, 500),
      downloads: this.downloads().slice(0, 100),
      settings: this.settings(),
      extensions: this.extensions(),
    };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore quota errors
    }
  }

  private applyThemeClasses(): void {
    const s = this.settings();
    const inc = this.incognitoMode();
    const root = document.documentElement;
    root.classList.remove(
      'dark',
      'incognito',
      'theme-classic',
      'theme-sage',
      'theme-lavender',
      'theme-graphite',
      'theme-terracotta',
      'theme-sky',
    );
    if (inc) {
      root.classList.add('incognito', 'dark');
    } else {
      if (s.themeMode === 'dark') {
        root.classList.add('dark');
      }
      if (s.colorTheme !== 'classic') {
        root.classList.add(`theme-${s.colorTheme}`);
      }
    }
  }

  showToast(message: string): void {
    this.toastMessage.set(message);
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      this.toastMessage.set(null);
    }, 2600);
  }

  private updateTabList(updater: (list: BrowserTab[]) => BrowserTab[], incognito = this.incognitoMode()): void {
    if (incognito) {
      this.incognitoTabs.update(updater);
    } else {
      this.tabs.update(updater);
    }
  }

  private setActiveId(id: string, incognito = this.incognitoMode()): void {
    if (incognito) {
      this.activeIncognitoTabId.set(id);
    } else {
      this.activeTabId.set(id);
    }
  }

  // ---------- Tab Management ----------
  newTab(url = 'chrome://newtab', activate = true, groupId: string | null = null): string {
    const inc = this.incognitoMode();
    const resolved = url === 'chrome://newtab' ? url : resolveOmniboxInput(url, this.settings().defaultSearchEngine);
    const tab = createTab(resolved, inc, groupId);
    if (this.extensions().autoReader && !isInternalUrl(resolved)) {
      tab.readerMode = true;
    }
    this.updateTabList((list) => [...list, tab], inc);
    if (activate) {
      this.setActiveId(tab.id, inc);
      this.statusHoverUrl.set('');
    }
    if (!inc && !isInternalUrl(resolved)) {
      this.recordHistory(resolved, tab.title);
    }
    return tab.id;
  }

  openNewTabNextTo(tabId: string, url = 'chrome://newtab'): void {
    const inc = this.incognitoMode();
    const list = this.currentTabs();
    const idx = list.findIndex((t) => t.id === tabId);
    const targetGroup = idx >= 0 ? list[idx].groupId : null;
    const tab = createTab(url, inc, targetGroup);
    this.updateTabList((arr) => {
      const next = [...arr];
      next.splice(idx >= 0 ? idx + 1 : next.length, 0, tab);
      return next;
    }, inc);
    this.setActiveId(tab.id, inc);
  }

  duplicateTab(tabId: string): void {
    const inc = this.incognitoMode();
    const list = this.currentTabs();
    const idx = list.findIndex((t) => t.id === tabId);
    if (idx === -1) return;
    const orig = list[idx];
    const copy: BrowserTab = {
      ...orig,
      id: makeId('tab'),
      history: [...orig.history],
      reloadKey: orig.reloadKey + 1,
    };
    this.updateTabList((arr) => {
      const next = [...arr];
      next.splice(idx + 1, 0, copy);
      return next;
    }, inc);
    this.setActiveId(copy.id, inc);
  }

  selectTab(tabId: string): void {
    this.setActiveId(tabId);
    this.statusHoverUrl.set('');
    const tab = this.activeTab();
    if (tab && this.isBrowser) {
      document.title = `${tab.title || 'Tab baru'} - Google Chrome`;
    }
  }

  selectTabByIndex(index: number): void {
    const list = this.currentTabs();
    if (index === 8 && list.length > 0) {
      this.selectTab(list[list.length - 1].id);
      return;
    }
    if (list[index]) {
      this.selectTab(list[index].id);
    }
  }

  closeTab(tabId: string): void {
    const inc = this.incognitoMode();
    const list = this.currentTabs();
    const idx = list.findIndex((t) => t.id === tabId);
    if (idx === -1) return;
    const closing = list[idx];

    if (!inc && !isNewTabUrl(closing.url)) {
      this.closedTabs.update((prev) =>
        [{url: closing.url, title: closing.title, favicon: closing.favicon, closedAt: Date.now()}, ...prev].slice(0, 15),
      );
    }

    const remaining = list.filter((t) => t.id !== tabId);
    if (remaining.length === 0) {
      if (inc) {
        this.exitIncognito();
        return;
      }
      const fresh = createTab('chrome://newtab', false);
      this.tabs.set([fresh]);
      this.activeTabId.set(fresh.id);
      return;
    }

    this.updateTabList(() => remaining, inc);
    if (this.currentActiveTabId() === tabId) {
      const nextIdx = Math.min(idx, remaining.length - 1);
      this.setActiveId(remaining[nextIdx].id, inc);
    }
  }

  closeOtherTabs(tabId: string): void {
    const inc = this.incognitoMode();
    const target = this.currentTabs().find((t) => t.id === tabId);
    if (!target) return;
    this.updateTabList((list) => list.filter((t) => t.id === tabId || t.pinned), inc);
    this.setActiveId(tabId, inc);
  }

  reopenClosedTab(): void {
    const recent = this.closedTabs();
    if (recent.length === 0) {
      this.showToast('Tidak ada tab yang baru saja ditutup');
      return;
    }
    const [first, ...rest] = recent;
    this.closedTabs.set(rest);
    if (this.incognitoMode()) {
      this.incognitoMode.set(false);
    }
    this.newTab(first.url, true);
  }

  togglePinTab(tabId: string): void {
    this.updateTabList((list) => {
      const updated = list.map((t) => (t.id === tabId ? {...t, pinned: !t.pinned} : t));
      const pinned = updated.filter((t) => t.pinned);
      const unpinned = updated.filter((t) => !t.pinned);
      return [...pinned, ...unpinned];
    });
  }

  toggleMuteTab(tabId: string): void {
    this.updateTabList((list) =>
      list.map((t) => (t.id === tabId ? {...t, muted: !t.muted} : t)),
    );
  }

  reorderTabs(fromId: string, toId: string): void {
    if (fromId === toId) return;
    this.updateTabList((list) => {
      const fromIdx = list.findIndex((t) => t.id === fromId);
      const toIdx = list.findIndex((t) => t.id === toId);
      if (fromIdx === -1 || toIdx === -1) return list;
      const next = [...list];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      return next;
    });
  }

  // ---------- Tab Groups ----------
  createGroupForTab(tabId: string, title = 'Grup baru', color: TabGroupColor = 'blue'): void {
    const group: TabGroup = {id: makeId('grp'), title, color, collapsed: false};
    this.groups.update((g) => [...g, group]);
    this.updateTabList((list) =>
      list.map((t) => (t.id === tabId ? {...t, groupId: group.id} : t)),
    );
  }

  removeTabFromGroup(tabId: string): void {
    this.updateTabList((list) =>
      list.map((t) => (t.id === tabId ? {...t, groupId: null} : t)),
    );
  }

  toggleGroupCollapsed(groupId: string): void {
    this.groups.update((list) =>
      list.map((g) => (g.id === groupId ? {...g, collapsed: !g.collapsed} : g)),
    );
  }

  updateGroup(groupId: string, patch: Partial<Pick<TabGroup, 'title' | 'color'>>): void {
    this.groups.update((list) =>
      list.map((g) => (g.id === groupId ? {...g, ...patch} : g)),
    );
  }

  ungroup(groupId: string): void {
    this.updateTabList((list) =>
      list.map((t) => (t.groupId === groupId ? {...t, groupId: null} : t)),
    );
    this.groups.update((list) => list.filter((g) => g.id !== groupId));
  }

  // ---------- Incognito Mode ----------
  openIncognitoWindow(): void {
    this.incognitoMode.set(true);
    if (this.incognitoTabs().length === 0) {
      const tab = createTab('chrome://newtab', true);
      this.incognitoTabs.set([tab]);
      this.activeIncognitoTabId.set(tab.id);
    }
    this.showToast('Mode Penyamaran aktif — histori tidak disimpan');
  }

  exitIncognito(): void {
    this.incognitoMode.set(false);
    this.incognitoTabs.set([]);
    this.activeIncognitoTabId.set('');
    this.showToast('Kembali ke jendela Chrome normal');
  }

  // ---------- Navigation ----------
  navigate(rawInput: string, tabId?: string, pushHistory = true): void {
    const targetId = tabId ?? this.currentActiveTabId();
    const resolved = resolveOmniboxInput(rawInput, this.settings().defaultSearchEngine);
    const internal = isInternalUrl(resolved);
    const title = getInternalTitle(resolved, this.incognitoMode());

    this.updateTabList((list) =>
      list.map((t) => {
        if (t.id !== targetId) return t;
        let history = t.history;
        let historyIndex = t.historyIndex;
        if (pushHistory && t.url !== resolved) {
          history = [...t.history.slice(0, t.historyIndex + 1), resolved];
          historyIndex = history.length - 1;
        }
        return {
          ...t,
          url: resolved,
          title,
          favicon: internal ? '' : getFaviconApiUrl(resolved),
          loading: !internal,
          history,
          historyIndex,
          reloadKey: t.reloadKey + 1,
          readerMode: !internal && this.extensions().autoReader,
          lastError: undefined,
        };
      }),
    );

    if (!this.incognitoMode() && !isNewTabUrl(resolved) && !internal) {
      this.recordHistory(resolved, title);
    } else if (!this.incognitoMode() && resolved.startsWith('chrome://search?q=')) {
      this.recordHistory(resolved, title);
    }

    if (this.isBrowser && targetId === this.currentActiveTabId()) {
      document.title = `${title} - Google Chrome`;
    }
  }

  goBack(): void {
    const tab = this.activeTab();
    if (!tab || tab.historyIndex <= 0) return;
    const nextIdx = tab.historyIndex - 1;
    const nextUrl = tab.history[nextIdx];
    const internal = isInternalUrl(nextUrl);
    this.updateTabList((list) =>
      list.map((t) =>
        t.id === tab.id
          ? {
              ...t,
              url: nextUrl,
              title: getInternalTitle(nextUrl, this.incognitoMode()),
              favicon: internal ? '' : getFaviconApiUrl(nextUrl),
              loading: !internal,
              historyIndex: nextIdx,
              reloadKey: t.reloadKey + 1,
              readerMode: false,
            }
          : t,
      ),
    );
  }

  goForward(): void {
    const tab = this.activeTab();
    if (!tab || tab.historyIndex >= tab.history.length - 1) return;
    const nextIdx = tab.historyIndex + 1;
    const nextUrl = tab.history[nextIdx];
    const internal = isInternalUrl(nextUrl);
    this.updateTabList((list) =>
      list.map((t) =>
        t.id === tab.id
          ? {
              ...t,
              url: nextUrl,
              title: getInternalTitle(nextUrl, this.incognitoMode()),
              favicon: internal ? '' : getFaviconApiUrl(nextUrl),
              loading: !internal,
              historyIndex: nextIdx,
              reloadKey: t.reloadKey + 1,
              readerMode: false,
            }
          : t,
      ),
    );
  }

  reloadTab(tabId?: string): void {
    const id = tabId ?? this.currentActiveTabId();
    this.updateTabList((list) =>
      list.map((t) => {
        if (t.id !== id) return t;
        const internal = isInternalUrl(t.url);
        return {...t, reloadKey: t.reloadKey + 1, loading: !internal};
      }),
    );
  }

  stopLoading(tabId?: string): void {
    const id = tabId ?? this.currentActiveTabId();
    this.updateTabList((list) =>
      list.map((t) => (t.id === id ? {...t, loading: false} : t)),
    );
  }

  toggleReaderMode(tabId?: string, forceValue?: boolean): void {
    const id = tabId ?? this.currentActiveTabId();
    this.updateTabList((list) =>
      list.map((t) => {
        if (t.id !== id || isInternalUrl(t.url)) return t;
        return {...t, readerMode: forceValue ?? !t.readerMode, loading: false};
      }),
    );
  }

  updateTabMeta(tabId: string, meta: {title?: string; favicon?: string; loading?: boolean; url?: string}): void {
    this.updateTabList((list) =>
      list.map((t) => {
        if (t.id !== tabId) return t;
        const nextTitle = meta.title && meta.title.trim() ? meta.title.trim() : t.title;
        const nextFav = meta.url ? getFaviconApiUrl(meta.url) : t.favicon;
        return {
          ...t,
          title: nextTitle,
          favicon: nextFav || t.favicon,
          loading: meta.loading ?? t.loading,
        };
      }),
    );
    const tab = this.activeTab();
    if (this.isBrowser && tab?.id === tabId && meta.title) {
      document.title = `${meta.title} - Google Chrome`;
    }
    if (!this.incognitoMode() && meta.title && meta.url && !isInternalUrl(meta.url)) {
      this.history.update((items) =>
        items.map((h, i) => (i === 0 && h.url === meta.url ? {...h, title: meta.title!} : h)),
      );
    }
  }

  // ---------- Bookmarks ----------
  addBookmark(title: string, url: string, folder: 'bar' | 'other' = 'bar'): void {
    const cleanUrl = url.trim();
    if (!cleanUrl) return;
    const existing = this.bookmarks().find((b) => b.url === cleanUrl);
    if (existing) {
      this.updateBookmark(existing.id, {title: title.trim() || existing.title, folder});
      return;
    }
    this.bookmarks.update((list) => [
      ...list,
      {
        id: makeId('bm'),
        title: title.trim() || extractDomain(cleanUrl) || cleanUrl,
        url: cleanUrl,
        folder,
        createdAt: Date.now(),
      },
    ]);
    this.showToast('Bookmark ditambahkan');
  }

  updateBookmark(id: string, patch: Partial<Pick<BookmarkItem, 'title' | 'url' | 'folder'>>): void {
    this.bookmarks.update((list) =>
      list.map((b) => (b.id === id ? {...b, ...patch} : b)),
    );
  }

  removeBookmark(id: string): void {
    this.bookmarks.update((list) => list.filter((b) => b.id !== id));
    this.showToast('Bookmark dihapus');
  }

  removeBookmarkByUrl(url: string): void {
    this.bookmarks.update((list) => list.filter((b) => b.url !== url));
    this.showToast('Bookmark dihapus');
  }

  // ---------- Shortcuts ----------
  addShortcut(title: string, rawUrl: string): void {
    const url = resolveOmniboxInput(rawUrl, this.settings().defaultSearchEngine);
    this.shortcuts.update((list) => [
      ...list,
      {id: makeId('sc'), title: title.trim() || extractDomain(url) || url, url},
    ]);
  }

  updateShortcut(id: string, title: string, rawUrl: string): void {
    const url = resolveOmniboxInput(rawUrl, this.settings().defaultSearchEngine);
    this.shortcuts.update((list) =>
      list.map((s) => (s.id === id ? {...s, title: title.trim() || s.title, url} : s)),
    );
  }

  removeShortcut(id: string): void {
    this.shortcuts.update((list) => list.filter((s) => s.id !== id));
  }

  // ---------- History ----------
  private recordHistory(url: string, title: string): void {
    const domain = isInternalUrl(url) ? 'chrome://search' : extractDomain(url);
    const entry: HistoryItem = {
      id: makeId('hist'),
      title: title || domain || url,
      url,
      domain,
      visitedAt: Date.now(),
    };
    this.history.update((items) => {
      const deduped =
        items[0]?.url === url && Date.now() - items[0].visitedAt < 10000
          ? items.slice(1)
          : items;
      return [entry, ...deduped].slice(0, 500);
    });
  }

  deleteHistoryItem(id: string): void {
    this.history.update((items) => items.filter((h) => h.id !== id));
  }

  clearHistory(): void {
    this.history.set([]);
    this.showToast('Histori penjelajahan dihapus');
  }

  // ---------- Downloads ----------
  saveCurrentPage(): void {
    const tab = this.activeTab();
    if (!tab || isInternalUrl(tab.url)) {
      this.showToast('Halaman internal tidak dapat disimpan');
      return;
    }
    const domain = extractDomain(tab.url) || 'halaman';
    const filename = `${domain.replace(/[^a-zA-Z0-9.-]/g, '_')}.html`;
    const record: DownloadItem = {
      id: makeId('dl'),
      filename,
      url: tab.url,
      domain,
      sizeLabel: 'HTML',
      downloadedAt: Date.now(),
      status: 'complete',
    };
    this.downloads.update((list) => [record, ...list].slice(0, 100));
    if (this.isBrowser) {
      const a = document.createElement('a');
      a.href = `/api/download?url=${encodeURIComponent(tab.url)}`;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
    }
    this.showToast(`Menyimpan ${filename}`);
  }

  clearDownloads(): void {
    this.downloads.set([]);
  }

  // ---------- Settings & Extensions ----------
  updateSettings(patch: Partial<BrowserSettings>): void {
    this.settings.update((s) => ({...s, ...patch}));
  }

  toggleExtension(key: keyof BrowserExtensions): void {
    this.extensions.update((e) => ({...e, [key]: !e[key]}));
    const tab = this.activeTab();
    if (tab && !isInternalUrl(tab.url)) {
      this.reloadTab(tab.id);
    }
  }

  adjustZoom(delta: number): void {
    const steps = [50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200];
    const current = this.settings().zoomLevel;
    const idx = steps.findIndex((s) => s >= current);
    const baseIdx = idx === -1 ? 5 : idx;
    const nextIdx = Math.max(0, Math.min(steps.length - 1, baseIdx + delta));
    this.updateSettings({zoomLevel: steps[nextIdx]});
  }

  resetZoom(): void {
    this.updateSettings({zoomLevel: 100});
  }

  copyCurrentUrl(): void {
    const tab = this.activeTab();
    if (!tab || !this.isBrowser) return;
    navigator.clipboard
      ?.writeText(tab.url)
      .then(() => this.showToast('Link disalin'))
      .catch(() => this.showToast('Gagal menyalin link'));
  }

  toggleFullscreen(): void {
    if (!this.isBrowser) return;
    if (!document.fullscreenElement) {
      void document.documentElement.requestFullscreen?.().catch(() => undefined);
    } else {
      void document.exitFullscreen?.().catch(() => undefined);
    }
  }
}
