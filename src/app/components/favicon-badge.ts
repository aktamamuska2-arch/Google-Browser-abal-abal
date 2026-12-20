import {ChangeDetectionStrategy, Component, computed, input, signal} from '@angular/core';
import {MatIconModule} from '@angular/material/icon';
import {domainInitial, getFaviconApiUrl, isInternalUrl, isNewTabUrl, isSearchUrl} from '../utils/url.utils';

@Component({
  selector: 'app-favicon-badge',
  imports: [MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (isIncognitoNtp()) {
      <span
        class="inline-flex items-center justify-center shrink-0 rounded-full bg-zinc-700 text-zinc-100"
        [style.width.px]="size()"
        [style.height.px]="size()"
      >
        <mat-icon [style.fontSize.px]="size() - 3" [style.width.px]="size() - 3" [style.height.px]="size() - 3">visibility_off</mat-icon>
      </span>
    } @else if (isNtp()) {
      <svg [attr.width]="size()" [attr.height]="size()" viewBox="0 0 24 24" class="shrink-0" aria-hidden="true">
        <circle cx="12" cy="12" r="10.5" fill="#fff" />
        <path d="M12 1.5A10.5 10.5 0 0 1 21.1 6.8H12a5.2 5.2 0 0 0-4.5 2.6L4.2 3.7A10.4 10.4 0 0 1 12 1.5Z" fill="#EA4335" />
        <path d="M4.2 3.7l3.3 5.7A5.2 5.2 0 0 0 12 17.2l-3.1 5.3A10.5 10.5 0 0 1 4.2 3.7Z" fill="#34A853" />
        <path d="M21.1 6.8A10.5 10.5 0 0 1 8.9 22.5l3.1-5.3a5.2 5.2 0 0 0 4.5-7.8l4.6-2.6Z" fill="#FBBC05" />
        <circle cx="12" cy="12" r="4.1" fill="#4285F4" />
      </svg>
    } @else if (isSearch()) {
      <span
        class="inline-flex items-center justify-center shrink-0 rounded-full bg-white shadow-xs border border-black/5"
        [style.width.px]="size()"
        [style.height.px]="size()"
      >
        <mat-icon class="text-[#1a73e8]" [style.fontSize.px]="size() - 3" [style.width.px]="size() - 3" [style.height.px]="size() - 3">search</mat-icon>
      </span>
    } @else if (internalIcon()) {
      <mat-icon
        class="shrink-0 text-[var(--chrome-text-muted)]"
        [style.fontSize.px]="size()"
        [style.width.px]="size()"
        [style.height.px]="size()"
      >{{ internalIcon() }}</mat-icon>
    } @else if (faviconSrc() && failedUrl() !== faviconSrc()) {
      <img
        [src]="faviconSrc()"
        [alt]="''"
        [width]="size()"
        [height]="size()"
        class="shrink-0 rounded-[3px] object-contain"
        referrerpolicy="no-referrer"
        (error)="markFailed()"
      />
    } @else {
      <span
        class="inline-flex items-center justify-center shrink-0 rounded-[4px] bg-[var(--chrome-accent-soft)] text-[var(--chrome-accent)] font-semibold"
        [style.width.px]="size()"
        [style.height.px]="size()"
        [style.fontSize.px]="Math.max(9, size() - 6)"
      >{{ initial() }}</span>
    }
  `,
})
export class FaviconBadge {
  readonly url = input.required<string>();
  readonly size = input(16);
  readonly incognito = input(false);
  protected readonly failedUrl = signal('');
  protected readonly Math = Math;

  readonly isNtp = computed(() => isNewTabUrl(this.url()) && !this.incognito());
  readonly isIncognitoNtp = computed(() => isNewTabUrl(this.url()) && this.incognito());
  readonly isSearch = computed(() => isSearchUrl(this.url()));

  readonly internalIcon = computed(() => {
    const u = this.url();
    if (!isInternalUrl(u)) return '';
    if (u === 'chrome://history') return 'history';
    if (u === 'chrome://bookmarks') return 'star';
    if (u === 'chrome://downloads') return 'download';
    if (u === 'chrome://settings' || u === 'chrome://about') return 'settings';
    return 'public';
  });

  readonly faviconSrc = computed(() => getFaviconApiUrl(this.url()));

  readonly initial = computed(() => domainInitial(this.url()));

  protected markFailed(): void {
    this.failedUrl.set(this.faviconSrc());
  }
}
