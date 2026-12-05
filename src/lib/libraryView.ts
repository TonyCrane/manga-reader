export type LibraryView = "works" | "authors";

const storageKey = "library-view";
const changeEvent = "library-view-change";

export function normalizeLibraryView(value: string | null): LibraryView {
  return value === "authors" ? "authors" : "works";
}

export function getLibraryView(): LibraryView {
  try {
    return normalizeLibraryView(localStorage.getItem(storageKey));
  } catch {
    return "works";
  }
}

export function saveLibraryView(view: LibraryView) {
  try {
    localStorage.setItem(storageKey, view);
  } catch {
    // Ignore storage errors in restricted contexts.
  }
  window.dispatchEvent(
    new CustomEvent<LibraryView>(changeEvent, { detail: view }),
  );
}

export function subscribeLibraryView(listener: (view: LibraryView) => void) {
  const onCustom = (event: Event) => {
    const custom = event as CustomEvent<LibraryView>;
    listener(normalizeLibraryView(custom.detail));
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key === storageKey) {
      listener(normalizeLibraryView(event.newValue));
    }
  };
  window.addEventListener(changeEvent, onCustom);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(changeEvent, onCustom);
    window.removeEventListener("storage", onStorage);
  };
}
