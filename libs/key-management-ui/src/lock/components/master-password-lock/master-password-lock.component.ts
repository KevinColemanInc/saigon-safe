import {
  AfterViewInit,
  Component,
  computed,
  ElementRef,
  inject,
  input,
  model,
  OnDestroy,
  OnInit,
  output,
  viewChild,
} from "@angular/core";
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from "@angular/forms";
import { firstValueFrom, Subject, takeUntil } from "rxjs";

import { JslibModule } from "@bitwarden/angular/jslib.module";
import { ClientType } from "@bitwarden/client-type";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { getUserId } from "@bitwarden/common/auth/services/account.service";
import { FeatureFlag } from "@bitwarden/common/enums/feature-flag.enum";
import { MasterPasswordUnlockService } from "@bitwarden/common/key-management/master-password/abstractions/master-password-unlock.service";
import { ConfigService } from "@bitwarden/common/platform/abstractions/config/config.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { PlatformUtilsService } from "@bitwarden/common/platform/abstractions/platform-utils.service";
import { UserKey } from "@bitwarden/common/types/key";
import {
  AsyncActionsModule,
  BitwardenIcon,
  ButtonModule,
  FormFieldModule,
  IconButtonModule,
  ToastService,
  TypographyModule,
} from "@bitwarden/components";
import { BiometricsStatus, KeyService } from "@bitwarden/key-management";
import { LogService } from "@bitwarden/logging";
import { CommandDefinition, MessageListener } from "@bitwarden/messaging";
import { UnlockService } from "@bitwarden/unlock";
import { UserId } from "@bitwarden/user-core";

import {
  UnlockOption,
  UnlockOptions,
  UnlockOptionValue,
} from "../../services/lock-component.service";
import { UnlockViaPrfComponent } from "../unlock-via-prf.component";

// FIXME(https://bitwarden.atlassian.net/browse/CL-764): Migrate to OnPush
// eslint-disable-next-line @angular-eslint/prefer-on-push-component-change-detection
@Component({
  selector: "bit-master-password-lock",
  templateUrl: "master-password-lock.component.html",
  imports: [
    JslibModule,
    ReactiveFormsModule,
    ButtonModule,
    FormFieldModule,
    AsyncActionsModule,
    IconButtonModule,
    UnlockViaPrfComponent,
    TypographyModule,
  ],
})
export class MasterPasswordLockComponent implements OnInit, OnDestroy, AfterViewInit {
  private readonly accountService = inject(AccountService);
  private readonly masterPasswordUnlockService = inject(MasterPasswordUnlockService);
  private readonly i18nService = inject(I18nService);
  private readonly toastService = inject(ToastService);
  private readonly logService = inject(LogService);
  private readonly platformUtilsService = inject(PlatformUtilsService);
  private readonly messageListener = inject(MessageListener);
  private readonly unlockService = inject(UnlockService);
  private readonly keyService = inject(KeyService);
  private readonly configService = inject(ConfigService);
  UnlockOption = UnlockOption;

  readonly activeUnlockOption = model.required<UnlockOptionValue>();

  readonly unlockOptions = input.required<UnlockOptions>();
  readonly biometricUnlockBtnText = input.required<string>();
  readonly biometricUnlockBtnIcon = input<BitwardenIcon | undefined>(undefined);
  readonly biometricUnavailabilityReason = input<string>("");
  readonly showPinSwap = computed(() => this.unlockOptions().pin.enabled ?? false);
  readonly biometricsAvailable = computed(() => this.unlockOptions().biometrics.enabled ?? false);
  readonly showBiometricsSwap = computed(() => {
    const status = this.unlockOptions().biometrics.biometricsStatus;
    return status != null && status !== BiometricsStatus.PlatformUnsupported;
  });

  successfulUnlock = output<{ userKey: UserKey; masterPassword: string }>();
  prfUnlockSuccess = output<UserKey>();
  logOut = output<void>();

  protected showPassword = false;
  private destroy$ = new Subject<void>();
  private readonly masterPasswordInput =
    viewChild.required<ElementRef<HTMLInputElement>>("masterPasswordInput");

  formGroup = new FormGroup({
    masterPassword: new FormControl("", {
      validators: [Validators.required],
      updateOn: "submit",
    }),
  });

  async ngOnInit(): Promise<void> {
    if (this.platformUtilsService.getClientType() === ClientType.Desktop) {
      this.messageListener
        .messages$(new CommandDefinition("windowHidden"))
        .pipe(takeUntil(this.destroy$))
        .subscribe(() => {
          this.showPassword = false;
        });
    }
  }

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
  }

  submit = async () => {
    this.formGroup.markAllAsTouched();
    const masterPassword = this.formGroup.controls.masterPassword.value;
    if (this.formGroup.invalid || !masterPassword) {
      this.toastService.showToast({
        variant: "error",
        title: this.i18nService.t("errorOccurred"),
        message: this.i18nService.t("masterPasswordRequired"),
      });
      return;
    }

    const activeUserId = await firstValueFrom(getUserId(this.accountService.activeAccount$));

    await this.unlockViaMasterPassword(masterPassword, activeUserId);
  };

  private async unlockViaMasterPassword(
    masterPassword: string,
    activeUserId: UserId,
  ): Promise<void> {
    if (await this.configService.getFeatureFlag(FeatureFlag.UnlockViaSDK)) {
      try {
        await this.unlockService.unlockWithMasterPassword(activeUserId, masterPassword);
        const userKey = await firstValueFrom(this.keyService.userKey$(activeUserId));
        if (!userKey) {
          this.logService.error(
            "[MasterPasswordLockComponent] Failed to retrieve user key after master password unlock",
          );
          throw Error("Failed to retrieve user key");
        }
        this.successfulUnlock.emit({ userKey: userKey, masterPassword });
      } catch (error) {
        this.logService.error(
          "[MasterPasswordLockComponent] Failed to unlock via master password",
          error,
        );
        this.toastService.showToast({
          variant: "error",
          title: this.i18nService.t("errorOccurred"),
          message: this.i18nService.t("invalidMasterPassword"),
        });
      }
    } else {
      try {
        const userKey = await this.masterPasswordUnlockService.unlockWithMasterPassword(
          masterPassword,
          activeUserId,
        );
        this.successfulUnlock.emit({ userKey, masterPassword });
      } catch (error) {
        this.logService.error(
          "[MasterPasswordLockComponent] Failed to unlock via master password",
          error,
        );
        this.toastService.showToast({
          variant: "error",
          title: this.i18nService.t("errorOccurred"),
          message: this.i18nService.t("invalidMasterPassword"),
        });
      }
    }
  }

  ngAfterViewInit(): void {
    if (!this.inBrowserActivityBar()) {
      return;
    }

    window.setTimeout(() => {
      this.focusMasterPasswordInput();
    }, 300);
  }

  onPrfUnlockSuccess(userKey: UserKey): void {
    this.prfUnlockSuccess.emit(userKey);
  }

  private inBrowserActivityBar(): boolean {
    if (typeof window === "undefined") {
      return false;
    }

    return (
      this.platformUtilsService.getClientType() === ClientType.Browser &&
      (window.location.href.includes("uilocation=sidebar") ||
        window.location.href.includes("uilocation=sidepanel"))
    );
  }

  private focusMasterPasswordInput(attempt = 1): void {
    const masterPasswordInput = this.masterPasswordInput().nativeElement;

    window.focus();
    masterPasswordInput.focus();
    masterPasswordInput.setSelectionRange(
      masterPasswordInput.value.length,
      masterPasswordInput.value.length,
    );

    const focused = document.activeElement === masterPasswordInput;
    const documentHasFocus = document.hasFocus();
    const readyForTyping = focused && documentHasFocus;

    this.logService.debug("[MasterPasswordLockComponent] Master password input focus attempted", {
      attempt,
      focused,
      documentHasFocus,
      readyForTyping,
    });

    if (!readyForTyping && attempt < 5) {
      window.setTimeout(() => this.focusMasterPasswordInput(attempt + 1), 100);
    }
  }
}
