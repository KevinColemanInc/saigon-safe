import { firstValueFrom } from "rxjs";

import { KeyDefinition, StateProvider, SYNC_DISK } from "@bitwarden/common/platform/state";
import { UserId } from "@bitwarden/common/types/guid";
import { CipherRequest } from "@bitwarden/common/vault/models/request/cipher.request";

export type BackupEntry = {
  id?: string;
  sourceRevision?: string;
  targetRevision?: string;
  // Save encrypted intent before POST. Its randomized name ciphertext identifies a
  // committed create even when the response was lost or the worker was stopped.
  pending?: CipherRequest | { name: string };
  pendingRevision?: string;
  pendingSecurityStamp?: string;
  attachments?: Record<string, { id?: string; fileName: string; key: string }>;
};

export type VaultBackupState = {
  primary: UserId;
  secondary: UserId;
  primaryApi: string;
  secondaryApi: string;
  enabled: boolean;
  folders: Record<string, BackupEntry>;
  ciphers: Record<string, BackupEntry>;
  failures: number;
  nextAttempt: number;
  lastSuccess?: number;
  message?: string;
  history?: Record<string, Pick<VaultBackupState, "folders" | "ciphers" | "lastSuccess">>;
};

export const VAULT_BACKUP = new KeyDefinition<VaultBackupState>(SYNC_DISK, "vaultBackup", {
  deserializer: (value) => value,
});

/** Stores account IDs and ciphertext only; never passwords, tokens or decrypted vault data. */
export class VaultBackupSettings {
  constructor(private readonly stateProvider: StateProvider) {}

  readonlyState() {
    return this.stateProvider.getGlobal(VAULT_BACKUP).state$;
  }

  read() {
    return firstValueFrom(this.readonlyState());
  }

  async save(state: VaultBackupState) {
    await this.stateProvider.getGlobal(VAULT_BACKUP).update(() => state);
  }

  async checkpoint(state: VaultBackupState) {
    await this.stateProvider.getGlobal(VAULT_BACKUP).update((current) => {
      if (
        !current?.enabled ||
        current.primary !== state.primary ||
        current.secondary !== state.secondary ||
        current.primaryApi !== state.primaryApi ||
        current.secondaryApi !== state.secondaryApi
      ) {
        throw new Error("Backup configuration changed.");
      }
      return state;
    });
  }
}
