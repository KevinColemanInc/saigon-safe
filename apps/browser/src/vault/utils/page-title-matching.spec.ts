import { FieldType } from "@bitwarden/common/vault/enums";
import { CipherView } from "@bitwarden/common/vault/models/view/cipher.view";
import { FieldView } from "@bitwarden/common/vault/models/view/field.view";

import {
  compareCiphersByPageTitle,
  createPageTitleField,
  PAGE_TITLE_FIELD_NAME,
  updatePageTitleField,
} from "./page-title-matching";

describe("page title matching", () => {
  it("stores the trimmed page title in an encrypted custom field", () => {
    expect(createPageTitleField("  Saigon Reads  ")).toMatchObject({
      name: PAGE_TITLE_FIELD_NAME,
      value: "Saigon Reads",
      type: FieldType.Text,
    });
  });

  it("ranks the closest page title before a more distant title", () => {
    const saigonReads = cipherWithTitle("Saigon Reads");
    const otherService = cipherWithTitle("Company HR Portal");

    expect(
      compareCiphersByPageTitle(saigonReads, otherService, "Saigon Reads – Sign in"),
    ).toBeLessThan(0);
    expect(
      compareCiphersByPageTitle(otherService, saigonReads, "Saigon Reads – Sign in"),
    ).toBeGreaterThan(0);
  });

  it("boosts a captured title over a legacy login with no page-title field", () => {
    const captured = cipherWithTitle("Saigon Reads");
    const legacy = new CipherView();

    expect(compareCiphersByPageTitle(captured, legacy, "Saigon Reads")).toBeLessThan(0);
  });

  it("adds or refreshes the page-title field without duplicating it", () => {
    const cipher = new CipherView();

    expect(updatePageTitleField(cipher, "Saigon Reads")).toBe(true);
    expect(updatePageTitleField(cipher, "Saigon Reads")).toBe(false);
    expect(updatePageTitleField(cipher, "Saigon Reads – Login")).toBe(true);
    expect(cipher.fields).toHaveLength(1);
    expect(cipher.fields[0].value).toBe("Saigon Reads – Login");
  });
});

function cipherWithTitle(title: string): CipherView {
  const cipher = new CipherView();
  cipher.fields = [Object.assign(new FieldView(), { name: PAGE_TITLE_FIELD_NAME, value: title })];
  return cipher;
}
