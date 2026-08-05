import { CommonModule } from "@angular/common";
import { ChangeDetectionStrategy, Component, input } from "@angular/core";
import { RouterModule } from "@angular/router";

import { JslibModule } from "@bitwarden/angular/jslib.module";
import { I18nService } from "@bitwarden/common/platform/abstractions/i18n.service";
import {
  BerryComponent,
  BottomNavigationButton,
  LinkModule,
  SvgModule,
} from "@bitwarden/components";

@Component({
  selector: "popup-tab-navigation",
  templateUrl: "popup-tab-navigation.component.html",
  imports: [CommonModule, LinkModule, RouterModule, JslibModule, SvgModule, BerryComponent],
  host: {
    class: "tw-size-full tw-flex tw-flex-col",
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PopupTabNavigationComponent {
  readonly navButtons = input<BottomNavigationButton[]>([]);

  constructor(private readonly i18nService: I18nService) {}

  buttonTitle(navButton: BottomNavigationButton) {
    const labelText = this.i18nService.t(navButton.label);
    return navButton.showBerry ? this.i18nService.t("labelWithNotification", labelText) : labelText;
  }
}
