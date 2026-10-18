import { Injectable, computed, inject, signal } from "@angular/core";

import { AuditService } from "@bitwarden/common/abstractions/audit.service";
import { CipherRepromptType, CipherType } from "@bitwarden/common/vault/enums";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";

export type ExposureStatus = "unchecked" | "checking" | "exposed" | "not-found" | "error";
export type ExposureResult = {
  id: string;
  name: string;
  username: string;
  status: ExposureStatus;
  count?: number;
};

/** Component-scoped, in-memory results. Never persists passwords, hashes, or findings. */
@Injectable()
export class PasswordExposureScanService {
  private readonly audit = inject(AuditService);
  private generation = 0;
  private clearPending: (() => void) | undefined;
  readonly results = signal<ExposureResult[]>([]);
  readonly running = signal(false);
  readonly started = signal(false);
  readonly interrupted = signal(false);
  readonly completedAt = signal<Date | null>(null);
  readonly checked = computed(
    () => this.results().filter((r) => r.status === "exposed" || r.status === "not-found").length,
  );
  readonly exposed = computed(() => this.results().filter((r) => r.status === "exposed").length);
  readonly errors = computed(() => this.results().filter((r) => r.status === "error").length);
  readonly remaining = computed(
    () => this.results().filter((r) => r.status === "unchecked" || r.status === "checking").length,
  );

  eligible(ciphers: CipherView[]): CipherView[] {
    return ciphers.filter(
      (c) =>
        c.type === CipherType.Login &&
        !c.deletedDate &&
        !c.archivedDate &&
        !c.partial &&
        !c.decryptionFailure &&
        c.viewPassword &&
        c.reprompt === CipherRepromptType.None &&
        !!c.login?.password,
    );
  }

  reset() {
    this.generation++;
    this.clearPending?.();
    this.clearPending = undefined;
    this.running.set(false);
    this.results.set([]);
    this.started.set(false);
    this.interrupted.set(false);
    this.completedAt.set(null);
  }

  stop() {
    this.generation++;
    this.clearPending?.();
    this.clearPending = undefined;
    this.running.set(false);
    this.interrupted.set(true);
    this.results.update((rows) =>
      rows.map((row) => (row.status === "checking" ? { ...row, status: "unchecked" } : row)),
    );
  }

  async scan(ciphers: CipherView[], retryOnly = false): Promise<void> {
    if (this.running()) {
      return;
    }
    const eligible = this.eligible(ciphers);
    const retryIds = new Set(
      this.results()
        .filter((r) => r.status === "error" || r.status === "unchecked")
        .map((r) => r.id),
    );
    if (!retryOnly) {
      this.results.set(
        eligible.map((c) => ({
          id: c.id,
          name: c.name,
          username: c.login.username ?? "",
          status: "unchecked",
        })),
      );
    }
    const generation = ++this.generation;
    this.running.set(true);
    this.started.set(true);
    this.interrupted.set(false);
    this.completedAt.set(null);

    // Check a reused password once, updating every affected item. Bound this page to four
    // requests at a time so cancelling a large vault doesn't leave a background queue behind.
    const groups = new Map<string, Set<string>>();
    this.clearPending = () => groups.clear();
    for (const cipher of eligible) {
      if (retryOnly && !retryIds.has(cipher.id)) {
        continue;
      }
      const password = cipher.login.password;
      const ids = groups.get(password) ?? new Set<string>();
      ids.add(cipher.id);
      groups.set(password, ids);
    }
    const update = (ids: Set<string>, status: ExposureStatus, count?: number) => {
      if (generation === this.generation) {
        this.results.update((rows) =>
          rows.map((row) => (ids.has(row.id) ? { ...row, status, count } : row)),
        );
      }
    };
    const worker = async () => {
      while (generation === this.generation && groups.size > 0) {
        const [password, ids] = groups.entries().next().value!;
        groups.delete(password);
        update(ids, "checking");
        try {
          const count = await this.audit.passwordLeakedStrict(password, true);
          if (!Number.isSafeInteger(count) || count < 0) {
            throw new Error("Invalid exposure count");
          }
          update(ids, count > 0 ? "exposed" : "not-found", count);
        } catch {
          // Never turn an offline, timed-out, or malformed lookup into a clean result.
          update(ids, "error");
        }
      }
    };
    try {
      await Promise.all(Array.from({ length: Math.min(4, groups.size) }, worker));
    } finally {
      groups.clear();
      if (generation === this.generation) {
        this.clearPending = undefined;
        this.running.set(false);
        this.completedAt.set(new Date());
      }
    }
  }
}
