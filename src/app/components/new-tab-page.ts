import {isPlatformBrowser} from '@angular/common';
import {HttpClient} from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  PLATFORM_ID,
  computed,
  inject,
  signal,
} from '@angular/core';
import {FormControl, FormGroup, ReactiveFormsModule, Validators} from '@angular/forms';
import {MatIconModule} from '@angular/material/icon';
import type {ShortcutItem} from '../models/browser.models';
import {BrowserStore} from '../services/browser-store';
import {buildSearchUrl, looksLikeUrl} from '../utils/url.utils';
import {FaviconBadge} from './favicon-badge';
import {GoogleWordmark} from './google-wordmark';

@Component({
  selector: 'app-new-tab-page',
  imports: [ReactiveFormsModule, MatIconModule, FaviconBadge, GoogleWordmark],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (store.incognitoMode()) {
      <!-- Authentic Chrome Incognito New Tab Page -->
      <div class="h-full w-full overflow-y-auto chrome-scroll bg-[#28292c] text-[#e8eaed] flex flex-col items-center justify-center px-6 py-12">
        <div class="max-w-[600px] w-full flex flex-col items-center text-center">
          <div class="w-[72px] h-[72px] rounded-full bg-[#3c4043] flex items-center justify-center mb-6">
            <svg width="42" height="42" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M2 12h20" stroke="#e8eaed" stroke-width="1.6" stroke-linecap="round" />
              <path d="M5.5 12L7.3 5.4A1.5 1.5 0 0 1 8.75 4.3h6.5a1.5 1.5 0 0 1 1.45 1.1L18.5 12" fill="#e8eaed" />
              <circle cx="8" cy="16.5" r="3" stroke="#e8eaed" stroke-width="1.6" />
              <circle cx="16" cy="16.5" r="3" stroke="#e8eaed" stroke-width="1.6" />
              <path d="M11 16.5h2" stroke="#e8eaed" stroke-width="1.6" />
            </svg>
          </div>
          <h1 class="text-[28px] font-normal tracking-tight mb-4">Anda telah beralih ke mode Samaran</h1>
          <p class="text-[14px] text-[#9aa0a6] leading-relaxed mb-8">
            Sekarang Anda dapat menjelajah secara pribadi, dan orang lain yang menggunakan perangkat ini tidak akan melihat aktivitas Anda. Namun, download dan bookmark akan tetap disimpan.
          </p>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-8 text-left w-full border-t border-white/10 pt-6 text-[13px] leading-relaxed text-[#bdc1c6]">
            <div>
              <p class="text-[#e8eaed] font-medium mb-2">Chrome tidak akan menyimpan informasi berikut:</p>
              <ul class="list-disc pl-5 space-y-1">
                <li>Histori penjelajahan Anda</li>
                <li>Cookie dan data situs</li>
                <li>Informasi yang dimasukkan dalam formulir</li>
              </ul>
            </div>
            <div>
              <p class="text-[#e8eaed] font-medium mb-2">Aktivitas Anda mungkin tetap terlihat oleh:</p>
              <ul class="list-disc pl-5 space-y-1">
                <li>Situs web yang Anda kunjungi</li>
                <li>Penyedia layanan internet Anda</li>
                <li>Administrator jaringan atau tempat kerja</li>
              </ul>
            </div>
          </div>

          <button
            type="button"
            (click)="store.exitIncognito()"
            class="mt-10 px-5 py-2 rounded-full bg-[#3c4043] hover:bg-[#4b4f54] text-[13px] font-medium text-[#e8eaed] transition-colors inline-flex items-center gap-2 cursor-pointer"
          >
            <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">logout</mat-icon>
            <span>Tutup jendela Samaran</span>
          </button>
        </div>
      </div>
    } @else {
      <!-- Standard Chrome New Tab Page -->
      <div
        class="relative h-full w-full overflow-y-auto chrome-scroll flex flex-col bg-[var(--chrome-page-bg)]"
        [style.backgroundImage]="hasWallpaper() ? 'url(' + wallpaper() + ')' : 'none'"
        [style.backgroundSize]="'cover'"
        [style.backgroundPosition]="'center'"
      >
        @if (hasWallpaper()) {
          <div class="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/35 via-black/20 to-black/40"></div>
        }

        <!-- Top right quick links -->
        <div class="relative z-20 flex items-center justify-end gap-4 px-5 pt-4 text-[13px]">
          <button
            type="button"
            (click)="openSearch('news')"
            class="hover:underline cursor-pointer transition-opacity whitespace-nowrap"
            [class.text-white]="hasWallpaper()"
            [class.text-[var(--chrome-text)]]="!hasWallpaper()"
          >Berita</button>
          <button
            type="button"
            (click)="openSearch('images')"
            class="hover:underline cursor-pointer transition-opacity whitespace-nowrap"
            [class.text-white]="hasWallpaper()"
            [class.text-[var(--chrome-text)]]="!hasWallpaper()"
          >Gambar</button>

          <div class="relative">
            <button
              type="button"
              (click)="appsOpen.set(!appsOpen())"
              class="w-9 h-9 rounded-full flex items-center justify-center transition-colors cursor-pointer"
              [class.text-white]="hasWallpaper()"
              [class.hover:bg-white/20]="hasWallpaper()"
              [class.text-[var(--chrome-text-muted)]]="!hasWallpaper()"
              [class.hover:bg-black/5]="!hasWallpaper()"
              aria-label="Aplikasi Google"
              title="Aplikasi Google"
            >
              <mat-icon class="!text-[22px] !w-[22px] !h-[22px]">apps</mat-icon>
            </button>

            @if (appsOpen()) {
              <div
                class="fixed inset-0 z-30"
                (click)="appsOpen.set(false)"
                aria-hidden="true"
              ></div>
              <div class="chrome-pop absolute right-0 mt-2 z-40 w-[264px] rounded-2xl bg-[var(--chrome-menu-bg)] border border-[var(--chrome-border)] shadow-lg p-3 grid grid-cols-3 gap-1">
                @for (appItem of quickApps; track appItem.label) {
                  <button
                    type="button"
                    (click)="launchQuickApp(appItem.url)"
                    class="flex flex-col items-center gap-1.5 py-3 px-2 rounded-xl hover:bg-[var(--chrome-menu-hover)] text-[var(--chrome-text)] transition-colors cursor-pointer"
                  >
                    <mat-icon class="!text-[24px] !w-[24px] !h-[24px]" [style.color]="appItem.color">{{ appItem.icon }}</mat-icon>
                    <span class="text-[12px] truncate max-w-full">{{ appItem.label }}</span>
                  </button>
                }
              </div>
            }
          </div>
        </div>

        <!-- Centered Hero: Google Logo + Search Pill + Shortcuts -->
        <div class="relative z-10 flex-1 flex flex-col items-center justify-center px-4 pb-16 -mt-8">
          <div class="mb-8">
            <app-google-wordmark [fontSize]="82" [monoWhite]="hasWallpaper() || isDark()" />
          </div>

          <!-- Signature Chrome NTP Search Box -->
          <div class="relative w-full max-w-[584px]">
            <form
              (submit)="submitSearch($event)"
              class="flex items-center h-[48px] px-4 rounded-full bg-white dark:bg-[#303134] shadow-[0_1px_6px_rgba(32,33,36,0.22)] border border-black/5 dark:border-white/10 transition-shadow focus-within:shadow-[0_2px_10px_rgba(32,33,36,0.28)]"
              [class.rounded-b-none]="showSuggestions()"
              [class.rounded-t-[24px]]="showSuggestions()"
            >
              <mat-icon class="!text-[20px] !w-[20px] !h-[20px] text-[#5f6368] dark:text-[#9aa0a6] mr-3 shrink-0">search</mat-icon>
              <input
                [formControl]="searchCtrl"
                (focus)="onFocusSearch()"
                (blur)="onBlurSearch()"
                (keydown)="onSearchKeydown($event)"
                type="text"
                autocomplete="off"
                placeholder="Telusuri di Google atau ketik URL"
                class="flex-1 bg-transparent text-[15px] text-[#1f1f1f] dark:text-[#e8eaed] placeholder:text-[#5f6368] dark:placeholder:text-[#9aa0a6] outline-none min-w-0"
              />
              <button
                type="button"
                (click)="startVoiceSearch()"
                class="w-8 h-8 rounded-full flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer shrink-0 ml-1"
                [class.text-[#ea4335]]="listening()"
                [class.text-[#4285f4]]="!listening()"
                title="Telusuri dengan suara"
                aria-label="Telusuri dengan suara"
              >
                <mat-icon class="!text-[20px] !w-[20px] !h-[20px]">{{ listening() ? 'graphic_eq' : 'mic' }}</mat-icon>
              </button>
              <button
                type="button"
                (click)="submitSearch()"
                class="w-8 h-8 rounded-full flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10 text-[#1a73e8] dark:text-[#8ab4f8] transition-colors cursor-pointer shrink-0"
                title="Telusuri"
                aria-label="Telusuri"
              >
                <mat-icon class="!text-[20px] !w-[20px] !h-[20px]">arrow_forward</mat-icon>
              </button>
            </form>

            <!-- Autocomplete Dropdown -->
            @if (showSuggestions()) {
              <div class="absolute left-0 right-0 top-[48px] bg-white dark:bg-[#303134] rounded-b-[24px] shadow-[0_6px_14px_rgba(32,33,36,0.22)] border-x border-b border-black/5 dark:border-white/10 overflow-hidden pb-2 z-30">
                <div class="border-t border-black/5 dark:border-white/10 mx-4 mb-1"></div>
                @for (item of suggestions(); track item; let idx = $index) {
                  <button
                    type="button"
                    (mousedown)="pickSuggestion(item)"
                    class="w-full flex items-center gap-3 px-4 py-2 text-left text-[14px] text-[#1f1f1f] dark:text-[#e8eaed] transition-colors cursor-pointer"
                    [class.bg-[#f1f3f4]]="activeIndex() === idx && !isDark()"
                    [class.bg-[#3c4043]]="activeIndex() === idx && isDark()"
                    [class.hover:bg-[#f1f3f4]]="!isDark()"
                    [class.hover:bg-[#3c4043]]="isDark()"
                  >
                    <mat-icon class="!text-[18px] !w-[18px] !h-[18px] text-[#5f6368] dark:text-[#9aa0a6]">
                      {{ isUrlLike(item) ? 'public' : 'search' }}
                    </mat-icon>
                    <span class="truncate">{{ item }}</span>
                  </button>
                }
              </div>
            }
          </div>

          <!-- Shortcuts Tile Grid -->
          @if (store.settings().showShortcuts) {
            <div class="mt-7 w-full max-w-[568px] flex flex-wrap justify-center gap-1">
              @for (sc of store.shortcuts(); track sc.id) {
                <div class="group relative w-[112px] h-[112px] rounded-xl flex flex-col items-center justify-center transition-colors"
                     [class.hover:bg-white/20]="hasWallpaper()"
                     [class.hover:bg-[var(--chrome-surface-hover)]]="!hasWallpaper()">
                  <button
                    type="button"
                    (click)="store.navigate(sc.url)"
                    class="w-full h-full flex flex-col items-center justify-center gap-3 px-2 cursor-pointer"
                  >
                    <span class="w-12 h-12 rounded-full bg-[var(--chrome-ntp-card)] shadow-xs flex items-center justify-center">
                      <app-favicon-badge [url]="sc.url" [size]="24" />
                    </span>
                    <span
                      class="text-[12px] max-w-[96px] truncate"
                      [class.text-white]="hasWallpaper()"
                      [class.drop-shadow-xs]="hasWallpaper()"
                      [class.text-[var(--chrome-text)]]="!hasWallpaper()"
                    >{{ sc.title }}</span>
                  </button>
                  <button
                    type="button"
                    (click)="openEditShortcut(sc, $event)"
                    class="absolute top-1.5 right-1.5 w-6 h-6 rounded-full opacity-0 group-hover:opacity-100 flex items-center justify-center hover:bg-black/10 dark:hover:bg-white/20 transition-opacity cursor-pointer"
                    [class.text-white]="hasWallpaper()"
                    [class.text-[var(--chrome-text-muted)]]="!hasWallpaper()"
                    title="Edit pintasan"
                    aria-label="Edit pintasan"
                  >
                    <mat-icon class="!text-[16px] !w-[16px] !h-[16px]">more_vert</mat-icon>
                  </button>
                </div>
              }

              @if (store.shortcuts().length < 10) {
                <button
                  type="button"
                  (click)="openAddShortcut()"
                  class="w-[112px] h-[112px] rounded-xl flex flex-col items-center justify-center gap-3 px-2 transition-colors cursor-pointer"
                  [class.hover:bg-white/20]="hasWallpaper()"
                  [class.hover:bg-[var(--chrome-surface-hover)]]="!hasWallpaper()"
                >
                  <span class="w-12 h-12 rounded-full bg-[var(--chrome-ntp-card)] shadow-xs flex items-center justify-center text-[var(--chrome-text)]">
                    <mat-icon class="!text-[22px] !w-[22px] !h-[22px]">add</mat-icon>
                  </span>
                  <span
                    class="text-[12px] truncate max-w-[100px]"
                    [class.text-white]="hasWallpaper()"
                    [class.text-[var(--chrome-text)]]="!hasWallpaper()"
                  >Tambah pintasan</span>
                </button>
              }
            </div>
          }
        </div>

        <!-- Bottom-right Customize Chrome pill button -->
        <button
          type="button"
          (click)="store.customizeDrawerOpen.set(!store.customizeDrawerOpen())"
          class="fixed bottom-4 right-5 z-20 inline-flex items-center gap-2 px-3.5 py-2 rounded-full text-[13px] font-medium bg-[var(--chrome-surface)] text-[var(--chrome-accent)] border border-[var(--chrome-border)] shadow-sm hover:bg-[var(--chrome-accent-soft)] transition-colors cursor-pointer"
        >
          <mat-icon class="!text-[16px] !w-[16px] !h-[16px]">edit</mat-icon>
          <span>Sesuaikan Chrome</span>
        </button>

        <!-- Add / Edit Shortcut Dialog -->
        @if (shortcutModalOpen()) {
          <div
            class="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            tabindex="-1"
            (click)="closeShortcutModal()"
            (keydown.escape)="closeShortcutModal()"
          >
            <div
              class="chrome-pop w-full max-w-[400px] rounded-2xl bg-[var(--chrome-menu-bg)] text-[var(--chrome-text)] shadow-xl border border-[var(--chrome-border)] p-5"
              role="document"
              tabindex="-1"
              (click)="$event.stopPropagation()"
              (keydown)="$event.stopPropagation()"
            >
              <h2 class="text-[16px] font-semibold mb-4">
                {{ editingShortcutId() ? 'Edit pintasan' : 'Tambahkan pintasan' }}
              </h2>
              <form [formGroup]="shortcutForm" (ngSubmit)="saveShortcut()" class="space-y-4">
                <div>
                  <label for="sc-title" class="block text-[12px] text-[var(--chrome-text-muted)] mb-1">Nama</label>
                  <input
                    id="sc-title"
                    formControlName="title"
                    type="text"
                    placeholder="Contoh: Wikipedia"
                    class="w-full px-3 py-2 rounded-lg bg-[var(--chrome-omnibox)] text-[14px] text-[var(--chrome-text)] border border-[var(--chrome-border)] outline-none focus:border-[var(--chrome-accent)]"
                  />
                </div>
                <div>
                  <label for="sc-url" class="block text-[12px] text-[var(--chrome-text-muted)] mb-1">URL</label>
                  <input
                    id="sc-url"
                    formControlName="url"
                    type="text"
                    placeholder="https://contoh.com"
                    class="w-full px-3 py-2 rounded-lg bg-[var(--chrome-omnibox)] text-[14px] text-[var(--chrome-text)] border border-[var(--chrome-border)] outline-none focus:border-[var(--chrome-accent)]"
                  />
                </div>
                <div class="flex items-center justify-between pt-2">
                  @if (editingShortcutId()) {
                    <button
                      type="button"
                      (click)="deleteShortcut()"
                      class="px-3 py-1.5 rounded-full text-[13px] font-medium text-red-600 dark:text-red-400 hover:bg-red-500/10 cursor-pointer"
                    >Hapus</button>
                  } @else {
                    <span></span>
                  }
                  <div class="flex items-center gap-2">
                    <button
                      type="button"
                      (click)="closeShortcutModal()"
                      class="px-4 py-1.5 rounded-full text-[13px] font-medium border border-[var(--chrome-border-strong)] hover:bg-[var(--chrome-menu-hover)] cursor-pointer"
                    >Batal</button>
                    <button
                      type="submit"
                      [disabled]="shortcutForm.invalid"
                      class="px-4 py-1.5 rounded-full text-[13px] font-medium bg-[var(--chrome-accent)] text-white dark:text-[#041e49] disabled:opacity-40 cursor-pointer"
                    >Selesai</button>
                  </div>
                </div>
              </form>
            </div>
          </div>
        }
      </div>
    }
  `,
})
export class NewTabPage {
  protected readonly store = inject(BrowserStore);
  private readonly http = inject(HttpClient);
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  protected readonly searchCtrl = new FormControl('', {nonNullable: true});
  protected readonly suggestions = signal<string[]>([]);
  protected readonly focused = signal(false);
  protected readonly activeIndex = signal(-1);
  protected readonly listening = signal(false);
  protected readonly appsOpen = signal(false);
  protected readonly shortcutModalOpen = signal(false);
  protected readonly editingShortcutId = signal<string | null>(null);

  protected readonly shortcutForm = new FormGroup({
    title: new FormControl('', {nonNullable: true, validators: [Validators.required]}),
    url: new FormControl('', {nonNullable: true, validators: [Validators.required]}),
  });

  protected readonly wallpaper = computed(() => this.store.settings().wallpaperUrl);
  protected readonly hasWallpaper = computed(() => !!this.wallpaper());
  protected readonly isDark = computed(() => this.store.settings().themeMode === 'dark');
  protected readonly showSuggestions = computed(
    () => this.focused() && this.suggestions().length > 0,
  );

  private suggestTimer: ReturnType<typeof setTimeout> | null = null;

  protected readonly quickApps = [
    {label: 'Telusuri', icon: 'search', color: '#4285f4', url: 'chrome://search'},
    {label: 'Berita', icon: 'newspaper', color: '#ea4335', url: 'chrome://search?type=news'},
    {label: 'Gambar', icon: 'image', color: '#34a853', url: 'chrome://search?type=images&q=Indonesia'},
    {label: 'Wikipedia', icon: 'menu_book', color: '#5f6368', url: 'https://id.wikipedia.org/wiki/Halaman_Utama'},
    {label: 'Bookmark', icon: 'star', color: '#fbbc04', url: 'chrome://bookmarks'},
    {label: 'Histori', icon: 'history', color: '#1a73e8', url: 'chrome://history'},
    {label: 'Download', icon: 'download', color: '#0b57d0', url: 'chrome://downloads'},
    {label: 'Setelan', icon: 'settings', color: '#5f6368', url: 'chrome://settings'},
    {label: 'Samaran', icon: 'visibility_off', color: '#3c4043', url: '__incognito__'},
  ];

  constructor() {
    this.searchCtrl.valueChanges.subscribe((val) => {
      this.activeIndex.set(-1);
      if (this.suggestTimer) clearTimeout(this.suggestTimer);
      const q = val.trim();
      if (!q || !this.isBrowser) {
        this.suggestions.set([]);
        return;
      }
      this.suggestTimer = setTimeout(() => {
        this.http
          .get<{suggestions: string[]}>(`/api/suggest?q=${encodeURIComponent(q)}`)
          .subscribe({
            next: (res) => this.suggestions.set(res.suggestions ?? []),
            error: () => this.suggestions.set([]),
          });
      }, 180);
    });
  }

  protected isUrlLike(text: string): boolean {
    return looksLikeUrl(text);
  }

  protected onFocusSearch(): void {
    this.focused.set(true);
  }

  protected onBlurSearch(): void {
    setTimeout(() => this.focused.set(false), 160);
  }

  protected onSearchKeydown(event: KeyboardEvent): void {
    const list = this.suggestions();
    if (!list.length) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      this.activeIndex.update((i) => (i + 1) % list.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      this.activeIndex.update((i) => (i <= 0 ? list.length - 1 : i - 1));
    } else if (event.key === 'Escape') {
      this.suggestions.set([]);
      this.focused.set(false);
    }
  }

  protected submitSearch(event?: Event): void {
    event?.preventDefault();
    const list = this.suggestions();
    const idx = this.activeIndex();
    const query = idx >= 0 && list[idx] ? list[idx] : this.searchCtrl.value.trim();
    if (!query) return;
    this.focused.set(false);
    this.store.navigate(query);
  }

  protected pickSuggestion(value: string): void {
    this.searchCtrl.setValue(value);
    this.focused.set(false);
    this.store.navigate(value);
  }

  protected openSearch(type: 'news' | 'images'): void {
    this.store.navigate(buildSearchUrl('', type));
  }

  protected launchQuickApp(url: string): void {
    this.appsOpen.set(false);
    if (url === '__incognito__') {
      this.store.openIncognitoWindow();
      return;
    }
    this.store.navigate(url);
  }

  protected startVoiceSearch(): void {
    if (!this.isBrowser) return;
    const w = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        onresult: (e: {results: ArrayLike<ArrayLike<{transcript: string}>>}) => void;
        onerror: () => void;
        onend: () => void;
        start: () => void;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        onresult: (e: {results: ArrayLike<ArrayLike<{transcript: string}>>}) => void;
        onerror: () => void;
        onend: () => void;
        start: () => void;
      };
    };
    const Rec = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Rec) {
      this.store.showToast('Pencarian suara tidak didukung di browser ini');
      return;
    }
    try {
      const rec = new Rec();
      rec.lang = 'id-ID';
      this.listening.set(true);
      rec.onresult = (ev) => {
        const text = ev.results?.[0]?.[0]?.transcript ?? '';
        if (text) {
          this.searchCtrl.setValue(text);
          this.store.navigate(text);
        }
      };
      rec.onerror = () => this.listening.set(false);
      rec.onend = () => this.listening.set(false);
      rec.start();
    } catch {
      this.listening.set(false);
    }
  }

  protected openAddShortcut(): void {
    this.editingShortcutId.set(null);
    this.shortcutForm.reset({title: '', url: ''});
    this.shortcutModalOpen.set(true);
  }

  protected openEditShortcut(sc: ShortcutItem, event: Event): void {
    event.stopPropagation();
    this.editingShortcutId.set(sc.id);
    this.shortcutForm.reset({title: sc.title, url: sc.url});
    this.shortcutModalOpen.set(true);
  }

  protected closeShortcutModal(): void {
    this.shortcutModalOpen.set(false);
  }

  protected saveShortcut(): void {
    if (this.shortcutForm.invalid) return;
    const {title, url} = this.shortcutForm.getRawValue();
    const editId = this.editingShortcutId();
    if (editId) {
      this.store.updateShortcut(editId, title, url);
    } else {
      this.store.addShortcut(title, url);
    }
    this.shortcutModalOpen.set(false);
  }

  protected deleteShortcut(): void {
    const id = this.editingShortcutId();
    if (id) this.store.removeShortcut(id);
    this.shortcutModalOpen.set(false);
  }
}
