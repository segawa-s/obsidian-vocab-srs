import { t } from "./i18n";

export class DuplicateWordError extends Error {
  constructor(public path: string) {
    super(t("services.duplicateWord"));
  }
}
