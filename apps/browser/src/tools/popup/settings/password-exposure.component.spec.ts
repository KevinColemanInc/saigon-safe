import { ChangeDetectionStrategy, Component, input } from "@angular/core";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { provideRouter } from "@angular/router";
import { mock } from "jest-mock-extended";
import { BehaviorSubject } from "rxjs";

import { AuditService } from "@bitwarden/common/abstractions/audit.service";
import { Account, AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { AuthService } from "@bitwarden/common/auth/abstractions/auth.service";
import { AuthenticationStatus } from "@bitwarden/common/auth/enums/authentication-status";
import { CipherService } from "@bitwarden/common/vault/abstractions/cipher.service";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";

import { PopupHeaderComponent } from "../../../platform/popup/layout/popup-header.component";
import { PopupPageComponent } from "../../../platform/popup/layout/popup-page.component";

import { PasswordExposureComponent } from "./password-exposure.component";

@Component({
  selector: "popup-header",
  template: "",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
class HeaderStubComponent {
  readonly pageTitle = input("");
  readonly showBackButton = input(false);
}

@Component({
  selector: "popup-page",
  template: "<ng-content />",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
class PageStubComponent {}

describe("PasswordExposureComponent", () => {
  let fixture: ComponentFixture<PasswordExposureComponent>;
  let account: BehaviorSubject<Account | null>;
  let status: BehaviorSubject<AuthenticationStatus>;
  let snapshot: BehaviorSubject<CipherView[]>;
  const audit = mock<AuditService>();
  const cipherService = mock<CipherService>();

  function login(id: string): CipherView {
    const cipher = new CipherView();
    cipher.id = id;
    cipher.name = id;
    cipher.login.username = `${id}@example.test`;
    cipher.login.password = `${id}-secret-not-for-display`;
    return cipher;
  }

  beforeEach(async () => {
    jest.resetAllMocks();
    account = new BehaviorSubject<Account | null>({
      id: "user-one",
      email: "one@example.test",
    } as Account);
    status = new BehaviorSubject(AuthenticationStatus.Unlocked);
    snapshot = new BehaviorSubject([login("Clean"), login("Leaked"), login("Failed")]);
    cipherService.cipherViews$.mockReturnValue(snapshot);
    await TestBed.configureTestingModule({
      imports: [PasswordExposureComponent],
      providers: [
        provideRouter([]),
        { provide: AccountService, useValue: { activeAccount$: account } },
        { provide: AuthService, useValue: { authStatusFor$: () => status } },
        { provide: CipherService, useValue: cipherService },
        { provide: AuditService, useValue: audit },
      ],
    })
      .overrideComponent(PasswordExposureComponent, {
        remove: { imports: [PopupHeaderComponent, PopupPageComponent] },
        add: { imports: [HeaderStubComponent, PageStubComponent] },
      })
      .compileComponents();
    fixture = TestBed.createComponent(PasswordExposureComponent);
    fixture.detectChanges();
    audit.passwordLeakedStrict.mockImplementation(async (password) => {
      if (password.startsWith("Failed")) {
        throw new Error("offline");
      }
      return password.startsWith("Leaked") ? 100 : 0;
    });
  });

  it("waits for an explicit check and prioritizes exposed and failed logins without revealing passwords", async () => {
    expect(audit.passwordLeakedStrict).not.toHaveBeenCalled();
    await fixture.componentInstance.start();
    fixture.detectChanges();
    const page: HTMLElement = fixture.nativeElement;
    const rows = Array.from(page.querySelectorAll("li"));
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain("Leaked");
    expect(rows[0].textContent).toContain("Seen 100 times");
    expect(rows[1].textContent).toContain("exposure unknown");
    expect(page.textContent).not.toContain("secret-not-for-display");
    expect(rows[0].querySelector("a")?.getAttribute("href")).toBe("/view-cipher?cipherId=Leaked");
    fixture.componentInstance.filter.set("all");
    fixture.componentInstance.query.set("clean@");
    fixture.detectChanges();
    expect(page.querySelectorAll("li")).toHaveLength(1);
    expect(page.querySelector("li")?.textContent).toContain("No match in known leaks");
  });

  it.each(["lock", "switch", "vault change", "destroy"])("clears findings on %s", async (event) => {
    await fixture.componentInstance.start();
    expect(fixture.componentInstance.scan.exposed()).toBe(1);
    switch (event) {
      case "lock":
        status.next(AuthenticationStatus.Locked);
        break;
      case "switch":
        account.next({ id: "user-two", email: "two@example.test" } as Account);
        break;
      case "vault change":
        snapshot.next([login("Updated")]);
        break;
      case "destroy":
        fixture.destroy();
        break;
    }
    expect(fixture.componentInstance.scan.results()).toEqual([]);
    expect(fixture.componentInstance.scan.started()).toBe(false);
  });

  it("does not read passwords or send lookups while locked", async () => {
    status.next(AuthenticationStatus.Locked);
    cipherService.cipherViews$.mockClear();
    account.next({ id: "user-two" } as Account);
    await fixture.componentInstance.start();
    expect(cipherService.cipherViews$).not.toHaveBeenCalled();
    expect(audit.passwordLeakedStrict).not.toHaveBeenCalled();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain("Unlock your vault");
  });
});
