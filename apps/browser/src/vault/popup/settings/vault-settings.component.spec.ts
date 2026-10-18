import { ChangeDetectionStrategy, Component, input } from "@angular/core";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { provideRouter } from "@angular/router";
import { mock } from "jest-mock-extended";
import { BehaviorSubject, of } from "rxjs";

import { NudgesService } from "@bitwarden/angular/vault";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { ConfigService } from "@bitwarden/common/platform/abstractions/config/config.service";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import { MessagingService } from "@bitwarden/common/platform/abstractions/messaging.service";
import { SyncService } from "@bitwarden/common/vault/abstractions/sync/sync.service.abstraction";
import { ToastService } from "@bitwarden/components";

import { PopOutComponent } from "../../../platform/popup/components/pop-out.component";
import { PopupHeaderComponent } from "../../../platform/popup/layout/popup-header.component";
import { PopupPageComponent } from "../../../platform/popup/layout/popup-page.component";
import { ImportUpgradeNavigationService } from "../../../tools/popup/settings/import/import-upgrade-navigation.service";

import { VaultSettingsComponent } from "./vault-settings.component";

@Component({
  selector: "popup-header",
  template: `<ng-content></ng-content>`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
class MockPopupHeaderComponent {
  readonly pageTitle = input<string>();
  readonly showBackButton = input<boolean>();
}

@Component({
  selector: "popup-page",
  template: `<ng-content></ng-content>`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
class MockPopupPageComponent {}

@Component({
  selector: "app-pop-out",
  template: ``,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
class MockPopOutComponent {
  readonly show = input(true);
}

describe("VaultSettingsComponent", () => {
  let fixture: ComponentFixture<VaultSettingsComponent>;
  let router: Router;
  let mockImportUpgradeNavigationService: jest.Mocked<ImportUpgradeNavigationService>;

  const mockActiveAccount$ = new BehaviorSubject<{ id: string }>({
    id: "user-id",
  });
  const mockShowNudgeBadge$ = new BehaviorSubject<boolean>(false);

  beforeEach(async () => {
    mockShowNudgeBadge$.next(false);

    mockImportUpgradeNavigationService = mock<ImportUpgradeNavigationService>();

    await TestBed.configureTestingModule({
      imports: [VaultSettingsComponent],
      providers: [
        provideRouter([]),
        { provide: SyncService, useValue: mock<SyncService>() },
        { provide: MessagingService, useValue: mock<MessagingService>() },
        { provide: ToastService, useValue: mock<ToastService>() },
        {
          provide: ConfigService,
          useValue: {
            getFeatureFlag$: () => of(false),
            getFeatureFlag: () => Promise.resolve(false),
          },
        },
        { provide: ImportUpgradeNavigationService, useValue: mockImportUpgradeNavigationService },
        { provide: I18nService, useValue: { t: (key: string) => key } },
        {
          provide: NudgesService,
          useValue: { showNudgeBadge$: jest.fn().mockReturnValue(mockShowNudgeBadge$) },
        },
        {
          provide: AccountService,
          useValue: { activeAccount$: mockActiveAccount$ },
        },
      ],
    })
      .overrideComponent(VaultSettingsComponent, {
        remove: {
          imports: [PopupHeaderComponent, PopupPageComponent, PopOutComponent],
        },
        add: {
          imports: [MockPopupHeaderComponent, MockPopupPageComponent, MockPopOutComponent],
        },
      })
      .compileComponents();

    fixture = TestBed.createComponent(VaultSettingsComponent);
  });

  it("creates", () => {
    expect(fixture.componentInstance).toBeTruthy();
  });

  describe("import", () => {
    it("navigates to the internal import route when the import upgrade flag is off", async () => {
      const configService = TestBed.inject(ConfigService);
      jest.spyOn(configService, "getFeatureFlag").mockResolvedValue(false);
      (router.navigate as jest.Mock).mockResolvedValue(true);

      await component["import"]();

      expect(router.navigate).toHaveBeenCalledWith(["/import"]);
    });

    it("opens the import picker's own extension tab immediately, with no confirmation, when the import upgrade flag is on", async () => {
      const configService = TestBed.inject(ConfigService);
      jest.spyOn(configService, "getFeatureFlag").mockResolvedValue(true);

      await component["import"]();

      expect(mockImportUpgradeNavigationService.openImportSourceSelectTab).toHaveBeenCalled();
      expect(router.navigate).not.toHaveBeenCalledWith(["/import"]);
    });
  });
});
