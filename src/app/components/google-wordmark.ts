import {ChangeDetectionStrategy, Component, input} from '@angular/core';

@Component({
  selector: 'app-google-wordmark',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <span
      class="inline-flex items-baseline font-semibold tracking-[-0.04em] select-none leading-none"
      [style.fontSize.px]="fontSize()"
      [class.text-white]="monoWhite()"
      aria-label="Google"
    >
      @if (monoWhite()) {
        <span>Google</span>
      } @else {
        <span class="text-[#4285F4]">G</span>
        <span class="text-[#EA4335]">o</span>
        <span class="text-[#FBBC05]">o</span>
        <span class="text-[#4285F4]">g</span>
        <span class="text-[#34A853]">l</span>
        <span class="text-[#EA4335]">e</span>
      }
    </span>
  `,
})
export class GoogleWordmark {
  readonly fontSize = input(86);
  readonly monoWhite = input(false);
}
