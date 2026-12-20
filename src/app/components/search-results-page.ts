import {isPlatformBrowser} from '@angular/common';
import {HttpClient} from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  PLATFORM_ID,
  computed,
  effect,
  inject,
  input,
  signal,
} from '@angular/core';
import {FormControl, ReactiveFormsModule} from '@angular/forms';
import {MatIconModule} from '@angular/material/icon';
import type {SearchResponse, SearchResultItem} from '../models/browser.models';
import {BrowserStore} from '../services/browser-store';
import {buildSearchUrl, parseSearchUrl} from '../utils/url.utils';
import {FaviconBadge} from './favicon-badge';
import {GoogleWordmark} from './google-wordmark';

@Component({
  selector: 'app-search-results-page',
  imports: [ReactiveFormsModule, MatIconModule, FaviconBadge, GoogleWordmark],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="h-full w-full overflow-y-auto chrome-scroll bg-[var(--chrome-page-bg)] text-[var(--chrome-text)]">
      <!-- Sticky Google Search Header -->
      <div class="sticky top-0 z-20 bg-[var(--chrome-page-bg)] border-b border-[var(--chrome-border)]">
        <div class="max-w-[1160px] mx-auto px-4 sm:px-6 pt-4 pb-2 flex flex-wrap items-center gap-4">
          <button
            type="button"
            (click)="store.navigate('chrome://newtab')"
            class="cursor-pointer shrink-0 mr-2"
            title="Beranda Chrome"
          >
            <app-google-wordmark [fontSize]="26" [monoWhite]="isDark()" />
          </button>

          <form
            (submit)="onSubmit($event)"
            class="flex-1 min-w-[240px] max-w-[640px] flex items-center h-[42px] px-4 rounded-full bg-[var(--chrome-omnibox)] border border-[var(--chrome-border)] focus-within:bg-[var(--chrome-page-bg)] focus-within:shadow-sm transition-shadow"
          >
            <input
              [formControl]="queryCtrl"
              type="text"
              placeholder="Telusuri di web..."
              class="flex-1 bg-transparent text-[14px] text-[var(--chrome-text)] outline-none min-w-0"
            />
            @if (queryCtrl.value) {
              <button
                type="button"
                (click)="clearQuery()"
                class="w-7 h-7 rounded-full flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10 text-[var(--chrome-text-muted)] cursor-pointer"
                aria-label="Hapus kueri"
              >
                <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">close</mat-icon>
              </button>
            }
            <button
              type="submit"
              class="w-7 h-7 rounded-full flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10 text-[#1a73e8] dark:text-[#8ab4f8] cursor-pointer ml-1"
              aria-label="Telusuri"
            >
              <mat-icon class="!text-[19px] !w-[19px] !h-[19px]">search</mat-icon>
            </button>
          </form>
        </div>

        <!-- Search Category Tabs -->
        <div class="max-w-[1160px] mx-auto px-4 sm:px-6 flex items-center gap-6 text-[13px] sm:pl-[124px]">
          <button
            type="button"
            (click)="switchType('all')"
            class="py-2.5 border-b-[3px] transition-colors cursor-pointer whitespace-nowrap"
            [class.border-[#1a73e8]]="activeType() === 'all'"
            [class.text-[#1a73e8]]="activeType() === 'all' && !isDark()"
            [class.text-[#8ab4f8]]="activeType() === 'all' && isDark()"
            [class.font-medium]="activeType() === 'all'"
            [class.border-transparent]="activeType() !== 'all'"
            [class.text-[var(--chrome-text-muted)]]="activeType() !== 'all'"
          >Semua</button>
          <button
            type="button"
            (click)="switchType('news')"
            class="py-2.5 border-b-[3px] transition-colors cursor-pointer whitespace-nowrap"
            [class.border-[#1a73e8]]="activeType() === 'news'"
            [class.text-[#1a73e8]]="activeType() === 'news' && !isDark()"
            [class.text-[#8ab4f8]]="activeType() === 'news' && isDark()"
            [class.font-medium]="activeType() === 'news'"
            [class.border-transparent]="activeType() !== 'news'"
            [class.text-[var(--chrome-text-muted)]]="activeType() !== 'news'"
          >Berita</button>
          <button
            type="button"
            (click)="switchType('images')"
            class="py-2.5 border-b-[3px] transition-colors cursor-pointer whitespace-nowrap"
            [class.border-[#1a73e8]]="activeType() === 'images'"
            [class.text-[#1a73e8]]="activeType() === 'images' && !isDark()"
            [class.text-[#8ab4f8]]="activeType() === 'images' && isDark()"
            [class.font-medium]="activeType() === 'images'"
            [class.border-transparent]="activeType() !== 'images'"
            [class.text-[var(--chrome-text-muted)]]="activeType() !== 'images'"
          >Gambar</button>
        </div>
      </div>

      <!-- Results Body -->
      <div class="max-w-[1160px] mx-auto px-4 sm:px-6 py-6" [class.sm:pl-[124px]]="activeType() !== 'images'">
        @if (loading()) {
          <div class="max-w-[640px] space-y-6">
            @for (n of [1, 2, 3, 4, 5]; track n) {
              <div class="animate-pulse space-y-2">
                <div class="h-3 w-44 rounded bg-black/10 dark:bg-white/10"></div>
                <div class="h-5 w-80 max-w-full rounded bg-black/10 dark:bg-white/10"></div>
                <div class="h-3.5 w-full rounded bg-black/5 dark:bg-white/5"></div>
                <div class="h-3.5 w-3/4 rounded bg-black/5 dark:bg-white/5"></div>
              </div>
            }
          </div>
        } @else if (errorMsg()) {
          <div class="max-w-[540px] py-10">
            <p class="text-[16px] font-medium mb-2">Gagal memuat hasil penelusuran</p>
            <p class="text-[13px] text-[var(--chrome-text-muted)] mb-4">{{ errorMsg() }}</p>
            <button
              type="button"
              (click)="fetchResults()"
              class="px-4 py-2 rounded-full text-[13px] font-medium bg-[var(--chrome-accent)] text-white dark:text-[#041e49] cursor-pointer"
            >Coba lagi</button>
          </div>
        } @else if (activeType() === 'images') {
          <!-- Images Grid -->
          @if (results().length === 0) {
            <div class="py-12 text-center text-[var(--chrome-text-muted)] text-[14px]">
              Tidak ditemukan gambar untuk "{{ currentQuery() }}".
            </div>
          } @else {
            <div class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4">
              @for (img of results(); track img.url) {
                <button
                  type="button"
                  (click)="selectedImage.set(img)"
                  class="group text-left rounded-xl overflow-hidden bg-[var(--chrome-surface)] border border-[var(--chrome-border)] hover:shadow-md transition-shadow cursor-pointer flex flex-col"
                >
                  <div class="aspect-[4/3] w-full bg-black/5 dark:bg-white/5 overflow-hidden">
                    <img
                      [src]="img.thumbUrl"
                      [alt]="img.title"
                      referrerpolicy="no-referrer"
                      class="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
                    />
                  </div>
                  <div class="p-2.5">
                    <p class="text-[12px] text-[var(--chrome-text-muted)] truncate">{{ img.domain }}</p>
                    <p class="text-[13px] font-medium text-[var(--chrome-text)] truncate">{{ img.title }}</p>
                  </div>
                </button>
              }
            </div>
          }
        } @else {
          <!-- All / News Results Layout -->
          @if (results().length === 0 && !currentQuery() && activeType() === 'all') {
            <div class="max-w-[540px] py-12">
              <p class="text-[18px] font-medium mb-2">Mulai menelusuri web</p>
              <p class="text-[14px] text-[var(--chrome-text-muted)]">
                Ketik kata kunci atau alamat situs di kotak penelusuran untuk melihat hasil langsung dari web.
              </p>
            </div>
          } @else if (results().length === 0) {
            <div class="max-w-[540px] py-12">
              <p class="text-[16px] font-medium mb-2">Tidak ada hasil untuk "{{ currentQuery() }}"</p>
              <p class="text-[13px] text-[var(--chrome-text-muted)]">
                Coba gunakan kata kunci yang lebih umum atau periksa ejaan Anda.
              </p>
            </div>
          } @else {
            <p class="text-[12px] text-[var(--chrome-text-muted)] mb-5 tabular-nums">
              Menampilkan {{ results().length }} hasil {{ activeType() === 'news' ? 'berita terkini' : 'penelusuran web' }}
            </p>

            <div class="grid grid-cols-1 lg:grid-cols-[minmax(0,652px)_320px] gap-10 items-start">
              <div class="space-y-7">
                @for (item of results(); track item.url) {
                  <article class="group">
                    <button
                      type="button"
                      (click)="openResult(item.url)"
                      class="flex items-center gap-2.5 mb-1 text-left cursor-pointer max-w-full"
                    >
                      <span class="w-7 h-7 rounded-full bg-[var(--chrome-surface)] border border-[var(--chrome-border)] flex items-center justify-center shrink-0">
                        <app-favicon-badge [url]="item.url" [size]="15" />
                      </span>
                      <span class="min-w-0">
                        <span class="block text-[13px] text-[var(--chrome-text)] leading-tight truncate">{{ item.source || item.domain }}</span>
                        <span class="block text-[12px] text-[var(--chrome-text-muted)] leading-tight truncate">{{ item.displayUrl }}</span>
                      </span>
                    </button>

                    <button
                      type="button"
                      (click)="openResult(item.url)"
                      class="block text-left text-[19px] leading-snug font-normal text-[#1a0dab] dark:text-[#8ab4f8] group-hover:underline cursor-pointer"
                    >{{ item.title }}</button>

                    <p class="mt-1 text-[14px] leading-relaxed text-[var(--chrome-text-muted)]">
                      @if (item.pubDate) {
                        <span class="mr-1.5">{{ formatPubDate(item.pubDate) }} —</span>
                      }
                      {{ item.snippet }}
                    </p>
                  </article>
                }

                @if (related().length > 0 && activeType() === 'all') {
                  <div class="pt-6 border-t border-[var(--chrome-border)]">
                    <h2 class="text-[16px] font-medium mb-3">Penelusuran terkait</h2>
                    <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      @for (rel of related(); track rel) {
                        <button
                          type="button"
                          (click)="searchFor(rel)"
                          class="flex items-center gap-3 px-4 py-2.5 rounded-full bg-[var(--chrome-omnibox)] hover:bg-[var(--chrome-omnibox-hover)] text-[14px] text-left transition-colors cursor-pointer"
                        >
                          <mat-icon class="!text-[18px] !w-[18px] !h-[18px] text-[var(--chrome-text-muted)]">search</mat-icon>
                          <span class="truncate">{{ rel }}</span>
                        </button>
                      }
                    </div>
                  </div>
                }
              </div>

              <!-- Wikipedia Knowledge Panel -->
              @if (knowledge(); as kp) {
                <aside class="rounded-2xl border border-[var(--chrome-border)] bg-[var(--chrome-surface)] overflow-hidden">
                  @if (kp.thumbnail) {
                    <div class="w-full h-[180px] bg-black/5 dark:bg-white/5 overflow-hidden">
                      <img
                        [src]="kp.thumbnail"
                        [alt]="kp.title"
                        referrerpolicy="no-referrer"
                        class="w-full h-full object-cover"
                      />
                    </div>
                  }
                  <div class="p-4">
                    <h2 class="text-[20px] font-medium leading-tight mb-1">{{ kp.title }}</h2>
                    <p class="text-[12px] text-[var(--chrome-text-muted)] mb-3">Wikipedia · {{ kp.lang }}</p>
                    <p class="text-[13px] leading-relaxed text-[var(--chrome-text)] mb-4">{{ kp.extract }}</p>
                    <button
                      type="button"
                      (click)="openResult(kp.url)"
                      class="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#1a73e8] dark:text-[#8ab4f8] hover:underline cursor-pointer"
                    >
                      <span>Baca di Wikipedia</span>
                      <mat-icon class="!text-[16px] !w-[16px] !h-[16px]">open_in_new</mat-icon>
                    </button>
                  </div>
                </aside>
              }
            </div>
          }
        }
      </div>

      <!-- Image Lightbox -->
      @if (selectedImage(); as img) {
        <div
          class="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-6"
          role="dialog"
          aria-modal="true"
          tabindex="-1"
          (click)="selectedImage.set(null)"
          (keydown.escape)="selectedImage.set(null)"
        >
          <div
            class="max-w-[900px] w-full rounded-2xl bg-[var(--chrome-menu-bg)] overflow-hidden shadow-xl border border-white/10"
            role="document"
            tabindex="-1"
            (click)="$event.stopPropagation()"
            (keydown)="$event.stopPropagation()"
          >
            <div class="max-h-[70vh] bg-black flex items-center justify-center overflow-hidden">
              <img [src]="img.imageUrl || img.thumbUrl" [alt]="img.title" referrerpolicy="no-referrer" class="max-h-[70vh] w-auto object-contain" />
            </div>
            <div class="p-4 flex items-center justify-between gap-4">
              <div class="min-w-0">
                <p class="text-[15px] font-medium truncate">{{ img.title }}</p>
                <p class="text-[12px] text-[var(--chrome-text-muted)] tabular-nums">{{ img.domain }} · {{ img.snippet }}</p>
              </div>
              <div class="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  (click)="openResult(img.url); selectedImage.set(null)"
                  class="px-4 py-1.5 rounded-full bg-[var(--chrome-accent)] text-white dark:text-[#041e49] text-[13px] font-medium cursor-pointer"
                >Kunjungi halaman</button>
                <button
                  type="button"
                  (click)="selectedImage.set(null)"
                  class="w-9 h-9 rounded-full hover:bg-[var(--chrome-menu-hover)] flex items-center justify-center cursor-pointer"
                  aria-label="Tutup"
                >
                  <mat-icon>close</mat-icon>
                </button>
              </div>
            </div>
          </div>
        </div>
      }
    </div>
  `,
})
export class SearchResultsPage {
  readonly url = input.required<string>();

  protected readonly store = inject(BrowserStore);
  private readonly http = inject(HttpClient);
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  protected readonly queryCtrl = new FormControl('', {nonNullable: true});
  protected readonly loading = signal(false);
  protected readonly errorMsg = signal<string | null>(null);
  protected readonly results = signal<SearchResultItem[]>([]);
  protected readonly knowledge = signal<SearchResponse['knowledge']>(null);
  protected readonly related = signal<string[]>([]);
  protected readonly selectedImage = signal<SearchResultItem | null>(null);

  protected readonly parsed = computed(() => parseSearchUrl(this.url()));
  protected readonly currentQuery = computed(() => this.parsed().q);
  protected readonly activeType = computed(() => this.parsed().type);
  protected readonly isDark = computed(() => this.store.settings().themeMode === 'dark');

  private lastLoadedKey = '';

  constructor() {
    effect(() => {
      const {q, type} = this.parsed();
      this.queryCtrl.setValue(q, {emitEvent: false});
      const key = `${type}::${q}`;
      if (this.isBrowser && key !== this.lastLoadedKey) {
        this.lastLoadedKey = key;
        this.fetchResults();
      }
    });
  }

  protected fetchResults(): void {
    const {q, type} = this.parsed();
    if (!q && type === 'all') {
      this.results.set([]);
      this.knowledge.set(null);
      this.loading.set(false);
      return;
    }
    this.loading.set(true);
    this.errorMsg.set(null);
    this.http
      .get<SearchResponse>(`/api/search?q=${encodeURIComponent(q)}&type=${type}`)
      .subscribe({
        next: (res) => {
          this.results.set(res.results ?? []);
          this.knowledge.set(res.knowledge ?? null);
          this.related.set(res.related ?? []);
          this.loading.set(false);
        },
        error: () => {
          this.errorMsg.set('Tidak dapat terhubung ke layanan penelusuran.');
          this.loading.set(false);
        },
      });
  }

  protected onSubmit(event: Event): void {
    event.preventDefault();
    const q = this.queryCtrl.value.trim();
    if (!q) return;
    this.store.navigate(buildSearchUrl(q, this.activeType()));
  }

  protected clearQuery(): void {
    this.queryCtrl.setValue('');
  }

  protected switchType(type: 'all' | 'news' | 'images'): void {
    this.store.navigate(buildSearchUrl(this.currentQuery(), type));
  }

  protected searchFor(q: string): void {
    this.store.navigate(buildSearchUrl(q, 'all'));
  }

  protected openResult(url: string): void {
    this.store.navigate(url);
  }

  protected formatPubDate(raw: string): string {
    try {
      const d = new Date(raw);
      if (Number.isNaN(d.getTime())) return '';
      return d.toLocaleDateString('id-ID', {day: 'numeric', month: 'short', year: 'numeric'});
    } catch {
      return '';
    }
  }
}
