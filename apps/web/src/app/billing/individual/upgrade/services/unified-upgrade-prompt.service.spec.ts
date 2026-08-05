import { TestBed } from "@angular/core/testing";

import { UnifiedUpgradeDialogComponent } from "../unified-upgrade-dialog/unified-upgrade-dialog.component";

import { UnifiedUpgradePromptService } from "./unified-upgrade-prompt.service";

describe("UnifiedUpgradePromptService", () => {
  let service: UnifiedUpgradePromptService;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [UnifiedUpgradePromptService] });
    service = TestBed.inject(UnifiedUpgradePromptService);
  });

  it("does not show the unified upgrade dialog", async () => {
    const openSpy = jest.spyOn(UnifiedUpgradeDialogComponent, "open");

    await expect(service.displayUpgradePromptConditionally()).resolves.toBeNull();

    expect(openSpy).not.toHaveBeenCalled();
  });
});
