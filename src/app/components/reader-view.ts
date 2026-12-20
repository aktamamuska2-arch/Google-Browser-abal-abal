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
import {MatIconModule} from '@angular/material/icon';
import type {ReaderData} from '../models/browser.models';
import {BrowserStore} from '../services/browser-store';

@Component({
  selector: 'app-reader-view',
  imports: [MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="h-full w-full overflow-y-auto chrome-scroll bg-[#fbfaf7] dark:bg-[#1e1f22] text-[#222222] dark:text-[#e8eaed]">
      <div class="sticky top-0 z-10 flex items-center justify-between px-6 py-2.5 bg-[#fbfaf7]/90 dark:bg-[#1e1f22]/90 backdrop-blur border-b border-black/8 dark:border-white/10">
        <div class="flex items-center gap-2 text-[12px] text-[var(--chrome-text-muted)]">
          <mat-icon class="!text-[16px] !w-[16px] !h-[16px]">auto_stories</mat-icon>
          <span>Mode Baca</span>
          @if (data(); as d) {
            <span>·</span>
            <span>{{ d.domain }}</span>
          }
        </div>
        <div class="flex items-center gap-1.5">
          <button
            type="button"
            (click)="decreaseFont()"
            class="w-8 h-8 rounded-full hover:bg-black/5 dark:hover:bg-white/10 text-[13px] font-medium cursor-pointer"
            title="Perkecil teks"
          >A-</button>
          <button
            type="button"
            (click)="increaseFont()"
            class="w-8 h-8 rounded-full hover:bg-black/5 dark:hover:bg-white/10 text-[14px] font-medium cursor-pointer"
            title="Perbesar teks"
          >A+</button>
          <button
            type="button"
            (click)="store.toggleReaderMode(undefined, false)"
            class="ml-2 px-3 py-1 rounded-full text-[12px] font-medium border border-[var(--chrome-border-strong)] hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
          >Tampilan Asli</button>
        </div>
      </div>

      <article class="max-w-[720px] mx-auto px-6 py-10">
        @if (loading()) {
          <div class="animate-pulse space-y-4">
            <div class="h-8 w-3/4 rounded bg-black/10 dark:bg-white/10"></div>
            <div class="h-4 w-48 rounded bg-black/10 dark:bg-white/10"></div>
            <div class="h-64 w-full rounded-xl bg-black/5 dark:bg-white/5"></div>
            <div class="h-4 w-full rounded bg-black/5 dark:bg-white/5"></div>
            <div class="h-4 w-5/6 rounded bg-black/5 dark:bg-white/5"></div>
          </div>
        } @else if (errorMsg()) {
          <div class="py-12 text-center">
            <p class="text-[16px] font-medium mb-2">Mode Baca tidak tersedia</p>
            <p class="text-[13px] text-[var(--chrome-text-muted)] mb-5">{{ errorMsg() }}</p>
            <button
              type="button"
              (click)="store.toggleReaderMode(undefined, false)"
              class="px-4 py-2 rounded-full bg-[var(--chrome-accent)] text-white dark:text-[#041e49] text-[13px] font-medium cursor-pointer"
            >Kembali ke halaman asli</button>
          </div>
        } @else if (data(); as d) {
          <h1 class="text-[32px] font-semibold tracking-tight leading-tight mb-3">{{ d.title }}</h1>
          <p class="text-[13px] text-[var(--chrome-text-muted)] mb-6">{{ d.domain }}</p>
          @if (d.heroImage) {
            <img
              [src]="d.heroImage"
              [alt]="d.title"
              referrerpolicy="no-referrer"
              class="w-full max-h-[380px] object-cover rounded-xl mb-8"
            />
          }
          @if (d.excerpt && d.blocks.length === 0) {
            <p [style.fontSize.px]="fontSize()" class="leading-[1.8]">{{ d.excerpt }}</p>
          }
          <div class="space-y-4 leading-[1.8]" [style.fontSize.px]="fontSize()">
            @for (b of d.blocks; track $index) {
              @switch (b.tag) {
                @case ('h1') { <h2 class="text-[1.45em] font-semibold pt-4">{{ b.text }}</h2> }
                @case ('h2') { <h2 class="text-[1.3em] font-semibold pt-4">{{ b.text }}</h2> }
                @case ('h3') { <h3 class="text-[1.12em] font-semibold pt-3">{{ b.text }}</h3> }
                @case ('blockquote') {
                  <blockquote class="px-5 py-3 rounded-xl bg-black/[0.03] dark:bg-white/[0.05] italic opacity-90">{{ b.text }}</blockquote>
                }
                @case ('li') {
                  <p class="pl-5 relative before:content-['•'] before:absolute before:left-1 before:opacity-60">{{ b.text }}</p>
                }
                @default { <p>{{ b.text }}</p> }
              }
            }
          </div>
        }
      </article>
    </div>
  `,
})
export class ReaderView {
  readonly url = input.required<string>();
  protected readonly store = inject(BrowserStore);
  private readonly http = inject(HttpClient);
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  protected readonly loading = signal(false);
  protected readonly data = signal<ReaderData | null>(null);
  protected readonly errorMsg = signal<string | null>(null);
  protected readonly fontSize = signal(18);

  constructor() {
    effect(() => {
      const target = this.url();
      if (!this.isBrowser || !target) return;
      this.loading.set(true);
      this.errorMsg.set(null);
      this.http.get<ReaderData>(`/api/reader?url=${encodeURIComponent(target)}`).subscribe({
        next: (res) => {
          this.data.set(res);
          this.loading.set(false);
        },
        error: () => {
          this.errorMsg.set('Gagal mengekstrak konten artikel dari halaman ini.');
          this.loading.set(false);
        },
      });
    });
  }

  protected decreaseFont(): void {
    this.fontSize.update((s) => Math.max(14, s - 2));
  }

  protected increaseFont(): void {
    this.fontSize.update((s) => Math.min(26, s + 2));
  }
}
