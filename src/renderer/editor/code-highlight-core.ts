import { createLowlight } from "lowlight";

export const coreLowlight = createLowlight();

let loaded = false;
let loadingPromise: Promise<boolean> | null = null;

export function isCodeHighlightLoaded(): boolean {
  return loaded;
}

export async function ensureCodeHighlightLanguagesLoaded(): Promise<boolean> {
  if (loaded) return false;
  if (!loadingPromise) {
    loadingPromise = import("./code-highlight")
      .then(({ CODE_HIGHLIGHT_LANGUAGES }) => {
        coreLowlight.register(CODE_HIGHLIGHT_LANGUAGES);
        loaded = true;
        return true;
      })
      .catch(() => {
        loadingPromise = null;
        return false;
      });
  }
  return loadingPromise;
}
