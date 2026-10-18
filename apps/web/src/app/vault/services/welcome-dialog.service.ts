import { Injectable } from "@angular/core";

@Injectable({ providedIn: "root" })
export class WelcomeDialogService {
  /** The upstream onboarding dialog is intentionally disabled in the OSS fork. */
  async conditionallyShowWelcomeDialog(): Promise<boolean> {
    return false;
  }
}
