import {ChangeDetectionStrategy, Component, inject} from '@angular/core';
import {MatIconModule} from '@angular/material/icon';
import {CHROME_THEME_SWATCHES, CHROME_WALLPAPERS} from '../models/browser.models';
import {BrowserStore} from '../services/browser-store';

@Component({
  selector: 'app-customize-drawer',
  imports: [MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (store.customizeDrawerOpen()) {
      <aside class="chrome-drawer w-[320px] shrink-0 h-full bg-[var(--chrome-surface)] border-l border-[var(--chrome-border)] flex flex-col z-20">
        <div class="flex items-center justify-between px-4 py-3 border-b border-[var(--chrome-border)]">
          <h2 class="text-[15px] font-semibold">Sesuaikan Chrome</h2>
          <button
            type="button"
            (click)="store.customizeDrawerOpen.set(false)"
            class="w-8 h-8 rounded-full hover:bg-[var(--chrome-menu-hover)] flex items-center justify-center cursor-pointer"
            aria-label="Tutup panel"
          >
            <mat-icon class="!text-[19px] !w-[19px] !h-[19px]">close</mat-icon>
          </button>
        </div>

        <div class="flex-1 overflow-y-auto chrome-scroll p-4 space-y-6">
          <!-- Appearance Mode -->
          <section>
            <h3 class="text-[13px] font-medium text-[var(--chrome-text-muted)] mb-2.5">Tampilan</h3>
            <div class="grid grid-cols-2 gap-2 p-1 rounded-xl bg-[var(--chrome-omnibox)]">
              <button
                type="button"
                (click)="store.updateSettings({themeMode: 'light'})"
                class="flex items-center justify-center gap-1.5 py-2 rounded-lg text-[13px] font-medium transition-colors cursor-pointer"
                [class.bg-white]="store.settings().themeMode === 'light'"
                [class.text-slate-900]="store.settings().themeMode === 'light'"
                [class.shadow-xs]="store.settings().themeMode === 'light'"
                [class.text-[var(--chrome-text-muted)]]="store.settings().themeMode !== 'light'"
              >
                <mat-icon class="!text-[16px] !w-[16px] !h-[16px]">light_mode</mat-icon>
                <span>Terang</span>
              </button>
              <button
                type="button"
                (click)="store.updateSettings({themeMode: 'dark'})"
                class="flex items-center justify-center gap-1.5 py-2 rounded-lg text-[13px] font-medium transition-colors cursor-pointer"
                [class.bg-[#35363a]]="store.settings().themeMode === 'dark'"
                [class.text-white]="store.settings().themeMode === 'dark'"
                [class.shadow-xs]="store.settings().themeMode === 'dark'"
                [class.text-[var(--chrome-text-muted)]]="store.settings().themeMode !== 'dark'"
              >
                <mat-icon class="!text-[16px] !w-[16px] !h-[16px]">dark_mode</mat-icon>
                <span>Gelap</span>
              </button>
            </div>
          </section>

          <!-- Color Theme Swatches -->
          <section>
            <h3 class="text-[13px] font-medium text-[var(--chrome-text-muted)] mb-2.5">Warna tema</h3>
            <div class="grid grid-cols-3 gap-2.5">
              @for (sw of swatches; track sw.id) {
                <button
                  type="button"
                  (click)="store.updateSettings({colorTheme: sw.id})"
                  class="flex flex-col items-center gap-1.5 p-2 rounded-xl border transition-colors cursor-pointer"
                  [class.border-[var(--chrome-accent)]]="store.settings().colorTheme === sw.id"
                  [class.bg-[var(--chrome-accent-soft)]]="store.settings().colorTheme === sw.id"
                  [class.border-[var(--chrome-border)]]="store.settings().colorTheme !== sw.id"
                  [class.hover:bg-[var(--chrome-menu-hover)]]="store.settings().colorTheme !== sw.id"
                >
                  <span
                    class="w-10 h-10 rounded-full overflow-hidden border border-black/10 flex"
                    [style.background]="sw.primary"
                  >
                    <span class="w-1/2 h-full" [style.background]="sw.primary"></span>
                    <span class="w-1/2 h-full" [style.background]="sw.secondary"></span>
                  </span>
                  <span class="text-[11px] truncate max-w-full">{{ sw.label }}</span>
                </button>
              }
            </div>
          </section>

          <!-- Wallpaper Selector -->
          <section>
            <h3 class="text-[13px] font-medium text-[var(--chrome-text-muted)] mb-2.5">Latar belakang Tab Baru</h3>
            <div class="grid grid-cols-2 gap-2.5">
              @for (wp of wallpapers; track wp.id) {
                <button
                  type="button"
                  (click)="store.updateSettings({wallpaperUrl: wp.url})"
                  class="group text-left rounded-xl overflow-hidden border-2 transition-colors cursor-pointer"
                  [class.border-[var(--chrome-accent)]]="store.settings().wallpaperUrl === wp.url"
                  [class.border-transparent]="store.settings().wallpaperUrl !== wp.url"
                >
                  @if (wp.url) {
                    <img [src]="wp.url" [alt]="wp.label" class="w-full h-[72px] object-cover" />
                  } @else {
                    <div class="w-full h-[72px] bg-[var(--chrome-omnibox)] flex items-center justify-center text-[var(--chrome-text-muted)]">
                      <mat-icon>block</mat-icon>
                    </div>
                  }
                  <div class="px-2 py-1.5 text-[11px] truncate bg-[var(--chrome-menu-bg)]">{{ wp.label }}</div>
                </button>
              }
            </div>
          </section>

          <!-- Quick Toggles -->
          <section class="space-y-3 pt-2 border-t border-[var(--chrome-border)]">
            <label class="flex items-center justify-between cursor-pointer py-1">
              <span class="text-[13px]">Tampilkan bilah bookmark</span>
              <input
                type="checkbox"
                [checked]="store.settings().showBookmarkBar"
                (change)="store.updateSettings({showBookmarkBar: !store.settings().showBookmarkBar})"
                class="w-4 h-4 accent-[#0b57d0]"
              />
            </label>
            <label class="flex items-center justify-between cursor-pointer py-1">
              <span class="text-[13px]">Tampilkan tombol Beranda</span>
              <input
                type="checkbox"
                [checked]="store.settings().showHomeButton"
                (change)="store.updateSettings({showHomeButton: !store.settings().showHomeButton})"
                class="w-4 h-4 accent-[#0b57d0]"
              />
            </label>
            <label class="flex items-center justify-between cursor-pointer py-1">
              <span class="text-[13px]">Tampilkan pintasan</span>
              <input
                type="checkbox"
                [checked]="store.settings().showShortcuts"
                (change)="store.updateSettings({showShortcuts: !store.settings().showShortcuts})"
                class="w-4 h-4 accent-[#0b57d0]"
              />
            </label>
          </section>
        </div>
      </aside>
    }
  `,
})
export class CustomizeDrawer {
  protected readonly store = inject(BrowserStore);
  protected readonly swatches = CHROME_THEME_SWATCHES;
  protected readonly wallpapers = CHROME_WALLPAPERS;
}
