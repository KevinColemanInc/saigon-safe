import { mock } from "jest-mock-extended";
import { of } from "rxjs";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { AuthService } from "@bitwarden/common/auth/abstractions/auth.service";
import { TokenService } from "@bitwarden/common/auth/abstractions/token.service";
import { AuthenticationStatus } from "@bitwarden/common/auth/enums/authentication-status";
import {
  Environment,
  EnvironmentService,
} from "@bitwarden/common/platform/abstractions/environment.service";
import { FileUploadService } from "@bitwarden/common/platform/abstractions/file-upload/file-upload.service";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { UserId } from "@bitwarden/common/types/guid";
import { UserKey } from "@bitwarden/common/types/key";
import { CipherEncryptionService } from "@bitwarden/common/vault/abstractions/cipher-encryption.service";
import { CipherService } from "@bitwarden/common/vault/abstractions/cipher.service";
import { CipherData } from "@bitwarden/common/vault/models/data/cipher.data";
import { Cipher } from "@bitwarden/common/vault/models/domain/cipher";
import { AttachmentResponse } from "@bitwarden/common/vault/models/response/attachment.response";
import { CipherResponse } from "@bitwarden/common/vault/models/response/cipher.response";
import { AttachmentView } from "@bitwarden/common/vault/models/view/attachment.view";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";
import { KeyService } from "@bitwarden/key-management";
// Existing encryption compatibility retained during the upstream package extraction.
// eslint-disable-next-line no-restricted-imports
import {
  EncArrayBuffer,
  EncString,
  EncryptService,
  LegacyCompatKeyService,
} from "@bitwarden/legacy-crypto";

import { VaultBackupSettings, VaultBackupState } from "./vault-backup-settings";
import { VaultBackupService } from "./vault-backup.service";

describe("VaultBackupService", () => {
  const primary = "primary" as UserId;
  const secondary = "secondary" as UserId;
  const revision = "2026-10-18T00:00:00.000Z";
  const changed = "2026-10-18T01:00:00.000Z";
  let state: VaultBackupState;
  let source: CipherResponse[];
  let target: CipherResponse[];
  let loseResponse: boolean;
  const settings = mock<VaultBackupSettings>();
  const accounts = mock<AccountService>();
  const auth = mock<AuthService>();
  const environments = mock<EnvironmentService>();
  const api = mock<ApiService>();
  const ciphers = mock<CipherService>();
  const keys = mock<KeyService>();
  const legacyKeys = mock<LegacyCompatKeyService>();
  const encrypt = mock<EncryptService>();
  const uploads = mock<FileUploadService>();
  const log = mock<LogService>();
  const tokens = mock<TokenService>();
  const cipherEncryption = mock<CipherEncryptionService>();
  const service = () =>
    new VaultBackupService(
      settings,
      accounts,
      auth,
      environments,
      api,
      ciphers,
      keys,
      encrypt,
      uploads,
      log,
      tokens,
      cipherEncryption,
      legacyKeys,
    );
  const cipher = (id: string, name = "primary-ciphertext") =>
    new CipherResponse({ id, name, type: 1, revisionDate: revision, login: {}, collectionIds: [] });
  const writes = () => api.send.mock.calls.filter(([method]) => method !== "GET");

  beforeEach(() => {
    jest.resetAllMocks();
    state = {
      primary,
      secondary,
      primaryApi: "https://api.bitwarden.com",
      secondaryApi: "https://vaultwarden.example/api",
      enabled: true,
      folders: {},
      ciphers: {},
      failures: 0,
      nextAttempt: 0,
    };
    source = [cipher("source")];
    target = [];
    loseResponse = false;
    settings.read.mockImplementation(async () => JSON.parse(JSON.stringify(state)));
    settings.save.mockImplementation(async (value) => {
      state = JSON.parse(JSON.stringify(value));
    });
    settings.checkpoint.mockImplementation(async (value) => {
      if (!state.enabled) {
        throw new Error("Backup paused.");
      }
      state = JSON.parse(JSON.stringify(value));
    });
    accounts.accounts$ = of({
      [primary]: { email: "primary@example.com" },
      [secondary]: { email: "secondary@example.com" },
    } as never);
    auth.authStatuses$ = of({
      [primary]: AuthenticationStatus.Unlocked,
      [secondary]: AuthenticationStatus.Unlocked,
    });
    environments.getEnvironment$.mockImplementation((id) =>
      of({
        getApiUrl: () => (id === primary ? state.primaryApi : state.secondaryApi),
      } as Environment),
    );
    keys.userKey$.mockReturnValue(of({} as UserKey));
    ciphers.decrypt.mockImplementation(async () =>
      Object.assign(new CipherView(), { name: "plaintext-secret", id: "source" }),
    );
    ciphers.encrypt.mockImplementation(async () => ({
      cipher: new Cipher(new CipherData(cipher("", "secondary-ciphertext"))),
      encryptedFor: secondary,
    }));
    api.send.mockImplementation(async (method, path, body, userId) => {
      if (path === "/sync") {
        return {
          profile: { id: userId },
          folders: [],
          ciphers: userId === primary ? source : target,
        };
      }
      if (method === "GET") {
        return target.find((item) => path === `/ciphers/${item.id}`);
      }
      if (method === "POST" && path === "/ciphers") {
        const result = new CipherResponse({ ...body, id: "backup", revisionDate: revision });
        target.push(result);
        if (loseResponse) {
          loseResponse = false;
          throw new Error("Response lost after commit");
        }
        return result;
      }
      if (method === "PUT") {
        const result = new CipherResponse({
          ...target.find((item) => item.id === path.split("/")[2]),
          ...body,
          id: path.split("/")[2],
          revisionDate: changed,
        });
        target = target.map((item) => (item.id === result.id ? result : item));
        return result;
      }
      throw new Error("Unexpected API request");
    });
  });

  it("re-encrypts for the secondary, never writes to primary or persists plaintext", async () => {
    await service().run();
    expect(ciphers.encrypt).toHaveBeenCalledWith(
      expect.objectContaining({ key: undefined, attachments: [], collectionIds: [] }),
      secondary,
    );
    expect(writes()).toHaveLength(1);
    expect(writes()[0][3]).toBe(secondary);
    expect(state.lastSuccess).toBeDefined();
    expect(JSON.stringify(state)).not.toContain("plaintext-secret");
  });
  it("skips unchanged records", async () => {
    await service().run();
    api.send.mockClear();
    await service().run();
    expect(writes()).toHaveLength(0);
  });
  it("recovers a lost create response across restarts without duplicates", async () => {
    loseResponse = true;
    await service().run();
    expect(state.ciphers.source.pending).toBeDefined();
    expect(state.failures).toBe(1);
    await service().run(true);
    expect(target).toHaveLength(1);
    expect(api.send.mock.calls.filter(([method]) => method === "POST")).toHaveLength(1);
    expect(state.ciphers.source.id).toBe("backup");
  });
  it("does not call old pending ciphertext the latest primary revision", async () => {
    loseResponse = true;
    await service().run();
    source[0].revisionDate = changed;
    await service().run(true);
    expect(state.ciphers.source.sourceRevision).toBe(revision);
    await service().run(true);
    expect(state.ciphers.source.sourceRevision).toBe(changed);
  });
  it("repairs secondary edits using primary data", async () => {
    await service().run();
    target[0].revisionDate = changed;
    target[0].name = "edited";
    api.send.mockClear();
    await service().run();
    expect(writes()).toHaveLength(1);
    expect(target[0].name).toBe("secondary-ciphertext");
  });
  it("recreates missing backups and preserves unrelated items", async () => {
    await service().run();
    target = [cipher("unrelated")];
    await service().run();
    expect(target.map((item) => item.id)).toEqual(["unrelated", "backup"]);
  });
  it("retains deleted primary items and excludes organization data and trash", async () => {
    await service().run();
    source = [
      Object.assign(cipher("org"), { organizationId: "org" }),
      Object.assign(cipher("trash"), { deletedDate: changed }),
    ];
    api.send.mockClear();
    await service().run();
    expect(writes()).toHaveLength(0);
    expect(target).toHaveLength(1);
  });
  it("waits for both accounts to unlock", async () => {
    auth.authStatuses$ = of({
      [primary]: AuthenticationStatus.Unlocked,
      [secondary]: AuthenticationStatus.Locked,
    });
    await service().run();
    expect(api.send).not.toHaveBeenCalled();
    expect(state.message).toContain("unlock");
  });
  it("does not fall back to stale local data if primary fails", async () => {
    api.send.mockRejectedValue(new Error("offline"));
    await service().run();
    expect(writes()).toHaveLength(0);
    expect(state.lastSuccess).toBeUndefined();
    expect(state.nextAttempt).toBeGreaterThan(Date.now());
  });
  it("persists backoff across restarts and allows manual retry", async () => {
    state.nextAttempt = Date.now() + 100_000;
    await service().run();
    expect(api.send).not.toHaveBeenCalled();
    await service().run(true);
    expect(state.lastSuccess).toBeDefined();
  });
  it("stops when a host changes", async () => {
    environments.getEnvironment$.mockReturnValue(
      of({ getApiUrl: () => "https://different.example/api" } as Environment),
    );
    await service().run();
    expect(api.send).not.toHaveBeenCalled();
    expect(state.failures).toBe(1);
  });
  it("honors pause even on manual retry", async () => {
    state.enabled = false;
    await service().run(true);
    expect(api.send).not.toHaveBeenCalled();
  });
  it("does not write with stale encryption state after an account security change", async () => {
    tokens.getSecurityStamp.mockResolvedValue("local-stamp");
    await service().run();
    expect(writes()).toHaveLength(0);
    expect(state.lastSuccess).toBeUndefined();
  });
  it("isolates a corrupt item and still backs up healthy items", async () => {
    source.unshift(cipher("corrupt"));
    ciphers.decrypt.mockRejectedValueOnce(new Error("cannot decrypt"));
    await service().run();
    expect(target).toHaveLength(1);
    expect(state.ciphers.source.id).toBe("backup");
    expect(state.lastSuccess).toBeUndefined();
    expect(state.failures).toBe(1);
  });
  it("does not overlap concurrent backup runs", async () => {
    const instance = service();
    await Promise.all([instance.run(), instance.run(), instance.run(true)]);
    expect(api.send.mock.calls.filter(([method]) => method === "POST")).toHaveLength(1);
  });
  it("backs up attachments with secondary keys and scopes direct upload to the secondary", async () => {
    const originalRequest = globalThis.Request;
    globalThis.Request = jest
      .fn()
      .mockImplementation((url, options) => ({ url, ...options })) as unknown as typeof Request;
    const sourceAttachment = new AttachmentResponse({
      id: "attachment",
      fileName: "source-encrypted-name",
      size: "3",
    });
    source[0].attachments = [sourceAttachment];
    const view = Object.assign(new AttachmentView(), {
      id: "attachment",
      fileName: "plaintext-filename",
    });
    ciphers.decrypt.mockImplementation(async () =>
      Object.assign(new CipherView(), { name: "plaintext-secret", attachments: [view] }),
    );
    const bytes = new Uint8Array([1, 2, 3]);
    cipherEncryption.decryptAttachmentContent.mockResolvedValue(bytes);
    legacyKeys.makeDataEncKey.mockResolvedValue([{} as UserKey, new EncString("2.key|iv|mac")]);
    encrypt.encryptString.mockResolvedValue(new EncString("2.filename|iv|mac"));
    encrypt.encryptFileData.mockResolvedValue({
      buffer: new Uint8Array([4, 5, 6]),
    } as EncArrayBuffer);
    api.fetch.mockResolvedValue({
      ok: true,
      arrayBuffer: async () => new ArrayBuffer(3),
    } as Response);
    const originalSend = api.send.getMockImplementation()!;
    api.send.mockImplementation(async (...args) => {
      const [method, path, body, id] = args;
      if (path === "/ciphers/source/attachment/attachment") {
        expect(id).toBe(primary);
        return { url: "https://blob.example/signed" };
      }
      if (path === "/ciphers/backup/attachment/v2") {
        target[0].attachments = [new AttachmentResponse({ ...body, id: "copied-attachment" })];
        return { attachmentId: "copied-attachment", url: "/upload", fileUploadType: 0 };
      }
      if (method === "POST" && path === "/ciphers/backup/attachment/copied-attachment") {
        expect(id).toBe(secondary);
        return;
      }
      return originalSend(...args);
    });
    uploads.upload.mockImplementation(async (_upload, _fileName, _data, methods) => {
      expect(state.ciphers.source.attachments?.attachment.id).toBeUndefined();
      await methods.postDirect(new FormData());
    });
    try {
      await service().run();
      expect(uploads.upload).toHaveBeenCalledTimes(1);
      expect(state.ciphers.source.attachments?.attachment.id).toBe("copied-attachment");
      expect(state.lastSuccess).toBeDefined();
      expect(bytes).toEqual(new Uint8Array([0, 0, 0]));
      expect(JSON.stringify(state)).not.toContain("plaintext-filename");
      await service().run();
      expect(uploads.upload).toHaveBeenCalledTimes(1);
    } finally {
      globalThis.Request = originalRequest;
    }
  });
  it("rejects same account and same server configurations", async () => {
    await expect(service().configure(primary, primary, true)).rejects.toThrow(
      "different signed-in accounts",
    );
    environments.getEnvironment$.mockReturnValue(
      of({ getApiUrl: () => state.primaryApi } as Environment),
    );
    await expect(service().configure(primary, secondary, true)).rejects.toThrow(
      "different servers",
    );
  });
  it("maps primary folders to secondary IDs before encrypting items", async () => {
    source[0].folderId = "source-folder";
    encrypt.decryptString.mockResolvedValue("plaintext-folder");
    encrypt.encryptString.mockResolvedValue(new EncString("2.folder|iv|mac"));
    const originalSend = api.send.getMockImplementation()!;
    api.send.mockImplementation(async (...args) => {
      const [method, path, body, id] = args;
      if (path === "/sync") {
        return {
          profile: { id },
          ciphers: id === primary ? source : target,
          folders:
            id === primary
              ? [{ id: "source-folder", name: "2.source|iv|mac", revisionDate: revision }]
              : [],
        };
      }
      if (method === "POST" && path === "/folders") {
        expect(id).toBe(secondary);
        return { ...body, id: "backup-folder", revisionDate: revision };
      }
      return originalSend(...args);
    });
    await service().run();
    expect(state.folders["source-folder"].id).toBe("backup-folder");
    expect(ciphers.encrypt).toHaveBeenCalledWith(
      expect.objectContaining({ folderId: "backup-folder" }),
      secondary,
    );
  });
  it("keeps a pause made during a network request and sends no subsequent writes", async () => {
    const originalSend = api.send.getMockImplementation()!;
    api.send.mockImplementation(async (...args) => {
      state.enabled = false;
      return originalSend(...args);
    });
    await service().run();
    expect(state.enabled).toBe(false);
    expect(writes()).toHaveLength(0);
  });
});
