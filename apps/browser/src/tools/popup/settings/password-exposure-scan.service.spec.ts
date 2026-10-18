import { TestBed } from "@angular/core/testing";
import { mock } from "jest-mock-extended";

import { AuditService } from "@bitwarden/common/abstractions/audit.service";
import { CipherRepromptType, CipherType } from "@bitwarden/common/vault/enums";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";

import { PasswordExposureScanService } from "./password-exposure-scan.service";

function login(id: string, password = "test-password"): CipherView {
  const cipher = new CipherView();
  cipher.id = id;
  cipher.name = id;
  cipher.login.password = password;
  return cipher;
}

describe("PasswordExposureScanService", () => {
  const audit = mock<AuditService>();
  let service: PasswordExposureScanService;

  beforeEach(() => {
    jest.resetAllMocks();
    TestBed.configureTestingModule({
      providers: [PasswordExposureScanService, { provide: AuditService, useValue: audit }],
    });
    service = TestBed.inject(PasswordExposureScanService);
  });

  it("checks a reused password once with padding and flags every affected login", async () => {
    audit.passwordLeakedStrict.mockResolvedValue(123);
    await service.scan([login("one"), login("two")]);
    expect(audit.passwordLeakedStrict).toHaveBeenCalledTimes(1);
    expect(audit.passwordLeakedStrict).toHaveBeenCalledWith("test-password", true);
    expect(service.exposed()).toBe(2);
    expect(service.checked()).toBe(2);
    expect(service.results()[0]).not.toHaveProperty("password");
    expect(service.completedAt()).toBeInstanceOf(Date);
  });

  it("keeps failed lookups unknown and retries only failed logins", async () => {
    audit.passwordLeakedStrict.mockImplementation(async (password) => {
      if (password === "offline") {
        throw new Error("offline");
      }
      return 0;
    });
    const ciphers = [login("one", "offline"), login("two", "not-in-dataset")];
    await service.scan(ciphers);
    expect(service.results().map((r) => r.status)).toEqual(["error", "not-found"]);
    expect(service.checked()).toBe(1);
    audit.passwordLeakedStrict.mockClear().mockResolvedValue(9);
    await service.scan(ciphers, true);
    expect(audit.passwordLeakedStrict).toHaveBeenCalledTimes(1);
    expect(audit.passwordLeakedStrict).toHaveBeenCalledWith("offline", true);
    expect(service.errors()).toBe(0);
    expect(service.exposed()).toBe(1);
  });

  it.each([NaN, -1, Infinity, 1.5])("treats invalid count %s as unknown", async (count) => {
    audit.passwordLeakedStrict.mockResolvedValue(count);
    await service.scan([login("one")]);
    expect(service.results()[0].status).toBe("error");
    expect(service.checked()).toBe(0);
  });

  it("skips trash, archive, restricted, protected, empty and undecryptable items", () => {
    const ciphers = Array.from({ length: 9 }, (_, i) => login(String(i)));
    ciphers[0].deletedDate = new Date();
    ciphers[1].archivedDate = new Date();
    ciphers[2].partial = true;
    ciphers[3].viewPassword = false;
    ciphers[4].reprompt = CipherRepromptType.Password;
    ciphers[5].decryptionFailure = true;
    ciphers[6].login.password = "";
    ciphers[7].type = CipherType.Card;
    expect(service.eligible(ciphers)).toEqual([ciphers[8]]);
  });

  it("bounds concurrency and ignores late results after a lock/account change", async () => {
    const resolve: ((count: number) => void)[] = [];
    audit.passwordLeakedStrict.mockImplementation(
      () => new Promise<number>((done) => resolve.push(done)),
    );
    const scan = service.scan(Array.from({ length: 20 }, (_, i) => login(String(i), String(i))));
    expect(audit.passwordLeakedStrict).toHaveBeenCalledTimes(4);
    service.reset();
    resolve.forEach((done) => done(99));
    await scan;
    expect(audit.passwordLeakedStrict).toHaveBeenCalledTimes(4);
    expect(service.results()).toEqual([]);
    expect(service.completedAt()).toBeNull();
    expect(service.started()).toBe(false);
  });

  it("retains completed results when stopped and leaves unfinished items unchecked", async () => {
    const resolve: ((count: number) => void)[] = [];
    audit.passwordLeakedStrict.mockImplementation(
      () => new Promise<number>((done) => resolve.push(done)),
    );
    const ciphers = Array.from({ length: 6 }, (_, i) => login(String(i), String(i)));
    const scan = service.scan(ciphers);
    resolve[0](8);
    await Promise.resolve();
    service.stop();
    resolve.slice(1).forEach((done) => done(0));
    await scan;
    expect(service.exposed()).toBe(1);
    expect(service.remaining()).toBe(5);
    expect(service.interrupted()).toBe(true);
    audit.passwordLeakedStrict.mockClear().mockResolvedValue(0);
    await service.scan(ciphers, true);
    expect(audit.passwordLeakedStrict).toHaveBeenCalledTimes(5);
    expect(service.exposed()).toBe(1);
    expect(service.remaining()).toBe(0);
  });
});
