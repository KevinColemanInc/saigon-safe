import { TestBed } from "@angular/core/testing";

import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { ConfigService } from "@bitwarden/common/platform/abstractions/config/config.service";
import { ServerSettings } from "@bitwarden/common/platform/models/domain/server-settings";
import { UserId } from "@bitwarden/common/types/guid";
import { StateProvider } from "@bitwarden/state";

import { WebVaultExtensionPromptService } from "./web-vault-extension-prompt.service";

describe("WebVaultExtensionPromptService", () => {
  let service: WebVaultExtensionPromptService;

  const mockUserId = "user-123" as UserId;
  const getUser = jest.fn().mockReturnValue({ state$: { pipe: jest.fn() } });

  let serverSettings$: BehaviorSubject<ServerSettings | null>;

  beforeEach(() => {
    jest.clearAllMocks();
    extensionInstalled$.next(false);
    mockStateSubject.next(false);
    activeAccountSubject.next({ id: mockUserId, creationDate: mockAccountCreationDate });
    serverSettings$ = new BehaviorSubject<ServerSettings | null>(new ServerSettings());

    TestBed.configureTestingModule({
      providers: [
        WebVaultExtensionPromptService,
        {
          provide: StateProvider,
          useValue: {
            getUser,
          },
        },
        {
          provide: WebBrowserInteractionService,
          useValue: {
            extensionInstalled$: extensionInstalled$.asObservable(),
          },
        },
        {
          provide: AccountService,
          useValue: {
            activeAccount$: activeAccountSubject.asObservable(),
          },
        },
        {
          provide: ConfigService,
          useValue: {
            getFeatureFlag,
            serverSettings$: serverSettings$.asObservable(),
          },
        },
        {
          provide: DialogService,
          useValue: {
            open: jest.fn(),
          },
        },
      ],
    });

    service = TestBed.inject(WebVaultExtensionPromptService);
  });

  describe("conditionallyPromptUserForExtension", () => {
    it("returns false when dialog has been dismissed", async () => {
      mockStateSubject.next(true);
      extensionInstalled$.next(false);

      const result = await service.conditionallyPromptUserForExtension(mockUserId);

      expect(result).toBe(false);
    });

    it("returns false when profile is not within thresholds (too old)", async () => {
      getFeatureFlag.mockResolvedValueOnce(0); // Min age days
      mockStateSubject.next(false);
      extensionInstalled$.next(false);
      const oldAccountDate = new Date("2025-12-01"); // More than 30 days old
      activeAccountSubject.next({ id: mockUserId, creationDate: oldAccountDate });

      const result = await service.conditionallyPromptUserForExtension(mockUserId);

      expect(result).toBe(false);
    });

    it("returns false when profile is not within thresholds (too young)", async () => {
      getFeatureFlag.mockResolvedValueOnce(10); // Min age days = 10
      mockStateSubject.next(false);
      extensionInstalled$.next(false);
      const youngAccountDate = new Date(); // Today
      youngAccountDate.setDate(youngAccountDate.getDate() - 5); // 5 days old
      activeAccountSubject.next({ id: mockUserId, creationDate: youngAccountDate });

      const result = await service.conditionallyPromptUserForExtension(mockUserId);

      expect(result).toBe(false);
    });

    it("returns false when extension is installed", async () => {
      getFeatureFlag.mockResolvedValueOnce(0); // Min age days
      mockStateSubject.next(false);
      extensionInstalled$.next(true);

      const result = await service.conditionallyPromptUserForExtension(mockUserId);

      expect(result).toBe(false);
    });

    it("returns true and opens dialog when all conditions are met", async () => {
      getFeatureFlag.mockResolvedValueOnce(0); // Min age days
      mockStateSubject.next(false);
      extensionInstalled$.next(false);

      // Set account creation date to be within threshold (15 days old)
      const validCreationDate = new Date();
      validCreationDate.setDate(validCreationDate.getDate() - 15);
      activeAccountSubject.next({ id: mockUserId, creationDate: validCreationDate });

      const dialogClosedSubject = new BehaviorSubject<void>(undefined);
      const openSpy = jest
        .spyOn(WebVaultExtensionPromptDialogComponent, "open")
        .mockReturnValue({ closed: dialogClosedSubject.asObservable() } as any);

      const resultPromise = service.conditionallyPromptUserForExtension(mockUserId);

      // Close the dialog
      dialogClosedSubject.next(undefined);

      const result = await resultPromise;

      expect(openSpy).toHaveBeenCalledWith(expect.anything());
      expect(result).toBe(true);
    });
  });

  it("returns the SingleUserState for the dialog dismissed state", () => {
    service.getDialogDismissedState(mockUserId);

    expect(getUser).toHaveBeenCalledWith(mockUserId, expect.anything());
  });
});
