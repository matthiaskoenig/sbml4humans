import { publicModelUrl } from "@/parsing/modelUrl";
import { readStorage, removeStorage, writeStorage } from "@/storage";

const LAST_URL = "sbml4humans.lastUrl";

/** Only public-looking HTTP(S) URLs are eligible for browser storage or a permalink. */
export function isShareableModelUrl(value: string): boolean {
  try {
    const url = publicModelUrl(value);
    return (
      (url.protocol === "https:" || url.protocol === "http:") &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash
    );
  } catch {
    return false;
  }
}

export function rememberedModelUrl(): string {
  const value = readStorage(LAST_URL);
  if (value === null) return "";
  if (isShareableModelUrl(value)) return value;
  removeStorage(LAST_URL);
  return "";
}

export function rememberModelUrl(value: string): void {
  if (isShareableModelUrl(value)) writeStorage(LAST_URL, value);
  else removeStorage(LAST_URL);
}
