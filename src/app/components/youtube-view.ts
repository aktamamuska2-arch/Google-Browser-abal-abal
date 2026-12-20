import {isPlatformBrowser} from '@angular/common';
import {HttpClient} from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  PLATFORM_ID,
  effect,
  inject,
  input,
  signal,
} from '@angular/core';
import {FormControl, ReactiveFormsModule} from '@angular/forms';
import {MatIconModule} from '@angular/material/icon';
import {DomSanitizer, type SafeResourceUrl} from '@angular/platform-browser';
import {BrowserStore} from '../services/browser-store';

interface YtVideoItem {
  id: string;
  title: string;
  channel: string;
  views: string;
  duration: string;
  published: string;
  thumb: string;
}

interface YtApiWatchResponse {
  mode: 'watch';
  videoId: string;
  title: string;
  author: string;
  embedAllowed: boolean;
  related: YtVideoItem[];
}

interface YtApiBrowseResponse {
  mode: 'browse';
  query: string;
  activeCategory: string;
  videos: YtVideoItem[];
}

type YtApiResponse = YtApiWatchResponse | YtApiBrowseResponse;

const YT_CATEGORIES = [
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

const SAFE_VIDEO_ID = /^[a-zA-Z0-9_-]{11}$/;

@Component({
  selector: 'app-youtube-view',
  imports: [ReactiveFormsModule, MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div
      class="h-full w-full overflow-y-auto chrome-scroll"
      [class.bg-[#0f0f0f]]="isDark()"
      [class.text-[#f1f1f1]]="isDark()"
      [class.bg-white]="!isDark()"
      [class.text-[#0f0f0f]]="!isDark()"
    >
      <!-- Sticky YouTube Header -->
      <header
        class="sticky top-0 z-20 h-14 px-5 flex items-center justify-between gap-4 border-b"
        [class.bg-[#0f0f0f]]="isDark()"
        [class.border-white/10]="isDark()"
        [class.bg-white]="!isDark()"
        [class.border-black/8]="!isDark()"
      >
        <button
          type="button"
          (click)="goHome()"
          class="flex items-center gap-1.5 font-bold text-[19px] tracking-tight shrink-0 cursor-pointer"
          aria-label="Beranda YouTube"
        >
          <svg class="w-7 h-5" viewBox="0 0 28 20" aria-hidden="true">
            <rect width="28" height="20" rx="5" fill="#FF0000" />
            <polygon points="11,6 19,10 11,14" fill="#FFFFFF" />
          </svg>
          <span>YouTube</span>
        </button>

        <form (submit)="submitSearch($event)" class="flex-1 max-w-[580px] flex h-[38px]">
          <input
            [formControl]="searchCtrl"
            type="text"
            placeholder="Telusuri di YouTube"
            autocomplete="off"
            aria-label="Telusuri di YouTube"
            class="flex-1 min-w-0 rounded-l-full border border-r-0 px-4 text-[14px] outline-none focus:border-[#1c62b9]"
            [class.bg-[#121212]]="isDark()"
            [class.border-white/15]="isDark()"
            [class.text-[#f1f1f1]]="isDark()"
            [class.bg-white]="!isDark()"
            [class.border-black/15]="!isDark()"
            [class.text-[#0f0f0f]]="!isDark()"
          />
          <button
            type="submit"
            aria-label="Telusuri"
            class="w-14 rounded-r-full border flex items-center justify-center cursor-pointer transition-opacity hover:opacity-85"
            [class.bg-[#272727]]="isDark()"
            [class.border-white/15]="isDark()"
            [class.bg-[#f2f2f2]]="!isDark()"
            [class.border-black/15]="!isDark()"
          >
            <mat-icon class="!text-[20px] !w-[20px] !h-[20px]">search</mat-icon>
          </button>
        </form>

        <div class="w-7 shrink-0 hidden sm:block"></div>
      </header>

      <!-- Main Body -->
      @if (loading()) {
        <div class="p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-x-4 gap-y-6 animate-pulse">
          @for (s of skeletons; track s) {
            <div class="space-y-2.5">
              <div class="aspect-video rounded-xl" [class.bg-white/10]="isDark()" [class.bg-black/8]="!isDark()"></div>
              <div class="flex gap-3">
                <div class="w-9 h-9 rounded-full shrink-0" [class.bg-white/10]="isDark()" [class.bg-black/8]="!isDark()"></div>
                <div class="flex-1 space-y-2">
                  <div class="h-3.5 rounded w-5/6" [class.bg-white/10]="isDark()" [class.bg-black/8]="!isDark()"></div>
                  <div class="h-3 rounded w-1/2" [class.bg-white/10]="isDark()" [class.bg-black/8]="!isDark()"></div>
                </div>
              </div>
            </div>
          }
        </div>
      } @else if (errorMsg()) {
        <div class="py-16 px-6 text-center space-y-3">
          <mat-icon class="!text-[40px] !w-[40px] !h-[40px] opacity-50">videocam_off</mat-icon>
          <p class="text-[16px] font-medium">Tidak dapat memuat YouTube</p>
          <p class="text-[13px] opacity-70">{{ errorMsg() }}</p>
          <button
            type="button"
            (click)="retry()"
            class="mt-2 px-4 py-2 rounded-full bg-[#cc0000] text-white text-[13px] font-medium cursor-pointer hover:opacity-90"
          >Coba lagi</button>
        </div>
      } @else if (watchData(); as w) {
        <div class="max-w-[1440px] mx-auto p-5 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_380px] gap-6">
          <div>
            <!-- Trusted Top-Level Official YouTube Embed (real origin & strict-origin-when-cross-origin referrer) -->
            <div class="relative w-full aspect-video rounded-xl overflow-hidden bg-black">
              @if (w.embedAllowed && embedSafeUrl()) {
                @if (embedSafeUrl(); as safeEmbed) {
                  <iframe
                    [src]="safeEmbed"
                    [title]="w.title"
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen"
                    allowfullscreen
                    referrerpolicy="strict-origin-when-cross-origin"
                    class="w-full h-full border-0"
                  ></iframe>
                }
              } @else {
                <div class="relative w-full h-full flex items-center justify-center">
                  <img
                    [src]="fallbackThumb(w.videoId)"
                    [alt]="w.title"
                    referrerpolicy="no-referrer"
                    class="w-full h-full object-cover brightness-45"
                  />
                  <div class="absolute inset-0 flex flex-col items-center justify-center text-center p-6 text-white">
                    <mat-icon class="!text-[40px] !w-[40px] !h-[40px] mb-2 opacity-90">block</mat-icon>
                    <p class="text-[18px] font-semibold mb-1.5">Pemutaran tersemat dinonaktifkan oleh pemilik video</p>
                    <p class="text-[13px] text-white/80 max-w-[420px]">Pilih video terkait di samping atau telusuri video lain di YouTube.</p>
                  </div>
                </div>
              }
            </div>

            <h1 class="text-[20px] font-semibold leading-snug mt-3.5 mb-2.5">{{ w.title }}</h1>

            <div class="flex items-center gap-3">
              <div class="w-10 h-10 rounded-full bg-[#cc0000] text-white font-semibold text-[15px] flex items-center justify-center shrink-0">
                {{ initial(w.author) }}
              </div>
              <div class="min-w-0">
                <p class="text-[14px] font-semibold truncate">{{ w.author }}</p>
                <p class="text-[12px] opacity-65">
                  {{ w.embedAllowed ? 'Pemutar resmi YouTube' : 'Video terbatas untuk pemutaran tersemat' }}
                </p>
              </div>
            </div>
          </div>

          <!-- Related Videos Sidebar -->
          <aside class="flex flex-col gap-3">
            @for (v of w.related; track v.id) {
              <button
                type="button"
                (click)="openVideo(v.id)"
                class="flex gap-2.5 text-left group cursor-pointer rounded-lg p-0.5 transition-opacity hover:opacity-90"
              >
                <div
                  class="relative w-[168px] aspect-video rounded-lg overflow-hidden shrink-0"
                  [class.bg-[#272727]]="isDark()"
                  [class.bg-[#f2f2f2]]="!isDark()"
                >
                  <img
                    [src]="v.thumb"
                    [alt]="v.title"
                    loading="lazy"
                    referrerpolicy="no-referrer"
                    class="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                  />
                  @if (v.duration) {
                    <span class="absolute right-1.5 bottom-1.5 bg-black/80 text-white text-[11px] font-semibold px-1.5 py-0.5 rounded tabular-nums">
                      {{ v.duration }}
                    </span>
                  }
                </div>
                <div class="min-w-0 flex-1">
                  <p class="text-[13px] font-medium leading-snug line-clamp-2 mb-1">{{ v.title }}</p>
                  <p class="text-[12px] opacity-65 truncate">{{ v.channel }}</p>
                  @if (v.views) {
                    <p class="text-[12px] opacity-65 truncate">{{ v.views }}</p>
                  }
                </div>
              </button>
            }
          </aside>
        </div>
      } @else if (browseData(); as b) {
        <!-- Category Chips -->
        <div class="flex items-center gap-2.5 px-5 py-3 overflow-x-auto no-scrollbar">
          @for (c of categories; track c.label) {
            <button
              type="button"
              (click)="selectCategory(c.q)"
              class="px-3.5 py-1.5 rounded-lg text-[13px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition-opacity hover:opacity-85"
              [class.bg-[#f1f1f1]]="isDark() && b.activeCategory === c.label"
              [class.text-[#0f0f0f]]="isDark() && b.activeCategory === c.label"
              [class.bg-[#272727]]="isDark() && b.activeCategory !== c.label"
              [class.text-[#f1f1f1]]="isDark() && b.activeCategory !== c.label"
              [class.bg-[#0f0f0f]]="!isDark() && b.activeCategory === c.label"
              [class.text-white]="!isDark() && b.activeCategory === c.label"
              [class.bg-[#f2f2f2]]="!isDark() && b.activeCategory !== c.label"
              [class.text-[#0f0f0f]]="!isDark() && b.activeCategory !== c.label"
            >{{ c.label }}</button>
          }
        </div>

        @if (b.videos.length === 0) {
          <div class="py-16 px-6 text-center text-[14px] opacity-70">
            Tidak ada video ditemukan. Coba kata kunci lain di kotak telusur YouTube di atas.
          </div>
        } @else {
          <div class="px-5 pt-2 pb-10 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-x-4 gap-y-7">
            @for (v of b.videos; track v.id) {
              <button
                type="button"
                (click)="openVideo(v.id)"
                class="flex flex-col gap-2.5 text-left group cursor-pointer"
              >
                <div
                  class="relative w-full aspect-video rounded-xl overflow-hidden"
                  [class.bg-[#272727]]="isDark()"
                  [class.bg-[#f2f2f2]]="!isDark()"
                >
                  <img
                    [src]="v.thumb"
                    [alt]="v.title"
                    loading="lazy"
                    referrerpolicy="no-referrer"
                    class="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                  />
                  @if (v.duration) {
                    <span class="absolute right-1.5 bottom-1.5 bg-black/80 text-white text-[11px] font-semibold px-1.5 py-0.5 rounded tabular-nums">
                      {{ v.duration }}
                    </span>
                  }
                </div>
                <div class="flex gap-3 items-start">
                  <div class="w-9 h-9 rounded-full bg-[#cc0000] text-white font-semibold text-[14px] flex items-center justify-center shrink-0">
                    {{ initial(v.channel) }}
                  </div>
                  <div class="min-w-0 flex-1">
                    <p class="text-[15px] font-medium leading-snug line-clamp-2 mb-1">{{ v.title }}</p>
                    <p class="text-[12px] opacity-65 truncate">{{ v.channel }}</p>
                    @if (metaLine(v)) {
                      <p class="text-[12px] opacity-65 truncate">{{ metaLine(v) }}</p>
                    }
                  </div>
                </div>
              </button>
            }
          </div>
        }
      }
    </div>
  `,
})
export class YoutubeView {
  readonly url = input.required<string>();
  readonly reloadKey = input<number>(0);

  protected readonly store = inject(BrowserStore);
  private readonly http = inject(HttpClient);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  protected readonly categories = YT_CATEGORIES;
  protected readonly skeletons = [1, 2, 3, 4, 5, 6, 7, 8];
  protected readonly searchCtrl = new FormControl('', {nonNullable: true});

  protected readonly loading = signal(false);
  protected readonly errorMsg = signal('');
  protected readonly watchData = signal<YtApiWatchResponse | null>(null);
  protected readonly browseData = signal<YtApiBrowseResponse | null>(null);
  protected readonly embedSafeUrl = signal<SafeResourceUrl | null>(null);

  protected readonly isDark = () =>
    this.store.extensions().darkPages ||
    this.store.incognitoMode() ||
    this.store.settings().themeMode === 'dark';

  private readonly embedCache = new Map<string, SafeResourceUrl>();
  private reqSeq = 0;

  constructor() {
    effect(() => {
      const target = this.url();
      void this.reloadKey();
      if (!this.isBrowser || !target) return;
      this.fetchData(target);
    });
  }

  private fetchData(targetUrl: string): void {
    const seq = ++this.reqSeq;
    this.loading.set(true);
    this.errorMsg.set('');

    this.http
      .get<YtApiResponse>(`/api/youtube?url=${encodeURIComponent(targetUrl)}`)
      .subscribe({
        next: (res) => {
          if (seq !== this.reqSeq) return;
          this.loading.set(false);
          const tab = this.store.activeTab();
          if (res.mode === 'watch') {
            this.browseData.set(null);
            this.watchData.set(res);
            this.searchCtrl.setValue('', {emitEvent: false});
            if (SAFE_VIDEO_ID.test(res.videoId) && res.embedAllowed) {
              let safe = this.embedCache.get(res.videoId);
              if (!safe) {
                const embedSrc = `https://www.youtube-nocookie.com/embed/${res.videoId}?rel=0&playsinline=1`;
                safe = this.sanitizer.bypassSecurityTrustResourceUrl(embedSrc);
                this.embedCache.set(res.videoId, safe);
              }
              this.embedSafeUrl.set(safe);
            } else {
              this.embedSafeUrl.set(null);
            }
            if (tab) {
              this.store.updateTabMeta(tab.id, {
                title: `${res.title} - YouTube`,
                loading: false,
              });
            }
          } else {
            this.watchData.set(null);
            this.embedSafeUrl.set(null);
            this.browseData.set(res);
            this.searchCtrl.setValue(res.query, {emitEvent: false});
            if (tab) {
              this.store.updateTabMeta(tab.id, {
                title: res.query ? `${res.query} - YouTube` : 'YouTube',
                loading: false,
              });
            }
          }
        },
        error: (err) => {
          if (seq !== this.reqSeq) return;
          this.loading.set(false);
          this.watchData.set(null);
          this.browseData.set(null);
          this.embedSafeUrl.set(null);
          this.errorMsg.set(err?.error?.error || 'Koneksi ke YouTube gagal.');
          const tab = this.store.activeTab();
          if (tab) {
            this.store.updateTabMeta(tab.id, {loading: false});
          }
        },
      });
  }

  protected retry(): void {
    this.fetchData(this.url());
  }

  protected goHome(): void {
    this.store.navigate('https://www.youtube.com/');
  }

  protected openVideo(videoId: string): void {
    if (!SAFE_VIDEO_ID.test(videoId)) return;
    this.store.navigate(`https://www.youtube.com/watch?v=${videoId}`);
  }

  protected selectCategory(query: string): void {
    const dest = query
      ? `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`
      : 'https://www.youtube.com/';
    this.store.navigate(dest);
  }

  protected submitSearch(event: Event): void {
    event.preventDefault();
    const q = this.searchCtrl.value.trim();
    const dest = q
      ? `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`
      : 'https://www.youtube.com/';
    this.store.navigate(dest);
  }

  protected fallbackThumb(videoId: string): string {
    return SAFE_VIDEO_ID.test(videoId)
      ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`
      : '';
  }

  protected initial(name: string): string {
    return (name?.trim().charAt(0) || 'Y').toUpperCase();
  }

  protected metaLine(v: YtVideoItem): string {
    return [v.views, v.published].filter(Boolean).join(' · ');
  }
}
