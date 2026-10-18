import { AsyncPipe, DatePipe } from "@angular/common";
import { ChangeDetectionStrategy, Component, OnInit, signal } from "@angular/core";
import { FormControl, FormGroup, ReactiveFormsModule } from "@angular/forms";
import { firstValueFrom } from "rxjs";

import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { EnvironmentService } from "@bitwarden/common/platform/abstractions/environment.service";
import { StateProvider } from "@bitwarden/common/platform/state";
import { UserId } from "@bitwarden/common/types/guid";
import { ButtonModule } from "@bitwarden/components";

import { BrowserApi } from "../../../platform/browser/browser-api";
import { PopupHeaderComponent } from "../../../platform/popup/layout/popup-header.component";
import { PopupPageComponent } from "../../../platform/popup/layout/popup-page.component";
import { VaultBackupSettings } from "../../../platform/sync/vault-backup-settings";

@Component({
  templateUrl: "vault-backup.component.html",
  imports: [
    AsyncPipe,
    DatePipe,
    ReactiveFormsModule,
    ButtonModule,
    PopupHeaderComponent,
    PopupPageComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VaultBackupComponent implements OnInit {
  readonly options = signal<{ id: string; label: string }[]>([]);
  readonly busy = signal(false);
  readonly error = signal("");
  readonly form = new FormGroup({
    primary: new FormControl("", { nonNullable: true }),
    secondary: new FormControl("", { nonNullable: true }),
  });
  readonly settings: VaultBackupSettings;
  readonly state$;

  constructor(
    private readonly accounts: AccountService,
    private readonly environments: EnvironmentService,
    stateProvider: StateProvider,
  ) {
    this.settings = new VaultBackupSettings(stateProvider);
    this.state$ = this.settings.readonlyState();
  }

  async ngOnInit() {
    const accounts = await firstValueFrom(this.accounts.accounts$);
    this.options.set(
      await Promise.all(
        Object.entries(accounts).map(async ([id, account]) => {
          const env = await firstValueFrom(this.environments.getEnvironment$(id as UserId));
          return { id, label: `${account.email} (${env?.getWebVaultUrl()})` };
        }),
      ),
    );
    const state = await this.settings.read();
    const active = await firstValueFrom(this.accounts.activeAccount$);
    this.form.patchValue({
      primary: state?.primary ?? active?.id ?? "",
      secondary: state?.secondary ?? "",
    });
  }

  async configure(enabled: boolean) {
    await this.command("configureVaultBackup", { ...this.form.getRawValue(), enabled });
  }

  async retry() {
    await this.command("runVaultBackup");
  }

  private async command(command: string, data = {}) {
    this.busy.set(true);
    this.error.set("");
    try {
      const response = await BrowserApi.sendMessageWithResponse<{ error?: { message: string } }>(
        command,
        data,
      );
      if (response.error) {
        throw new Error(response.error.message);
      }
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : "Backup request failed.");
    } finally {
      this.busy.set(false);
    }
  }
}
