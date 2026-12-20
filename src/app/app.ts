import {isPlatformBrowser} from '@angular/common';
import {HttpClient} from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  PLATFORM_ID,
  computed,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import {FormControl, FormGroup, ReactiveFormsModule} from '@angular/forms';
import {MatIconModule} from '@angular/material/icon';
import {DomSanitizer, type SafeResourceUrl} from '@angular/platform-browser';
import {TAB_GROUP_COLORS, type BrowserTab, type TabGroupColor} from './models/browser.models';
import {BrowserStore} from './services/browser-store';
import {
  buildProxyIframeUrl,
  extractDomain,
  getDisplayUrlParts,
  isInternalUrl,
  isNewTabUrl,
  isSearchUrl,
  isValidHttpUrl,
  isYouTubeBrowserUrl,
  looksLikeUrl,
} from './utils/url.utils';
import {CustomizeDrawer} from './components/customize-drawer';
import {FaviconBadge} from './components/favicon-badge';
import {BookmarksPage, DownloadsPage, HistoryPage, SettingsPage} from './components/internal-pages';
import {NewTabPage} from './components/new-tab-page';
import {ReaderView} from './components/reader-view';
import {SearchResultsPage} from './components/search-results-page';
import {YoutubeView} from './components/youtube-view';

interface OmniboxSuggestion {
  kind: 'search' | 'url' | 'history' | 'bookmark';
  label: string;
  sublabel?: string;
  value: string;
}

@Component({
  selector: 'app-root',
  imports: [
    ReactiveFormsModule,
    MatIconModule,
    FaviconBadge,
    NewTabPage,
    SearchResultsPage,
    ReaderView,
    HistoryPage,
    BookmarksPage,
    DownloadsPage,
    SettingsPage,
    CustomizeDrawer,
    YoutubeView,
  ],
  templateUrl: './app.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(window:keydown)': 'onGlobalKeydown($event)',
    '(window:message)': 'onIframeMessage($event)',
    '(window:click)': 'onGlobalClick()',
  },
})
export class App {
  protected readonly store = inject(BrowserStore);
  private readonly http = inject(HttpClient);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  private readonly omniboxInputRef = viewChild<ElementRef<HTMLInputElement>>('omniboxInput');
  private readonly findInputRef = viewChild<ElementRef<HTMLInputElement>>('findInput');

  protected readonly omniboxCtrl = new FormControl('', {nonNullable: true});
  protected readonly findCtrl = new FormControl('', {nonNullable: true});

  protected readonly bookmarkForm = new FormGroup({
    title: new FormControl('', {nonNullable: true}),
    folder: new FormControl<'bar' | 'other'>('bar', {nonNullable: true}),
  });

  // UI Popovers & Overlays
  protected readonly omniboxFocused = signal(false);
  protected readonly omniboxActiveIdx = signal(-1);
  protected readonly remoteSuggestions = signal<string[]>([]);
  protected readonly tabSearchOpen = signal(false);
  protected readonly tabSearchCtrl = new FormControl('', {nonNullable: true});
  protected readonly tabSearchText = signal('');
  protected readonly menuOpen = signal(false);
  protected readonly extensionsOpen = signal(false);
  protected readonly downloadsOpen = signal(false);
  protected readonly profileOpen = signal(false);
  protected readonly siteInfoOpen = signal(false);
  protected readonly bookmarkPopoverOpen = signal(false);

  // Tab context menu & drag state
  protected readonly contextMenu = signal<{tab: BrowserTab; x: number; y: number} | null>(null);
  protected readonly draggedTabId = signal<string | null>(null);
  protected readonly dragOverTabId = signal<string | null>(null);

  protected readonly groupColors = Object.entries(TAB_GROUP_COLORS) as [
    TabGroupColor,
    {label: string; hex: string; bg: string},
  ][];

  // Cached SafeResourceUrls so iframes never flicker/reload on unrelated signal updates
  private readonly proxyUrlCache = new Map<string, SafeResourceUrl>();
  private suggestTimer: ReturnType<typeof setTimeout> | null = null;

  protected readonly activeTab = this.store.activeTab;

  protected readonly displayParts = computed(() => {
    const tab = this.activeTab();
    if (!tab) return {protocol: '', host: '', path: ''};
    return getDisplayUrlParts(tab.url);
  });

  protected readonly activeIsInternal = computed(() => {
    const tab = this.activeTab();
    return !tab || isInternalUrl(tab.url);
  });

  protected readonly activeIsNewTab = computed(() => {
    const tab = this.activeTab();
    return !tab || isNewTabUrl(tab.url);
  });

  protected readonly activeIsSearch = computed(() => {
    const tab = this.activeTab();
    return !!tab && isSearchUrl(tab.url);
  });

  protected readonly activeIsYouTube = computed(() => {
    const tab = this.activeTab();
    return !!tab && !tab.readerMode && isYouTubeBrowserUrl(tab.url);
  });

  protected readonly activeExternalTabs = computed(() =>
    this.store.currentTabs().filter((t) => !isInternalUrl(t.url) && !t.readerMode && !isYouTubeBrowserUrl(t.url)),
  );

  protected readonly activeDomain = computed(() => {
    const tab = this.activeTab();
    return tab ? extractDomain(tab.url) : '';
  });

  protected readonly omniboxSuggestions = computed<OmniboxSuggestion[]>(() => {
    const raw = this.omniboxCtrl.value.trim();
    const out: OmniboxSuggestion[] = [];
    if (!raw) {
      for (const h of this.store.history().slice(0, 5)) {
        out.push({kind: 'history', label: h.title, sublabel: h.domain, value: h.url});
      }
      if (out.length === 0) {
        for (const bm of this.store.bookmarkBarItems().slice(0, 5)) {
          out.push({kind: 'bookmark', label: bm.title, sublabel: extractDomain(bm.url) || 'chrome', value: bm.url});
        }
      }
      return out;
    }

    if (looksLikeUrl(raw)) {
      const target = raw.startsWith('http') || raw.startsWith('chrome://') ? raw : `https://${raw}`;
      out.push({kind: 'url', label: raw, sublabel: 'Buka situs web', value: target});
    } else {
      out.push({kind: 'search', label: raw, sublabel: 'Penelusuran Google', value: raw});
    }

    const q = raw.toLowerCase();
    const seen = new Set<string>(out.map((o) => o.value.toLowerCase()));

    for (const bm of this.store.bookmarks()) {
      if (out.length >= 8) break;
      if (bm.title.toLowerCase().includes(q) || bm.url.toLowerCase().includes(q)) {
        if (!seen.has(bm.url.toLowerCase())) {
          seen.add(bm.url.toLowerCase());
          out.push({kind: 'bookmark', label: bm.title, sublabel: bm.url, value: bm.url});
        }
      }
    }

    for (const h of this.store.history()) {
      if (out.length >= 8) break;
      if (h.title.toLowerCase().includes(q) || h.url.toLowerCase().includes(q)) {
        if (!seen.has(h.url.toLowerCase())) {
          seen.add(h.url.toLowerCase());
          out.push({kind: 'history', label: h.title, sublabel: h.url, value: h.url});
        }
      }
    }

    for (const s of this.remoteSuggestions()) {
      if (out.length >= 8) break;
      if (!seen.has(s.toLowerCase())) {
        seen.add(s.toLowerCase());
        out.push({kind: 'search', label: s, value: s});
      }
    }

    return out;
  });

  protected readonly filteredOpenTabs = computed(() => {
    const q = this.tabSearchText();
    return this.store.currentTabs().filter((t) => {
      if (!q) return true;
      return t.title.toLowerCase().includes(q) || t.url.toLowerCase().includes(q);
    });
  });

  protected readonly activeExtensionCount = computed(() => {
    const e = this.store.extensions();
    return (e.adblock ? 1 : 0) + (e.darkPages ? 1 : 0) + (e.autoReader ? 1 : 0);
  });

  constructor() {
    // Keep Omnibox text synced with active tab URL when not typing
    effect(() => {
      const tab = this.activeTab();
      if (!this.omniboxFocused()) {
        this.omniboxCtrl.setValue(tab && !isNewTabUrl(tab.url) ? tab.url : '', {emitEvent: false});
      }
    });

    this.omniboxCtrl.valueChanges.subscribe((val) => {
      this.omniboxActiveIdx.set(-1);
      if (!this.omniboxFocused() || !this.isBrowser) return;
      if (this.suggestTimer) clearTimeout(this.suggestTimer);
      const q = val.trim();
      if (!q || looksLikeUrl(q)) {
        this.remoteSuggestions.set([]);
        return;
      }
      this.suggestTimer = setTimeout(() => {
        this.http.get<{suggestions: string[]}>(`/api/suggest?q=${encodeURIComponent(q)}`).subscribe({
          next: (res) => this.remoteSuggestions.set(res.suggestions ?? []),
          error: () => this.remoteSuggestions.set([]),
        });
      }, 170);
    });

    this.tabSearchCtrl.valueChanges.subscribe((v) => this.tabSearchText.set(v.trim().toLowerCase()));
  }

  // ---------- Proxy URL Caching ----------
  protected getProxySafeUrl(tab: BrowserTab): SafeResourceUrl {
    const ext = this.store.extensions();
    const key = `${tab.id}|${tab.reloadKey}|${tab.url}|${ext.adblock ? 1 : 0}|${ext.darkPages ? 1 : 0}`;
    const existing = this.proxyUrlCache.get(key);
    if (existing) return existing;
    const raw = buildProxyIframeUrl(tab.url, {adblock: ext.adblock, dark: ext.darkPages});
    const safe = this.sanitizer.bypassSecurityTrustResourceUrl(raw);
    this.proxyUrlCache.set(key, safe);
    if (this.proxyUrlCache.size > 60) {
      const firstKey = this.proxyUrlCache.keys().next().value;
      if (firstKey) this.proxyUrlCache.delete(firstKey);
    }
    return safe;
  }

  protected onIframeLoad(tabId: string): void {
    this.store.updateTabMeta(tabId, {loading: false});
  }

  // ---------- Tab Group Helpers ----------
  protected getTabGroup(groupId: string | null) {
    if (!groupId) return null;
    return this.store.groups().find((g) => g.id === groupId) ?? null;
  }

  protected getGroupColorHex(color: TabGroupColor): string {
    return TAB_GROUP_COLORS[color]?.hex ?? '#1a73e8';
  }

  protected isFirstInGroup(index: number): boolean {
    const list = this.store.currentTabs();
    const tab = list[index];
    if (!tab?.groupId) return false;
    return index === 0 || list[index - 1].groupId !== tab.groupId;
  }

  protected isTabHiddenByGroup(tab: BrowserTab): boolean {
    const grp = this.getTabGroup(tab.groupId);
    if (!grp?.collapsed) return false;
    return tab.id !== this.store.currentActiveTabId();
  }

  // ---------- Drag & Drop Tabs ----------
  protected onTabDragStart(tabId: string, event: DragEvent): void {
    this.draggedTabId.set(tabId);
    event.dataTransfer?.setData('text/plain', tabId);
  }

  protected onTabDragOver(tabId: string, event: DragEvent): void {
    event.preventDefault();
    if (this.draggedTabId() && this.draggedTabId() !== tabId) {
      this.dragOverTabId.set(tabId);
    }
  }

  protected onTabDrop(targetId: string, event: DragEvent): void {
    event.preventDefault();
    const fromId = this.draggedTabId();
    if (fromId && fromId !== targetId) {
      this.store.reorderTabs(fromId, targetId);
    }
    this.draggedTabId.set(null);
    this.dragOverTabId.set(null);
  }

  protected onTabDragEnd(): void {
    this.draggedTabId.set(null);
    this.dragOverTabId.set(null);
  }

  protected onTabAuxClick(tabId: string, event: MouseEvent): void {
    if (event.button === 1) {
      event.preventDefault();
      this.store.closeTab(tabId);
    }
  }

  protected onTabContextMenu(tab: BrowserTab, event: MouseEvent): void {
    event.preventDefault();
    event.stopPropagation();
    this.closeAllPopovers();
    const maxX = this.isBrowser ? window.innerWidth - 240 : event.clientX;
    const maxY = this.isBrowser ? window.innerHeight - 310 : event.clientY;
    this.contextMenu.set({
      tab,
      x: Math.max(8, Math.min(event.clientX, maxX)),
      y: Math.max(8, Math.min(event.clientY, maxY)),
    });
  }

  // ---------- Omnibox ----------
  protected focusOmnibox(): void {
    this.closeAllPopovers();
    this.omniboxFocused.set(true);
    const tab = this.activeTab();
    this.omniboxCtrl.setValue(tab && !isNewTabUrl(tab.url) ? tab.url : '', {emitEvent: false});
    setTimeout(() => {
      const el = this.omniboxInputRef()?.nativeElement;
      if (el) {
        el.focus();
        el.select();
      }
    }, 0);
  }

  protected onOmniboxBlur(): void {
    setTimeout(() => {
      this.omniboxFocused.set(false);
      const tab = this.activeTab();
      this.omniboxCtrl.setValue(tab && !isNewTabUrl(tab.url) ? tab.url : '', {emitEvent: false});
    }, 150);
  }

  protected onOmniboxKeydown(event: KeyboardEvent): void {
    const list = this.omniboxSuggestions();
    if (event.key === 'ArrowDown' && list.length > 0) {
      event.preventDefault();
      this.omniboxActiveIdx.update((i) => (i + 1) % list.length);
    } else if (event.key === 'ArrowUp' && list.length > 0) {
      event.preventDefault();
      this.omniboxActiveIdx.update((i) => (i <= 0 ? list.length - 1 : i - 1));
    } else if (event.key === 'Escape') {
      this.omniboxFocused.set(false);
      this.omniboxInputRef()?.nativeElement.blur();
    }
  }

  protected submitOmnibox(event?: Event): void {
    event?.preventDefault();
    const list = this.omniboxSuggestions();
    const idx = this.omniboxActiveIdx();
    const raw = idx >= 0 && list[idx] ? list[idx].value : this.omniboxCtrl.value.trim();
    if (!raw) return;
    this.omniboxFocused.set(false);
    this.omniboxInputRef()?.nativeElement.blur();
    this.store.navigate(raw);
  }

  protected pickOmniboxSuggestion(item: OmniboxSuggestion): void {
    this.omniboxFocused.set(false);
    this.omniboxCtrl.setValue(item.value, {emitEvent: false});
    this.store.navigate(item.value);
  }

  // ---------- Bookmark Star Popover ----------
  protected openBookmarkPopover(event: Event): void {
    event.stopPropagation();
    const tab = this.activeTab();
    if (!tab || isNewTabUrl(tab.url)) return;
    const wasOpen = this.bookmarkPopoverOpen();
    this.closeAllPopovers();
    if (wasOpen) return;
    const existing = this.store.bookmarks().find((b) => b.url === tab.url);
    if (!existing) {
      this.store.addBookmark(tab.title, tab.url, 'bar');
    }
    this.bookmarkForm.reset({
      title: existing?.title || tab.title,
      folder: existing?.folder || 'bar',
    });
    this.bookmarkPopoverOpen.set(true);
  }

  protected saveBookmarkPopover(): void {
    const tab = this.activeTab();
    if (!tab) return;
    const {title, folder} = this.bookmarkForm.getRawValue();
    this.store.addBookmark(title || tab.title, tab.url, folder);
    this.bookmarkPopoverOpen.set(false);
  }

  protected removeCurrentBookmark(): void {
    const tab = this.activeTab();
    if (tab) this.store.removeBookmarkByUrl(tab.url);
    this.bookmarkPopoverOpen.set(false);
  }

  // ---------- Popover toggles ----------
  protected toggleMenu(event: Event): void {
    event.stopPropagation();
    const next = !this.menuOpen();
    this.closeAllPopovers();
    this.menuOpen.set(next);
  }

  protected toggleTabSearch(event: Event): void {
    event.stopPropagation();
    const next = !this.tabSearchOpen();
    this.closeAllPopovers();
    this.tabSearchOpen.set(next);
    if (next) this.tabSearchCtrl.setValue('');
  }

  protected toggleExtensions(event: Event): void {
    event.stopPropagation();
    const next = !this.extensionsOpen();
    this.closeAllPopovers();
    this.extensionsOpen.set(next);
  }

  protected toggleDownloads(event: Event): void {
    event.stopPropagation();
    const next = !this.downloadsOpen();
    this.closeAllPopovers();
    this.downloadsOpen.set(next);
  }

  protected toggleProfile(event: Event): void {
    event.stopPropagation();
    const next = !this.profileOpen();
    this.closeAllPopovers();
    this.profileOpen.set(next);
  }

  protected toggleSiteInfo(event: Event): void {
    event.stopPropagation();
    const next = !this.siteInfoOpen();
    this.closeAllPopovers();
    this.siteInfoOpen.set(next);
  }

  protected closeAllPopovers(): void {
    this.menuOpen.set(false);
    this.tabSearchOpen.set(false);
    this.extensionsOpen.set(false);
    this.downloadsOpen.set(false);
    this.profileOpen.set(false);
    this.siteInfoOpen.set(false);
    this.bookmarkPopoverOpen.set(false);
    this.contextMenu.set(null);
  }

  protected onGlobalClick(): void {
    this.closeAllPopovers();
  }

  // ---------- Find in Page ----------
  protected openFindBar(): void {
    this.store.findBarOpen.set(true);
    setTimeout(() => this.findInputRef()?.nativeElement.focus(), 0);
  }

  protected closeFindBar(): void {
    this.store.findBarOpen.set(false);
    this.sendToActiveIframe({type: 'chrome:clear-find'});
  }

  protected runFind(direction: 'next' | 'prev' = 'next'): void {
    const q = this.findCtrl.value.trim();
    if (!q) return;
    this.sendToActiveIframe({type: 'chrome:find', query: q, direction});
  }

  private sendToActiveIframe(message: Record<string, unknown>): void {
    if (!this.isBrowser) return;
    const activeId = this.store.currentActiveTabId();
    const frame = document.querySelector<HTMLIFrameElement>(`iframe[data-tab-id="${activeId}"]`);
    frame?.contentWindow?.postMessage(message, '*');
  }

  // ---------- Print ----------
  protected printPage(): void {
    this.closeAllPopovers();
    if (!this.isBrowser) return;
    window.print();
  }

  // ---------- PostMessage Bridge from Proxied Iframe ----------
  protected onIframeMessage(event: MessageEvent): void {
    const data = event.data as Record<string, unknown> | null;
    if (!data || typeof data !== 'object') return;
    const type = typeof data['type'] === 'string' ? data['type'] : '';
    if (!type.startsWith('chrome:')) return;

    // Identify which tab iframe sent this message
    let sourceTabId = this.store.currentActiveTabId();
    if (this.isBrowser && event.source) {
      const frames = document.querySelectorAll<HTMLIFrameElement>('iframe[data-tab-id]');
      for (const f of Array.from(frames)) {
        if (f.contentWindow === event.source) {
          sourceTabId = f.getAttribute('data-tab-id') || sourceTabId;
          break;
        }
      }
    }

    if (type === 'chrome:navigate' && typeof data['url'] === 'string') {
      if (isValidHttpUrl(data['url']) || data['url'].startsWith('chrome://')) {
        this.store.statusHoverUrl.set('');
        this.store.navigate(data['url'], sourceTabId);
      }
    } else if (type === 'chrome:newtab' && typeof data['url'] === 'string') {
      if (isValidHttpUrl(data['url']) || data['url'].startsWith('chrome://')) {
        this.store.newTab(data['url'], true);
      }
    } else if (type === 'chrome:reader' && typeof data['url'] === 'string') {
      this.store.toggleReaderMode(sourceTabId, true);
    } else if (type === 'chrome:hover' && typeof data['url'] === 'string') {
      if (sourceTabId === this.store.currentActiveTabId()) {
        this.store.statusHoverUrl.set(data['url']);
      }
    } else if (type === 'chrome:meta' || type === 'chrome:loaded') {
      this.store.updateTabMeta(sourceTabId, {
        title: typeof data['title'] === 'string' ? data['title'] : undefined,
        url: typeof data['url'] === 'string' ? data['url'] : undefined,
        loading: type === 'chrome:loaded' ? false : undefined,
      });
    } else if (type === 'chrome:shortcut' && typeof data['key'] === 'string') {
      this.dispatchShortcut(data['key'], Boolean(data['shift']));
    }
  }

  // ---------- Keyboard Shortcuts ----------
  protected onGlobalKeydown(event: KeyboardEvent): void {
    const mod = event.ctrlKey || event.metaKey;
    if (event.key === 'Escape') {
      this.closeAllPopovers();
      if (this.store.findBarOpen()) this.closeFindBar();
      return;
    }
    if (!mod) return;
    const key = event.key.toLowerCase();
    if (['t', 'w', 'l', 'r', 'f', 'h', 'j', 'd', 'b', 'n', ',', '=', '+', '-', '0'].includes(key) || /^[1-9]$/.test(key)) {
      if (key === 'l' || key === 't' || key === 'w' || key === 'd' || key === 'f' || key === 'b' || key === 'h' || key === 'j' || key === 'n') {
        event.preventDefault();
      }
      this.dispatchShortcut(key, event.shiftKey);
    }
  }

  private dispatchShortcut(key: string, shift: boolean): void {
    if (key === 't' && shift) {
      this.store.reopenClosedTab();
    } else if (key === 't') {
      this.store.newTab();
      this.focusOmnibox();
    } else if (key === 'w') {
      const id = this.store.currentActiveTabId();
      if (id) this.store.closeTab(id);
    } else if (key === 'l') {
      this.focusOmnibox();
    } else if (key === 'r') {
      this.store.reloadTab();
    } else if (key === 'f') {
      this.openFindBar();
    } else if (key === 'h') {
      this.store.navigate('chrome://history');
    } else if (key === 'j') {
      this.store.navigate('chrome://downloads');
    } else if (key === 'd') {
      const tab = this.activeTab();
      if (tab && !isNewTabUrl(tab.url)) {
        this.store.addBookmark(tab.title, tab.url, 'bar');
      }
    } else if (key === 'b' && shift) {
      this.store.updateSettings({showBookmarkBar: !this.store.settings().showBookmarkBar});
    } else if (key === 'n' && shift) {
      this.store.openIncognitoWindow();
    } else if (key === ',') {
      this.store.navigate('chrome://settings');
    } else if (key === '=' || key === '+') {
      this.store.adjustZoom(1);
    } else if (key === '-') {
      this.store.adjustZoom(-1);
    } else if (key === '0') {
      this.store.resetZoom();
    } else if (/^[1-9]$/.test(key)) {
      this.store.selectTabByIndex(Number(key) - 1);
    }
  }

  protected openInternal(url: string): void {
    this.closeAllPopovers();
    this.store.navigate(url);
  }
}
