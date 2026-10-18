import { firstValueFrom } from "rxjs";

import { ApiService } from "@bitwarden/common/abstractions/api.service";
import { AccountService } from "@bitwarden/common/auth/abstractions/account.service";
import { AuthService } from "@bitwarden/common/auth/abstractions/auth.service";
import { TokenService } from "@bitwarden/common/auth/abstractions/token.service";
import { AuthenticationStatus } from "@bitwarden/common/auth/enums/authentication-status";
import { EnvironmentService } from "@bitwarden/common/platform/abstractions/environment.service";
import { FileUploadService } from "@bitwarden/common/platform/abstractions/file-upload/file-upload.service";
import { LogService } from "@bitwarden/common/platform/abstractions/log.service";
import { SyncResponse } from "@bitwarden/common/platform/sync/sync.response";
import { UserId } from "@bitwarden/common/types/guid";
import { UserKey } from "@bitwarden/common/types/key";
import { CipherEncryptionService } from "@bitwarden/common/vault/abstractions/cipher-encryption.service";
import { CipherService } from "@bitwarden/common/vault/abstractions/cipher.service";
import { CipherData } from "@bitwarden/common/vault/models/data/cipher.data";
import { Cipher } from "@bitwarden/common/vault/models/domain/cipher";
import { CipherRequest } from "@bitwarden/common/vault/models/request/cipher.request";
import { AttachmentUploadDataResponse } from "@bitwarden/common/vault/models/response/attachment-upload-data.response";
import { CipherResponse } from "@bitwarden/common/vault/models/response/cipher.response";
import { FolderResponse } from "@bitwarden/common/vault/models/response/folder.response";
import { KeyService } from "@bitwarden/key-management";
// Existing encryption compatibility retained during the upstream package extraction.
// eslint-disable-next-line no-restricted-imports
import { EncString, EncryptService, LegacyCompatKeyService } from "@bitwarden/legacy-crypto";

import { BackupEntry, VaultBackupSettings, VaultBackupState } from "./vault-backup-settings";

/** One-way, non-destructive replication. Only fresh primary snapshots may drive writes. */
export class VaultBackupService {
  private running = false;

  constructor(
    private readonly settings: VaultBackupSettings,
    private readonly accounts: AccountService,
    private readonly auth: AuthService,
    private readonly environments: EnvironmentService,
    private readonly api: ApiService,
    private readonly ciphers: CipherService,
    private readonly keys: KeyService,
    private readonly encrypt: EncryptService,
    private readonly uploads: FileUploadService,
    private readonly log: LogService,
    private readonly tokens: TokenService,
    private readonly cipherEncryption: CipherEncryptionService,
    private readonly legacyKeys: LegacyCompatKeyService,
  ) {}

  async configure(primary: UserId, secondary: UserId, enabled: boolean) {
    const previous = await this.settings.read();
    if (!enabled && previous) {
      await this.settings.save({ ...previous, enabled: false, message: "Backup paused." });
      return;
    }
    if (this.running) {
      throw new Error("A backup is running. Try again after it finishes.");
    }
    const accounts = await firstValueFrom(this.accounts.accounts$);
    if (!accounts[primary] || !accounts[secondary] || primary === secondary) {
      throw new Error("Choose two different signed-in accounts.");
    }
    const primaryApi = (
      await firstValueFrom(this.environments.getEnvironment$(primary))
    ).getApiUrl();
    const secondaryApi = (
      await firstValueFrom(this.environments.getEnvironment$(secondary))
    ).getApiUrl();
    if (new URL(primaryApi).origin === new URL(secondaryApi).origin) {
      throw new Error("Choose accounts on two different servers.");
    }
    if (![primaryApi, secondaryApi].every((url) => new URL(url).protocol === "https:")) {
      throw new Error("Both backup servers must use HTTPS.");
    }
    const samePair =
      previous?.primary === primary &&
      previous?.secondary === secondary &&
      previous.primaryApi === primaryApi &&
      previous.secondaryApi === secondaryApi;
    const history = previous?.history ?? {};
    const pairKey = JSON.stringify([primary, secondary, primaryApi, secondaryApi]);
    if (previous && !samePair) {
      history[
        JSON.stringify([
          previous.primary,
          previous.secondary,
          previous.primaryApi,
          previous.secondaryApi,
        ])
      ] = {
        folders: previous.folders,
        ciphers: previous.ciphers,
        lastSuccess: previous.lastSuccess,
      };
    }
    const recovered = samePair ? previous : history[pairKey];
    await this.settings.save({
      primary,
      secondary,
      primaryApi,
      secondaryApi,
      enabled,
      folders: recovered?.folders ?? {},
      ciphers: recovered?.ciphers ?? {},
      history,
      failures: 0,
      nextAttempt: 0,
      lastSuccess: recovered?.lastSuccess,
      message: "Waiting for both accounts to be unlocked.",
    });
  }

  async run(force = false): Promise<void> {
    if (this.running) {
      return;
    }
    this.running = true;
    let state: VaultBackupState | null = null;
    try {
      state = JSON.parse(JSON.stringify(await this.settings.read()));
      if (!state?.enabled || (!force && state.nextAttempt > Date.now())) {
        return;
      }
      const statuses = await firstValueFrom(this.auth.authStatuses$);
      if (
        [state.primary, state.secondary].some(
          (id) => statuses[id] !== AuthenticationStatus.Unlocked,
        )
      ) {
        state.message = "Waiting: sign in and unlock both accounts to resume backup.";
        await this.checkpoint(state);
        return;
      }
      // Never infer deletions or changes from a local/offline cache.
      const source = new SyncResponse(await this.request(state, state.primary, "GET", "/sync"));
      const target = new SyncResponse(await this.request(state, state.secondary, "GET", "/sync"));
      if (source.profile?.id !== state.primary || target.profile?.id !== state.secondary) {
        throw new Error("Backup account identity changed.");
      }
      for (const [id, profile] of [
        [state.primary, source.profile],
        [state.secondary, target.profile],
      ] as const) {
        const stamp = await this.tokens.getSecurityStamp(id);
        if (stamp && stamp !== profile.securityStamp) {
          throw new Error("Account encryption state changed. Sync and unlock the account again.");
        }
      }
      const sourceKey = await firstValueFrom(this.keys.userKey$(state.primary));
      const targetKey = await firstValueFrom(this.keys.userKey$(state.secondary));
      if (!sourceKey || !targetKey) {
        throw new Error("Unlock both accounts to resume backup.");
      }

      let failed = 0;
      for (const folder of source.folders) {
        try {
          const entry = (state.folders[folder.id] ??= {});
          let remote = target.folders.find((f) => f.id === entry.id);
          if (!remote && entry.pending) {
            remote = target.folders.find((f) => f.name === entry.pending?.name);
          }
          if (remote) {
            entry.id = remote.id;
          }
          this.checkPendingEncryption(entry, target.profile.securityStamp, !!remote);
          if (
            entry.sourceRevision === folder.revisionDate &&
            remote &&
            entry.targetRevision === remote.revisionDate &&
            !entry.pending
          ) {
            continue;
          }
          if (!entry.pending) {
            const name = await this.encrypt.decryptString(new EncString(folder.name), sourceKey);
            entry.pending = {
              name: (await this.encrypt.encryptString(name, targetKey)).encryptedString,
            };
            entry.pendingRevision = folder.revisionDate;
            entry.pendingSecurityStamp = target.profile.securityStamp;
            await this.checkpoint(state);
          }
          const result = new FolderResponse(
            await this.request(
              state,
              state.secondary,
              remote ? "PUT" : "POST",
              remote ? `/folders/${remote.id}` : "/folders",
              entry.pending,
            ),
          );
          if (!result.id || !result.revisionDate) {
            throw new Error("Invalid folder backup response.");
          }
          entry.id = result.id;
          entry.sourceRevision = entry.pendingRevision;
          if (entry.sourceRevision !== folder.revisionDate) {
            failed++;
          }
          entry.targetRevision = result.revisionDate;
          delete entry.pending;
          delete entry.pendingRevision;
          delete entry.pendingSecurityStamp;
          await this.checkpoint(state);
        } catch {
          failed++;
        }
      }

      for (const sourceCipher of source.ciphers) {
        // Organization data has separate ownership/export policies. Do not turn
        // organization access into personal copies, nor propagate trash purges.
        if (sourceCipher.organizationId || sourceCipher.deletedDate) {
          continue;
        }
        try {
          const entry = (state.ciphers[sourceCipher.id] ??= {});
          let remote = target.ciphers.find((c) => c.id === entry.id && !c.organizationId);
          if (!remote && entry.pending) {
            remote = target.ciphers.find(
              (c) => c.name === entry.pending?.name && !c.organizationId,
            );
          }
          if (remote) {
            entry.id = remote.id;
          }
          this.checkPendingEncryption(entry, target.profile.securityStamp, !!remote);
          const folderId = sourceCipher.folderId
            ? state.folders[sourceCipher.folderId]?.id
            : undefined;
          if (sourceCipher.folderId && !folderId) {
            throw new Error("Folder backup is pending.");
          }
          const attachmentsComplete = (sourceCipher.attachments ?? []).every(
            (a) =>
              entry.attachments?.[a.id]?.id &&
              remote?.attachments?.some(
                (r) =>
                  r.id === entry.attachments?.[a.id]?.id &&
                  r.fileName === entry.attachments?.[a.id]?.fileName &&
                  r.key === entry.attachments?.[a.id]?.key,
              ),
          );
          if (
            remote &&
            !remote.deletedDate &&
            !entry.pending &&
            attachmentsComplete &&
            entry.sourceRevision === sourceCipher.revisionDate &&
            entry.targetRevision === remote.revisionDate &&
            (remote.folderId ?? undefined) === folderId
          ) {
            continue;
          }
          if (remote?.deletedDate) {
            await this.request(
              state,
              state.secondary,
              "PUT",
              `/ciphers/${remote.id}/restore`,
              null,
              false,
            );
            remote = new CipherResponse(
              await this.request(state, state.secondary, "GET", `/ciphers/${remote.id}`),
            );
          }
          if (!entry.pending) {
            const view = await this.ciphers.decrypt(
              new Cipher(new CipherData(sourceCipher)),
              state.primary,
            );
            if (view.decryptionFailure) {
              throw new Error("Primary cipher could not be decrypted.");
            }
            // No primary encrypted item/attachment key may enter secondary encryption.
            view.id = remote?.id ?? "";
            const secondaryView = remote
              ? await this.ciphers.decrypt(new Cipher(new CipherData(remote)), state.secondary)
              : undefined;
            if (secondaryView?.decryptionFailure) {
              throw new Error("Secondary cipher could not be decrypted.");
            }
            view.key = secondaryView?.key;
            view.folderId = folderId;
            view.attachments = [];
            view.collectionIds = [];
            view.revisionDate = remote ? new Date(remote.revisionDate) : new Date();
            const encrypted = await this.ciphers.encrypt(view, state.secondary);
            const pending = new CipherRequest(encrypted);
            if (!pending.name) {
              throw new Error("Server cipher format does not support recoverable backups.");
            }
            entry.pending = pending;
            entry.pendingRevision = sourceCipher.revisionDate;
            entry.pendingSecurityStamp = target.profile.securityStamp;
            await this.checkpoint(state);
          }
          // If an earlier POST committed but its response was lost, the fresh
          // snapshot above recovers its ID. PUT is safe to repeat with fresh revision.
          const request = entry.pending as CipherRequest;
          if (remote) {
            request.lastKnownRevisionDate = new Date(remote.revisionDate);
          }
          remote = new CipherResponse(
            await this.request(
              state,
              state.secondary,
              remote ? "PUT" : "POST",
              remote ? `/ciphers/${remote.id}` : "/ciphers",
              request,
            ),
          );
          if (!remote.id || !remote.revisionDate) {
            throw new Error("Invalid cipher backup response.");
          }
          entry.id = remote.id;
          const appliedRevision = entry.pendingRevision;
          delete entry.pending;
          delete entry.pendingRevision;
          delete entry.pendingSecurityStamp;
          await this.checkpoint(state);
          await this.backupAttachments(state, sourceCipher, remote, entry);
          // Attachment writes advance the revision too.
          remote = new CipherResponse(
            await this.request(state, state.secondary, "GET", `/ciphers/${remote.id}`),
          );
          entry.sourceRevision = appliedRevision;
          if (appliedRevision !== sourceCipher.revisionDate) {
            failed++;
          }
          entry.targetRevision = remote.revisionDate;
          await this.checkpoint(state);
        } catch {
          failed++;
        }
      }
      if (failed) {
        throw new Error(`${failed} records could not be backed up.`);
      }
      state.lastSuccess = Date.now();
      state.failures = 0;
      state.nextAttempt = 0;
      state.message =
        "Personal items, passkeys, folders and attachments backed up. Organization items and Sends are excluded. Deleted primary items are retained in the backup.";
      await this.checkpoint(state);
    } catch {
      if (state?.enabled) {
        state.failures++;
        // Durable, capped exponential backoff with jitter; alarms wake the worker.
        state.nextAttempt =
          Date.now() +
          Math.min(3_600_000, 30_000 * 2 ** Math.min(state.failures, 7)) *
            (1 + Math.random() * 0.2);
        state.message =
          "Backup incomplete. Check both accounts are unlocked, server access, and secondary storage/premium permissions. Automatic retries will resume; the primary is unaffected.";
        await this.checkpoint(state).catch(() => {});
        this.log.warning("Secondary vault backup incomplete; retry scheduled.");
      }
    } finally {
      this.running = false;
    }
  }

  private async backupAttachments(
    state: VaultBackupState,
    source: CipherResponse,
    target: CipherResponse,
    entry: BackupEntry,
  ) {
    for (const attachment of source.attachments ?? []) {
      const previous = entry.attachments?.[attachment.id];
      if (
        previous?.id &&
        target.attachments?.some(
          (a) => a.id === previous.id && a.fileName === previous.fileName && a.key === previous.key,
        )
      ) {
        continue;
      }
      const primaryCipher = new Cipher(new CipherData(source));
      const sourceView = await this.ciphers.decrypt(primaryCipher, state.primary);
      const view = sourceView.attachments.find((a) => a.id === attachment.id);
      if (!view || view.hasDecryptionError) {
        throw new Error("Attachment decryption failed.");
      }
      const targetCipher = new Cipher(new CipherData(target));
      const userKey = await firstValueFrom(this.keys.userKey$(state.secondary));
      const cipherKey = targetCipher.key
        ? await this.encrypt.unwrapSymmetricKey(targetCipher.key, userKey!)
        : userKey!;
      // Obtain a fresh signed download URL; never forward an Authorization header
      // to blob storage or across hosts.
      const download = await this.request(
        state,
        state.primary,
        "GET",
        `/ciphers/${source.id}/attachment/${attachment.id}`,
      );
      const content = await this.withTimeout(async (signal) => {
        const response = await this.api.fetch(
          new Request(download.url ?? download.Url, { credentials: "omit", signal }),
        );
        if (!response.ok) {
          throw new Error("Attachment download failed.");
        }
        return new Uint8Array(await response.arrayBuffer());
      }, 120_000);
      const bytes = await this.cipherEncryption.decryptAttachmentContent(
        primaryCipher,
        view,
        content,
        state.primary,
      );
      const dataKey = await this.legacyKeys.makeDataEncKey(cipherKey as UserKey);
      const data = await (async () => {
        try {
          return await this.encrypt.encryptFileData(bytes, dataKey[0]);
        } finally {
          bytes.fill(0);
        }
      })();
      const fileName = await this.encrypt.encryptString(view.fileName!, cipherKey);
      // An unfinished allocation is removed before retry. Never assume that a
      // server-side attachment metadata record means its bytes were uploaded.
      const incomplete =
        previous &&
        target.attachments?.find((a) => a.id === previous.id || a.fileName === previous.fileName);
      if (incomplete) {
        await this.request(
          state,
          state.secondary,
          "DELETE",
          `/ciphers/${target.id}/attachment/${incomplete.id}`,
          null,
          false,
        );
      }
      entry.attachments ??= {};
      entry.attachments[attachment.id] = {
        fileName: fileName.encryptedString,
        key: dataKey[1].encryptedString,
      };
      await this.checkpoint(state);
      const upload = new AttachmentUploadDataResponse(
        await this.request(state, state.secondary, "POST", `/ciphers/${target.id}/attachment/v2`, {
          key: dataKey[1].encryptedString,
          fileName: fileName.encryptedString,
          fileSize: data.buffer.byteLength,
          adminRequest: false,
        }),
      );
      await this.uploads.upload(upload, fileName, data, {
        postDirect: (body) =>
          this.request(
            state,
            state.secondary,
            "POST",
            `/ciphers/${target.id}/attachment/${upload.attachmentId}`,
            body,
            false,
          ),
        renewFileUploadUrl: async () =>
          (
            await this.request(
              state,
              state.secondary,
              "GET",
              `/ciphers/${target.id}/attachment/${upload.attachmentId}/renew`,
            )
          ).url,
        rollback: () =>
          this.request(
            state,
            state.secondary,
            "DELETE",
            `/ciphers/${target.id}/attachment/${upload.attachmentId}`,
            null,
            false,
          ),
      });
      entry.attachments[attachment.id].id = upload.attachmentId;
      await this.checkpoint(state);
    }
  }

  private async checkpoint(state: VaultBackupState) {
    await this.settings.checkpoint(state);
  }

  private checkPendingEncryption(entry: BackupEntry, securityStamp: string, hasRemote: boolean) {
    if (
      entry.pending &&
      entry.pendingSecurityStamp &&
      entry.pendingSecurityStamp !== securityStamp
    ) {
      if (!hasRemote) {
        // The secondary may have rotated its keys after an ambiguous create.
        // Never upload old ciphertext or create a second copy in this situation.
        throw new Error("Review interrupted backup after secondary encryption change.");
      }
      delete entry.pending;
      delete entry.pendingRevision;
      delete entry.pendingSecurityStamp;
    }
  }

  private async request(
    state: VaultBackupState,
    userId: UserId,
    method: "GET" | "POST" | "PUT" | "DELETE",
    path: string,
    body: unknown = null,
    hasResponse = true,
  ): Promise<any> {
    const current = await this.settings.read();
    if (
      !current?.enabled ||
      current.primary !== state.primary ||
      current.secondary !== state.secondary
    ) {
      throw new Error("Backup paused.");
    }
    const env = await firstValueFrom(this.environments.getEnvironment$(userId));
    const statuses = await firstValueFrom(this.auth.authStatuses$);
    if (
      [state.primary, state.secondary].some((id) => statuses[id] !== AuthenticationStatus.Unlocked)
    ) {
      throw new Error("Backup accounts are locked.");
    }
    if (env.getApiUrl() !== (userId === state.primary ? state.primaryApi : state.secondaryApi)) {
      throw new Error("Server configuration changed; backup stopped.");
    }
    return this.withTimeout(
      (signal) =>
        this.api.send(method, path, body, userId, hasResponse, undefined, undefined, signal),
      body instanceof FormData ? 120_000 : 30_000,
    );
  }

  private async withTimeout<T>(
    operation: (signal: AbortSignal) => Promise<T>,
    timeout: number,
  ): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      return await operation(controller.signal);
    } finally {
      clearTimeout(timer);
    }
  }
}
