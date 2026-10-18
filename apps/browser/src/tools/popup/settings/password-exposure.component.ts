import { DatePipe, DecimalPipe } from "@angular/common";
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  signal,
} from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { RouterLink } from "@angular/router";
import { of, switchMap, tap } from "rxjs";

import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { AuthService } from "@bitwarden/common/auth/abstractions/auth.service";
import { AuthenticationStatus } from "@bitwarden/common/auth/enums/authentication-status";
import { CipherService } from "@bitwarden/common/vault/abstractions/cipher.service";
import { CipherType } from "@bitwarden/common/vault/enums";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";
import { ButtonModule } from "@bitwarden/components";

import { PopupHeaderComponent } from "../../../platform/popup/layout/popup-header.component";
import { PopupPageComponent } from "../../../platform/popup/layout/popup-page.component";

import { PasswordExposureScanService } from "./password-exposure-scan.service";

@Component({
  templateUrl: "password-exposure.component.html",
  imports: [
    DatePipe,
    DecimalPipe,
    RouterLink,
    ButtonModule,
    PopupHeaderComponent,
    PopupPageComponent,
  ],
  providers: [PasswordExposureScanService],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PasswordExposureComponent {
  readonly scan = inject(PasswordExposureScanService);
  private readonly ciphers = signal<CipherView[]>([]);
  readonly accountEmail = signal("");
  readonly ready = signal(false);
  readonly loadError = signal(false);
  readonly eligibleCount = signal(0);
  readonly skippedCount = signal(0);
  readonly filter = signal("attention");
  readonly query = signal("");
  readonly visibleResults = computed(() => {
    const order = { exposed: 0, error: 1, unchecked: 2, checking: 3, "not-found": 4 };
    const query = this.query().toLocaleLowerCase().trim();
    return this.scan
      .results()
      .filter((r) => this.filter() === "all" || ["exposed", "error"].includes(r.status))
      .filter((r) => `${r.name} ${r.username}`.toLocaleLowerCase().includes(query))
      .sort((a, b) => order[a.status] - order[b.status] || a.name.localeCompare(b.name));
  });

  constructor() {
    const accounts = inject(AccountService);
    const auth = inject(AuthService);
    const ciphers = inject(CipherService);
    const destroy = inject(DestroyRef);
    accounts.activeAccount$
      .pipe(
        tap((account) => {
          this.clear();
          this.accountEmail.set(account?.email ?? "");
        }),
        switchMap((account) =>
          account
            ? auth.authStatusFor$(account.id).pipe(
                tap(() => this.clear()),
                switchMap((status) =>
                  status === AuthenticationStatus.Unlocked
                    ? ciphers.cipherViews$(account.id)
                    : of(null),
                ),
              )
            : of(null),
        ),
        takeUntilDestroyed(destroy),
      )
      .subscribe({
        next: (snapshot) => {
          this.clear();
          if (snapshot) {
            this.ciphers.set(snapshot);
            this.eligibleCount.set(this.scan.eligible(snapshot).length);
            this.skippedCount.set(
              snapshot.filter(
                (c) => c.type === CipherType.Login && !c.deletedDate && !c.archivedDate,
              ).length - this.eligibleCount(),
            );
            this.ready.set(true);
          }
        },
        error: () => {
          this.clear();
          this.loadError.set(true);
        },
      });
    destroy.onDestroy(() => this.clear());
  }

  async start(retryOnly = false) {
    if (this.ready()) {
      await this.scan.scan(this.ciphers(), retryOnly);
    }
  }

  private clear() {
    this.scan.reset();
    this.ciphers.set([]);
    this.ready.set(false);
    this.loadError.set(false);
    this.eligibleCount.set(0);
    this.skippedCount.set(0);
    this.query.set("");
    this.filter.set("attention");
  }
}
