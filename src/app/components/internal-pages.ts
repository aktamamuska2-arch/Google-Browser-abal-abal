import {ChangeDetectionStrategy, Component, computed, inject, signal} from '@angular/core';
import {FormControl, FormGroup, ReactiveFormsModule, Validators} from '@angular/forms';
import {MatIconModule} from '@angular/material/icon';
import {CHROME_THEME_SWATCHES, CHROME_WALLPAPERS} from '../models/browser.models';
import type {BookmarkItem, HistoryItem, SearchEngineId} from '../models/browser.models';
import {BrowserStore} from '../services/browser-store';
import {formatTimeClock, getDateBucket} from '../utils/url.utils';
import {FaviconBadge} from './favicon-badge';

@Component({
  selector: 'app-history-page',
  imports: [ReactiveFormsModule, MatIconModule, FaviconBadge],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="h-full w-full flex flex-col bg-[var(--chrome-page-bg)] text-[var(--chrome-text)]">
      <header class="shrink-0 h-[56px] px-6 border-b border-[var(--chrome-border)] flex items-center justify-between gap-6">
        <div class="flex items-center gap-3 shrink-0">
          <mat-icon class="text-[var(--chrome-accent)]">history</mat-icon>
          <h1 class="text-[18px] font-medium">Histori</h1>
        </div>
        <div class="flex-1 max-w-[520px] flex items-center h-[38px] px-4 rounded-full bg-[var(--chrome-omnibox)]">
          <mat-icon class="!text-[18px] !w-[18px] !h-[18px] text-[var(--chrome-text-muted)] mr-2.5">search</mat-icon>
          <input
            [formControl]="filterCtrl"
            type="text"
            placeholder="Telusuri histori"
            class="flex-1 bg-transparent text-[13px] outline-none min-w-0"
          />
        </div>
        <button
          type="button"
          (click)="store.clearHistory()"
          [disabled]="store.history().length === 0"
          class="px-4 py-1.5 rounded-full text-[13px] font-medium border border-[var(--chrome-border-strong)] hover:bg-[var(--chrome-menu-hover)] disabled:opacity-40 cursor-pointer shrink-0 whitespace-nowrap"
        >Hapus data penjelajahan</button>
      </header>

      <div class="flex-1 overflow-y-auto chrome-scroll px-6 py-6">
        <div class="max-w-[820px] mx-auto space-y-6">
          @if (grouped().length === 0) {
            <div class="py-16 text-center text-[var(--chrome-text-muted)]">
              <mat-icon class="!text-[40px] !w-[40px] !h-[40px] opacity-40 mb-3">history_toggle_off</mat-icon>
              <p class="text-[15px] font-medium text-[var(--chrome-text)] mb-1">Histori penjelajahan kosong</p>
              <p class="text-[13px]">Halaman yang Anda kunjungi di luar mode Samaran akan muncul di sini.</p>
            </div>
          } @else {
            @for (group of grouped(); track group.label) {
              <section class="rounded-2xl border border-[var(--chrome-border)] bg-[var(--chrome-surface)] overflow-hidden">
                <div class="px-5 py-3 border-b border-[var(--chrome-border)] text-[14px] font-medium">
                  {{ group.label }}
                </div>
                <div class="divide-y divide-[var(--chrome-border)]">
                  @for (item of group.items; track item.id) {
                    <div class="group flex items-center gap-4 px-5 py-2.5 hover:bg-[var(--chrome-menu-hover)] transition-colors">
                      <span class="w-12 text-[12px] text-[var(--chrome-text-muted)] tabular-nums shrink-0">{{ formatClock(item.visitedAt) }}</span>
                      <app-favicon-badge [url]="item.url" [size]="16" />
                      <button
                        type="button"
                        (click)="store.navigate(item.url)"
                        class="flex-1 min-w-0 text-left flex items-center gap-3 cursor-pointer"
                      >
                        <span class="text-[13px] font-medium truncate">{{ item.title }}</span>
                        <span class="text-[12px] text-[var(--chrome-text-muted)] truncate hidden sm:inline">{{ item.domain }}</span>
                      </button>
                      <button
                        type="button"
                        (click)="store.newTab(item.url)"
                        class="opacity-0 group-hover:opacity-100 w-7 h-7 rounded-full hover:bg-black/10 dark:hover:bg-white/10 flex items-center justify-center text-[var(--chrome-text-muted)] cursor-pointer"
                        title="Buka di tab baru"
                      >
                        <mat-icon class="!text-[16px] !w-[16px] !h-[16px]">open_in_new</mat-icon>
                      </button>
                      <button
                        type="button"
                        (click)="store.deleteHistoryItem(item.id)"
                        class="opacity-0 group-hover:opacity-100 w-7 h-7 rounded-full hover:bg-black/10 dark:hover:bg-white/10 flex items-center justify-center text-[var(--chrome-text-muted)] cursor-pointer"
                        title="Hapus dari histori"
                      >
                        <mat-icon class="!text-[16px] !w-[16px] !h-[16px]">delete</mat-icon>
                      </button>
                    </div>
                  }
                </div>
              </section>
            }
          }
        </div>
      </div>
    </div>
  `,
})
export class HistoryPage {
  protected readonly store = inject(BrowserStore);
  protected readonly filterCtrl = new FormControl('', {nonNullable: true});
  protected readonly filterText = signal('');

  constructor() {
    this.filterCtrl.valueChanges.subscribe((v) => this.filterText.set(v.trim().toLowerCase()));
  }

  protected readonly grouped = computed(() => {
    const q = this.filterText();
    const list = this.store.history().filter((h) => {
      if (!q) return true;
      return h.title.toLowerCase().includes(q) || h.url.toLowerCase().includes(q);
    });
    const buckets = new Map<string, HistoryItem[]>();
    for (const item of list) {
      const label = getDateBucket(item.visitedAt);
      const existing = buckets.get(label) ?? [];
      existing.push(item);
      buckets.set(label, existing);
    }
    return Array.from(buckets.entries()).map(([label, items]) => ({label, items}));
  });

  protected formatClock(ts: number): string {
    return formatTimeClock(ts);
  }
}

@Component({
  selector: 'app-bookmarks-page',
  imports: [ReactiveFormsModule, MatIconModule, FaviconBadge],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="h-full w-full flex flex-col bg-[var(--chrome-page-bg)] text-[var(--chrome-text)]">
      <header class="shrink-0 h-[56px] px-6 border-b border-[var(--chrome-border)] flex items-center justify-between gap-6">
        <div class="flex items-center gap-3 shrink-0">
          <mat-icon class="text-[var(--chrome-accent)]">star</mat-icon>
          <h1 class="text-[18px] font-medium">Pengelola bookmark</h1>
        </div>
        <div class="flex-1 max-w-[520px] flex items-center h-[38px] px-4 rounded-full bg-[var(--chrome-omnibox)]">
          <mat-icon class="!text-[18px] !w-[18px] !h-[18px] text-[var(--chrome-text-muted)] mr-2.5">search</mat-icon>
          <input
            [formControl]="filterCtrl"
            type="text"
            placeholder="Telusuri bookmark"
            class="flex-1 bg-transparent text-[13px] outline-none min-w-0"
          />
        </div>
        <button
          type="button"
          (click)="openAddModal()"
          class="px-4 py-1.5 rounded-full text-[13px] font-medium bg-[var(--chrome-accent)] text-white dark:text-[#041e49] inline-flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap"
        >
          <mat-icon class="!text-[17px] !w-[17px] !h-[17px]">add</mat-icon>
          <span>Tambah bookmark</span>
        </button>
      </header>

      <div class="flex-1 flex min-h-0">
        <!-- Folder Sidebar -->
        <aside class="w-[230px] shrink-0 border-r border-[var(--chrome-border)] p-3 space-y-1 hidden sm:block">
          <button
            type="button"
            (click)="activeFolder.set('all')"
            class="w-full flex items-center gap-3 px-3 py-2 rounded-full text-[13px] font-medium transition-colors cursor-pointer"
            [class.bg-[var(--chrome-accent-soft)]]="activeFolder() === 'all'"
            [class.text-[var(--chrome-accent-text)]]="activeFolder() === 'all'"
          >
            <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">bookmarks</mat-icon>
            <span>Semua bookmark</span>
          </button>
          <button
            type="button"
            (click)="activeFolder.set('bar')"
            class="w-full flex items-center gap-3 px-3 py-2 rounded-full text-[13px] font-medium transition-colors cursor-pointer"
            [class.bg-[var(--chrome-accent-soft)]]="activeFolder() === 'bar'"
            [class.text-[var(--chrome-accent-text)]]="activeFolder() === 'bar'"
          >
            <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">folder</mat-icon>
            <span>Bilah bookmark</span>
          </button>
          <button
            type="button"
            (click)="activeFolder.set('other')"
            class="w-full flex items-center gap-3 px-3 py-2 rounded-full text-[13px] font-medium transition-colors cursor-pointer"
            [class.bg-[var(--chrome-accent-soft)]]="activeFolder() === 'other'"
            [class.text-[var(--chrome-accent-text)]]="activeFolder() === 'other'"
          >
            <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">folder_open</mat-icon>
            <span>Bookmark lainnya</span>
          </button>
        </aside>

        <!-- Bookmarks List -->
        <div class="flex-1 overflow-y-auto chrome-scroll p-6">
          <div class="max-w-[780px] mx-auto">
            @if (filtered().length === 0) {
              <div class="py-16 text-center text-[var(--chrome-text-muted)] text-[14px]">
                Tidak ada bookmark di folder ini.
              </div>
            } @else {
              <div class="rounded-2xl border border-[var(--chrome-border)] bg-[var(--chrome-surface)] divide-y divide-[var(--chrome-border)] overflow-hidden">
                @for (bm of filtered(); track bm.id) {
                  <div class="group flex items-center gap-3.5 px-5 py-3 hover:bg-[var(--chrome-menu-hover)] transition-colors">
                    <app-favicon-badge [url]="bm.url" [size]="18" />
                    <button
                      type="button"
                      (click)="store.navigate(bm.url)"
                      class="flex-1 min-w-0 text-left cursor-pointer"
                    >
                      <span class="block text-[14px] font-medium truncate">{{ bm.title }}</span>
                      <span class="block text-[12px] text-[var(--chrome-text-muted)] truncate">{{ bm.url }}</span>
                    </button>
                    <button
                      type="button"
                      (click)="openEditModal(bm)"
                      class="opacity-0 group-hover:opacity-100 w-8 h-8 rounded-full hover:bg-black/10 dark:hover:bg-white/10 flex items-center justify-center text-[var(--chrome-text-muted)] cursor-pointer"
                      title="Edit"
                    >
                      <mat-icon class="!text-[17px] !w-[17px] !h-[17px]">edit</mat-icon>
                    </button>
                    <button
                      type="button"
                      (click)="store.removeBookmark(bm.id)"
                      class="opacity-0 group-hover:opacity-100 w-8 h-8 rounded-full hover:bg-black/10 dark:hover:bg-white/10 flex items-center justify-center text-[var(--chrome-text-muted)] cursor-pointer"
                      title="Hapus"
                    >
                      <mat-icon class="!text-[17px] !w-[17px] !h-[17px]">delete</mat-icon>
                    </button>
                  </div>
                }
              </div>
            }
          </div>
        </div>
      </div>

      @if (modalOpen()) {
        <div
          class="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          tabindex="-1"
          (click)="modalOpen.set(false)"
          (keydown.escape)="modalOpen.set(false)"
        >
          <div
            class="chrome-pop w-full max-w-[420px] rounded-2xl bg-[var(--chrome-menu-bg)] border border-[var(--chrome-border)] shadow-xl p-5"
            role="document"
            tabindex="-1"
            (click)="$event.stopPropagation()"
            (keydown)="$event.stopPropagation()"
          >
            <h2 class="text-[16px] font-semibold mb-4">{{ editingId() ? 'Edit bookmark' : 'Tambah bookmark baru' }}</h2>
            <form [formGroup]="form" (ngSubmit)="saveBookmark()" class="space-y-4">
              <div>
                <label for="bm-title" class="block text-[12px] text-[var(--chrome-text-muted)] mb-1">Nama</label>
                <input id="bm-title" formControlName="title" type="text" class="w-full px-3 py-2 rounded-lg bg-[var(--chrome-omnibox)] text-[14px] border border-[var(--chrome-border)] outline-none focus:border-[var(--chrome-accent)]" />
              </div>
              <div>
                <label for="bm-url" class="block text-[12px] text-[var(--chrome-text-muted)] mb-1">URL</label>
                <input id="bm-url" formControlName="url" type="text" placeholder="https://..." class="w-full px-3 py-2 rounded-lg bg-[var(--chrome-omnibox)] text-[14px] border border-[var(--chrome-border)] outline-none focus:border-[var(--chrome-accent)]" />
              </div>
              <div>
                <label for="bm-folder" class="block text-[12px] text-[var(--chrome-text-muted)] mb-1">Folder</label>
                <select id="bm-folder" formControlName="folder" class="w-full px-3 py-2 rounded-lg bg-[var(--chrome-omnibox)] text-[14px] border border-[var(--chrome-border)] outline-none">
                  <option value="bar">Bilah bookmark</option>
                  <option value="other">Bookmark lainnya</option>
                </select>
              </div>
              <div class="flex justify-end gap-2 pt-2">
                <button type="button" (click)="modalOpen.set(false)" class="px-4 py-1.5 rounded-full text-[13px] font-medium border border-[var(--chrome-border-strong)] cursor-pointer">Batal</button>
                <button type="submit" [disabled]="form.invalid" class="px-4 py-1.5 rounded-full text-[13px] font-medium bg-[var(--chrome-accent)] text-white dark:text-[#041e49] disabled:opacity-40 cursor-pointer">Simpan</button>
              </div>
            </form>
          </div>
        </div>
      }
    </div>
  `,
})
export class BookmarksPage {
  protected readonly store = inject(BrowserStore);
  protected readonly activeFolder = signal<'all' | 'bar' | 'other'>('all');
  protected readonly filterCtrl = new FormControl('', {nonNullable: true});
  protected readonly filterText = signal('');
  protected readonly modalOpen = signal(false);
  protected readonly editingId = signal<string | null>(null);

  protected readonly form = new FormGroup({
    title: new FormControl('', {nonNullable: true, validators: [Validators.required]}),
    url: new FormControl('', {nonNullable: true, validators: [Validators.required]}),
    folder: new FormControl<'bar' | 'other'>('bar', {nonNullable: true}),
  });

  constructor() {
    this.filterCtrl.valueChanges.subscribe((v) => this.filterText.set(v.trim().toLowerCase()));
  }

  protected readonly filtered = computed(() => {
    const folder = this.activeFolder();
    const q = this.filterText();
    return this.store.bookmarks().filter((b) => {
      if (folder !== 'all' && b.folder !== folder) return false;
      if (!q) return true;
      return b.title.toLowerCase().includes(q) || b.url.toLowerCase().includes(q);
    });
  });

  protected openAddModal(): void {
    this.editingId.set(null);
    this.form.reset({title: '', url: 'https://', folder: this.activeFolder() === 'other' ? 'other' : 'bar'});
    this.modalOpen.set(true);
  }

  protected openEditModal(bm: BookmarkItem): void {
    this.editingId.set(bm.id);
    this.form.reset({title: bm.title, url: bm.url, folder: bm.folder});
    this.modalOpen.set(true);
  }

  protected saveBookmark(): void {
    if (this.form.invalid) return;
    const {title, url, folder} = this.form.getRawValue();
    const id = this.editingId();
    if (id) {
      this.store.updateBookmark(id, {title, url, folder});
    } else {
      this.store.addBookmark(title, url, folder);
    }
    this.modalOpen.set(false);
  }
}

@Component({
  selector: 'app-downloads-page',
  imports: [MatIconModule, FaviconBadge],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="h-full w-full flex flex-col bg-[var(--chrome-page-bg)] text-[var(--chrome-text)]">
      <header class="shrink-0 h-[56px] px-6 border-b border-[var(--chrome-border)] flex items-center justify-between">
        <div class="flex items-center gap-3">
          <mat-icon class="text-[var(--chrome-accent)]">download</mat-icon>
          <h1 class="text-[18px] font-medium">Histori download</h1>
        </div>
        <button
          type="button"
          (click)="store.clearDownloads()"
          [disabled]="store.downloads().length === 0"
          class="px-4 py-1.5 rounded-full text-[13px] font-medium border border-[var(--chrome-border-strong)] hover:bg-[var(--chrome-menu-hover)] disabled:opacity-40 cursor-pointer"
        >Hapus semua</button>
      </header>

      <div class="flex-1 overflow-y-auto chrome-scroll p-6">
        <div class="max-w-[740px] mx-auto space-y-3">
          @if (store.downloads().length === 0) {
            <div class="py-16 text-center text-[var(--chrome-text-muted)]">
              <mat-icon class="!text-[40px] !w-[40px] !h-[40px] opacity-40 mb-3">cloud_download</mat-icon>
              <p class="text-[15px] font-medium text-[var(--chrome-text)] mb-1">Belum ada file yang diunduh</p>
              <p class="text-[13px]">Gunakan menu titik tiga → Simpan halaman untuk mengunduh halaman web.</p>
            </div>
          } @else {
            @for (dl of store.downloads(); track dl.id) {
              <div class="flex items-center gap-4 p-4 rounded-2xl border border-[var(--chrome-border)] bg-[var(--chrome-surface)]">
                <span class="w-10 h-10 rounded-full bg-[var(--chrome-accent-soft)] flex items-center justify-center shrink-0">
                  <app-favicon-badge [url]="dl.url" [size]="20" />
                </span>
                <div class="flex-1 min-w-0">
                  <p class="text-[14px] font-medium truncate">{{ dl.filename }}</p>
                  <p class="text-[12px] text-[var(--chrome-text-muted)] truncate">{{ dl.url }}</p>
                  <p class="text-[11px] text-[var(--chrome-text-muted)] mt-0.5 tabular-nums">{{ dl.sizeLabel }} · {{ formatTime(dl.downloadedAt) }}</p>
                </div>
                <button
                  type="button"
                  (click)="store.navigate(dl.url)"
                  class="px-3 py-1.5 rounded-full text-[12px] font-medium border border-[var(--chrome-border-strong)] hover:bg-[var(--chrome-menu-hover)] cursor-pointer shrink-0"
                >Buka sumber</button>
              </div>
            }
          }
        </div>
      </div>
    </div>
  `,
})
export class DownloadsPage {
  protected readonly store = inject(BrowserStore);

  protected formatTime(ts: number): string {
    return new Date(ts).toLocaleString('id-ID', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  }
}

@Component({
  selector: 'app-settings-page',
  imports: [MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="h-full w-full flex flex-col bg-[var(--chrome-page-bg)] text-[var(--chrome-text)]">
      <header class="shrink-0 h-[56px] px-6 border-b border-[var(--chrome-border)] flex items-center gap-3">
        <mat-icon class="text-[var(--chrome-accent)]">settings</mat-icon>
        <h1 class="text-[18px] font-medium">Setelan</h1>
      </header>

      <div class="flex-1 flex min-h-0">
        <nav class="w-[230px] shrink-0 border-r border-[var(--chrome-border)] p-3 space-y-1 hidden sm:block">
          @for (nav of navItems; track nav.id) {
            <button
              type="button"
              (click)="activeSection.set(nav.id)"
              class="w-full flex items-center gap-3 px-3 py-2 rounded-full text-[13px] font-medium transition-colors cursor-pointer"
              [class.bg-[var(--chrome-accent-soft)]]="activeSection() === nav.id"
              [class.text-[var(--chrome-accent-text)]]="activeSection() === nav.id"
            >
              <mat-icon class="!text-[18px] !w-[18px] !h-[18px]">{{ nav.icon }}</mat-icon>
              <span>{{ nav.label }}</span>
            </button>
          }
        </nav>

        <div class="flex-1 overflow-y-auto chrome-scroll p-6">
          <div class="max-w-[680px] mx-auto space-y-6">
            @switch (activeSection()) {
              @case ('appearance') {
                <h2 class="text-[16px] font-medium">Tampilan</h2>
                <div class="rounded-2xl border border-[var(--chrome-border)] bg-[var(--chrome-surface)] divide-y divide-[var(--chrome-border)] overflow-hidden">
                  <div class="p-4 flex items-center justify-between gap-4">
                    <div>
                      <p class="text-[14px] font-medium">Mode warna</p>
                      <p class="text-[12px] text-[var(--chrome-text-muted)]">Pilih tampilan terang atau gelap untuk seluruh jendela Chrome.</p>
                    </div>
                    <div class="flex p-1 rounded-full bg-[var(--chrome-omnibox)] shrink-0">
                      <button
                        type="button"
                        (click)="store.updateSettings({themeMode: 'light'})"
                        class="px-3.5 py-1 rounded-full text-[12px] font-medium cursor-pointer"
                        [class.bg-white]="store.settings().themeMode === 'light'"
                        [class.text-slate-900]="store.settings().themeMode === 'light'"
                      >Terang</button>
                      <button
                        type="button"
                        (click)="store.updateSettings({themeMode: 'dark'})"
                        class="px-3.5 py-1 rounded-full text-[12px] font-medium cursor-pointer"
                        [class.bg-[#35363a]]="store.settings().themeMode === 'dark'"
                        [class.text-white]="store.settings().themeMode === 'dark'"
                      >Gelap</button>
                    </div>
                  </div>

                  <div class="p-4">
                    <p class="text-[14px] font-medium mb-3">Warna tema Chrome</p>
                    <div class="flex flex-wrap gap-2.5">
                      @for (sw of swatches; track sw.id) {
                        <button
                          type="button"
                          (click)="store.updateSettings({colorTheme: sw.id})"
                          class="flex items-center gap-2 px-3 py-1.5 rounded-full border text-[12px] cursor-pointer"
                          [class.border-[var(--chrome-accent)]]="store.settings().colorTheme === sw.id"
                          [class.bg-[var(--chrome-accent-soft)]]="store.settings().colorTheme === sw.id"
                          [class.border-[var(--chrome-border)]]="store.settings().colorTheme !== sw.id"
                        >
                          <span class="w-3.5 h-3.5 rounded-full border border-black/15" [style.background]="sw.secondary"></span>
                          <span>{{ sw.label }}</span>
                        </button>
                      }
                    </div>
                  </div>

                  <div class="p-4">
                    <p class="text-[14px] font-medium mb-3">Wallpaper Tab Baru</p>
                    <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                      @for (wp of wallpapers; track wp.id) {
                        <button
                          type="button"
                          (click)="store.updateSettings({wallpaperUrl: wp.url})"
                          class="rounded-xl overflow-hidden border-2 cursor-pointer"
                          [class.border-[var(--chrome-accent)]]="store.settings().wallpaperUrl === wp.url"
                          [class.border-transparent]="store.settings().wallpaperUrl !== wp.url"
                        >
                          @if (wp.url) {
                            <img [src]="wp.url" [alt]="wp.label" class="w-full h-14 object-cover" />
                          } @else {
                            <div class="w-full h-14 bg-[var(--chrome-omnibox)] flex items-center justify-center text-[var(--chrome-text-muted)]">
                              <mat-icon class="!text-[18px]">block</mat-icon>
                            </div>
                          }
                        </button>
                      }
                    </div>
                  </div>

                  <label class="p-4 flex items-center justify-between cursor-pointer">
                    <span class="text-[14px]">Tampilkan bilah bookmark (Ctrl+Shift+B)</span>
                    <input
                      type="checkbox"
                      [checked]="store.settings().showBookmarkBar"
                      (change)="store.updateSettings({showBookmarkBar: !store.settings().showBookmarkBar})"
                      class="w-4 h-4 accent-[#0b57d0]"
                    />
                  </label>

                  <label class="p-4 flex items-center justify-between cursor-pointer">
                    <span class="text-[14px]">Tampilkan tombol Beranda</span>
                    <input
                      type="checkbox"
                      [checked]="store.settings().showHomeButton"
                      (change)="store.updateSettings({showHomeButton: !store.settings().showHomeButton})"
                      class="w-4 h-4 accent-[#0b57d0]"
                    />
                  </label>
                </div>
              }

              @case ('search') {
                <h2 class="text-[16px] font-medium">Mesin telusur</h2>
                <div class="rounded-2xl border border-[var(--chrome-border)] bg-[var(--chrome-surface)] p-4 flex items-center justify-between gap-4">
                  <div>
                    <p class="text-[14px] font-medium">Mesin telusur di kolom alamat</p>
                    <p class="text-[12px] text-[var(--chrome-text-muted)]">Digunakan saat Anda mengetik kata kunci langsung di Omnibox.</p>
                  </div>
                  <select
                    [value]="store.settings().defaultSearchEngine"
                    (change)="setEngine($event)"
                    class="px-3 py-2 rounded-lg bg-[var(--chrome-omnibox)] border border-[var(--chrome-border)] text-[13px] outline-none"
                  >
                    <option value="google">Google Search (Web + Wikipedia)</option>
                    <option value="duckduckgo">DuckDuckGo Web</option>
                    <option value="wikipedia">Wikipedia Indonesia</option>
                  </select>
                </div>
              }

              @case ('privacy') {
                <h2 class="text-[16px] font-medium">Privasi & ekstensi</h2>
                <div class="rounded-2xl border border-[var(--chrome-border)] bg-[var(--chrome-surface)] divide-y divide-[var(--chrome-border)] overflow-hidden">
                  <label class="p-4 flex items-center justify-between cursor-pointer">
                    <div>
                      <p class="text-[14px] font-medium">Pemblokir iklan & pelacak dasar</p>
                      <p class="text-[12px] text-[var(--chrome-text-muted)]">Menyaring skrip iklan umum saat memuat situs melalui proxy.</p>
                    </div>
                    <input
                      type="checkbox"
                      [checked]="store.extensions().adblock"
                      (change)="store.toggleExtension('adblock')"
                      class="w-4 h-4 accent-[#0b57d0]"
                    />
                  </label>
                  <label class="p-4 flex items-center justify-between cursor-pointer">
                    <div>
                      <p class="text-[14px] font-medium">Mode gelap halaman web</p>
                      <p class="text-[12px] text-[var(--chrome-text-muted)]">Mengubah situs web terang menjadi gelap secara otomatis.</p>
                    </div>
                    <input
                      type="checkbox"
                      [checked]="store.extensions().darkPages"
                      (change)="store.toggleExtension('darkPages')"
                      class="w-4 h-4 accent-[#0b57d0]"
                    />
                  </label>
                  <label class="p-4 flex items-center justify-between cursor-pointer">
                    <div>
                      <p class="text-[14px] font-medium">Mode baca cepat otomatis</p>
                      <p class="text-[12px] text-[var(--chrome-text-muted)]">Membuka artikel dalam tampilan baca minimalis saat tab baru dimuat.</p>
                    </div>
                    <input
                      type="checkbox"
                      [checked]="store.extensions().autoReader"
                      (change)="store.toggleExtension('autoReader')"
                      class="w-4 h-4 accent-[#0b57d0]"
                    />
                  </label>
                  <div class="p-4 flex items-center justify-between gap-4">
                    <div>
                      <p class="text-[14px] font-medium">Hapus histori penjelajahan</p>
                      <p class="text-[12px] text-[var(--chrome-text-muted)]">Menghapus seluruh catatan kunjungan dari browser ini.</p>
                    </div>
                    <button
                      type="button"
                      (click)="store.clearHistory()"
                      class="px-4 py-1.5 rounded-full text-[13px] font-medium border border-[var(--chrome-border-strong)] hover:bg-[var(--chrome-menu-hover)] cursor-pointer shrink-0"
                    >Hapus data</button>
                  </div>
                </div>
              }

              @case ('about') {
                <h2 class="text-[16px] font-medium">Tentang Chrome</h2>
                <div class="rounded-2xl border border-[var(--chrome-border)] bg-[var(--chrome-surface)] p-6 flex items-center gap-4">
                  <svg width="42" height="42" viewBox="0 0 24 24" class="shrink-0" aria-hidden="true">
                    <circle cx="12" cy="12" r="10.5" fill="#fff" />
                    <path d="M12 1.5A10.5 10.5 0 0 1 21.1 6.8H12a5.2 5.2 0 0 0-4.5 2.6L4.2 3.7A10.4 10.4 0 0 1 12 1.5Z" fill="#EA4335" />
                    <path d="M4.2 3.7l3.3 5.7A5.2 5.2 0 0 0 12 17.2l-3.1 5.3A10.5 10.5 0 0 1 4.2 3.7Z" fill="#34A853" />
                    <path d="M21.1 6.8A10.5 10.5 0 0 1 8.9 22.5l3.1-5.3a5.2 5.2 0 0 0 4.5-7.8l4.6-2.6Z" fill="#FBBC05" />
                    <circle cx="12" cy="12" r="4.1" fill="#4285F4" />
                  </svg>
                  <div>
                    <p class="text-[16px] font-semibold">Google Chrome Web Edition</p>
                    <p class="text-[13px] text-[var(--chrome-text-muted)]">Dilengkapi proxy penjelajahan aman, tab grup, mode Samaran, pencarian web langsung, dan Mode Baca.</p>
                  </div>
                </div>
              }
            }
          </div>
        </div>
      </div>
    </div>
  `,
})
export class SettingsPage {
  protected readonly store = inject(BrowserStore);
  protected readonly activeSection = signal<'appearance' | 'search' | 'privacy' | 'about'>('appearance');
  protected readonly swatches = CHROME_THEME_SWATCHES;
  protected readonly wallpapers = CHROME_WALLPAPERS;

  protected readonly navItems: {id: 'appearance' | 'search' | 'privacy' | 'about'; label: string; icon: string}[] = [
    {id: 'appearance', label: 'Tampilan', icon: 'palette'},
    {id: 'search', label: 'Mesin telusur', icon: 'search'},
    {id: 'privacy', label: 'Privasi & ekstensi', icon: 'security'},
    {id: 'about', label: 'Tentang Chrome', icon: 'info'},
  ];

  protected setEngine(event: Event): void {
    const val = (event.target as HTMLSelectElement).value as SearchEngineId;
    this.store.updateSettings({defaultSearchEngine: val});
  }
}
