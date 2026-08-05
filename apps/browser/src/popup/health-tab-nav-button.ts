import { Observable } from "rxjs";

import { BottomNavigationButton } from "@bitwarden/components";
import { SafeInjectionToken } from "@bitwarden/ui-common";

/**
 * The Health tab's entry in the popup's bottom navigation, rendered between Send and Settings.
 *
 * Optional builds can provide this token to add a Health report destination. It emits `undefined`
 * when the active user does not have access to the feature. The open source extension does not
 * register a provider, so the Health tab remains hidden.
 */
export const HEALTH_TAB_NAV_BUTTON = new SafeInjectionToken<
  Observable<BottomNavigationButton | undefined>
>("HEALTH_TAB_NAV_BUTTON");
