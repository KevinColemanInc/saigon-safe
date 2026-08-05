import { Injectable } from "@angular/core";

import { UnifiedUpgradeDialogResult } from "../unified-upgrade-dialog/unified-upgrade-dialog.component";

@Injectable({
  providedIn: "root",
})
export class UnifiedUpgradePromptService {
  /** Premium upgrade prompts are intentionally disabled in the OSS fork. */
  async displayUpgradePromptConditionally(): Promise<UnifiedUpgradeDialogResult | null> {
    return null;
  }
}
