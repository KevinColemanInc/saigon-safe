import { CommonModule } from "@angular/common";
import { ChangeDetectionStrategy, Component, computed, signal } from "@angular/core";
import { FormsModule } from "@angular/forms";

import { Utils } from "@bitwarden/common/platform/misc/utils";
import { CipherViewLikeUtils } from "@bitwarden/common/vault/utils/cipher-view-like-utils";
import { CalloutModule, FormFieldModule, TypographyModule } from "@bitwarden/components";

import { BrowserApi } from "../../../platform/browser/browser-api";
import { VaultListItemsContainerComponent } from "../../../vault/popup/components/vault/vault-list-items-container/vault-list-items-container.component";
import { buildDemoPopupCiphers } from "../../../vault/popup/services/demo-popup-ciphers";

@Component({
  selector: "app-demo-vault",
  imports: [
    CommonModule,
    FormsModule,
    CalloutModule,
    FormFieldModule,
    TypographyModule,
    VaultListItemsContainerComponent,
  ],
  templateUrl: "demo-vault.component.html",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DemoVaultComponent {
  protected readonly searchText = signal("");
  protected readonly currentHostname = signal<string | null>(null);
  private readonly allDemoCiphers = buildDemoPopupCiphers();

  protected readonly filteredCiphers = computed(() => {
    const normalizedSearch = this.searchText().trim().toLocaleLowerCase();

    if (!normalizedSearch) {
      return this.allDemoCiphers;
    }

    return this.allDemoCiphers.filter((cipher) =>
      [cipher.name, CipherViewLikeUtils.subtitle(cipher), CipherViewLikeUtils.uri(cipher)]
        .filter((value): value is string => !!value)
        .some((value) => value.toLocaleLowerCase().includes(normalizedSearch)),
    );
  });

  protected readonly suggestedCiphers = computed(() => {
    const filtered = this.filteredCiphers();
    const hostname = this.currentHostname();

    if (!hostname) {
      return filtered.slice(0, 4);
    }

    const matching = filtered.filter((cipher) => {
      const uri = CipherViewLikeUtils.uri(cipher);
      return uri != null && Utils.getHostname(uri) === hostname;
    });

    return matching.length > 0 ? matching : filtered.slice(0, 4);
  });

  protected readonly favoriteCiphers = computed(() =>
    this.filteredCiphers().filter(
      (cipher) => cipher.favorite && !this.suggestedCiphers().includes(cipher),
    ),
  );

  protected readonly remainingCiphers = computed(() =>
    this.filteredCiphers().filter(
      (cipher) =>
        !this.suggestedCiphers().includes(cipher) && !this.favoriteCiphers().includes(cipher),
    ),
  );

  constructor() {
    void this.loadCurrentHostname();
  }

  private async loadCurrentHostname() {
    try {
      const tab = await BrowserApi.getTabFromCurrentWindow();
      const hostname = tab?.url ? Utils.getHostname(tab.url) : null;
      this.currentHostname.set(hostname);
    } catch {
      this.currentHostname.set(null);
    }
  }
}
