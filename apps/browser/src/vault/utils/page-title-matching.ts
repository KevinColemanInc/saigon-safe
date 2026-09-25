import { FieldType } from "@bitwarden/common/vault/enums";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";
import { FieldView } from "@bitwarden/common/vault/models/view/field.view";

type PageTitleFieldSource = {
  fields?: { name?: string; value?: string }[] | null;
};

/** The encrypted custom-field label used to retain the browser page context for a login. */
export const PAGE_TITLE_FIELD_NAME = "Browser page title";

/** Adds the current page title to a login as an ordinary, user-visible custom field. */
export function createPageTitleField(pageTitle: string | undefined): FieldView | undefined {
  const value = pageTitle?.trim();
  if (!value) {
    return undefined;
  }

  return Object.assign(new FieldView(), {
    name: PAGE_TITLE_FIELD_NAME,
    value,
    type: FieldType.Text,
  });
}

/** Updates the captured page title and reports whether the cipher was changed. */
export function updatePageTitleField(
  cipher: Pick<CipherView, "fields">,
  pageTitle: string | undefined,
): boolean {
  const pageTitleField = createPageTitleField(pageTitle);
  if (!pageTitleField) {
    return false;
  }

  const existingFieldIndex =
    cipher.fields?.findIndex((field) => field.name === PAGE_TITLE_FIELD_NAME) ?? -1;
  if (existingFieldIndex >= 0) {
    if (cipher.fields![existingFieldIndex].value === pageTitleField.value) {
      return false;
    }
    cipher.fields![existingFieldIndex] = pageTitleField;
    return true;
  }

  cipher.fields = [...(cipher.fields ?? []), pageTitleField];
  return true;
}

/** Returns the page title captured by the browser when this login was created. */
export function getStoredPageTitle(cipher: PageTitleFieldSource): string | undefined {
  return cipher.fields?.find((field) => field.name === PAGE_TITLE_FIELD_NAME)?.value;
}

/** Sorts logins with captured titles ahead of otherwise equivalent URL matches. */
export function compareCiphersByPageTitle(
  a: PageTitleFieldSource,
  b: PageTitleFieldSource,
  currentPageTitle: string | undefined,
): number {
  const current = normalizeTitle(currentPageTitle);
  if (!current) {
    return 0;
  }

  const aTitle = normalizeTitle(getStoredPageTitle(a));
  const bTitle = normalizeTitle(getStoredPageTitle(b));
  if (!aTitle && !bTitle) {
    return 0;
  }
  if (!aTitle) {
    return 1;
  }
  if (!bTitle) {
    return -1;
  }

  return levenshteinDistance(aTitle, current) - levenshteinDistance(bTitle, current);
}

function normalizeTitle(title: string | undefined): string | undefined {
  const normalized = title?.trim().replace(/\s+/g, " ").toLocaleLowerCase();
  return normalized || undefined;
}

function levenshteinDistance(a: string, b: string): number {
  const source = Array.from(a);
  const target = Array.from(b);
  let previous = Array.from({ length: target.length + 1 }, (_, index) => index);

  for (let sourceIndex = 1; sourceIndex <= source.length; sourceIndex++) {
    const current = [sourceIndex];
    for (let targetIndex = 1; targetIndex <= target.length; targetIndex++) {
      current[targetIndex] = Math.min(
        current[targetIndex - 1] + 1,
        previous[targetIndex] + 1,
        previous[targetIndex - 1] + Number(source[sourceIndex - 1] !== target[targetIndex - 1]),
      );
    }
    previous = current;
  }

  return previous[target.length];
}
