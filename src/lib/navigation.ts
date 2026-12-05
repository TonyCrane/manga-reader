export type LibraryRouteState = {
  origin: "library";
};

export type AuthorsRouteState = {
  origin: "authors";
};

export type AuthorRouteState = {
  origin: "author";
  authorName: string;
};

export type MangaBackOrigin = "library" | "author" | null;

export type MangaRouteState = {
  origin: "manga";
  mangaId: string;
  backOrigin: MangaBackOrigin;
};

export type DetailViewState = {
  mangaId: string;
  view: "chapters" | "preview";
  ascending: boolean;
  previewPage: number;
  scrollY: number;
};

type DetailHistoryState = {
  origin?: "library" | "author";
  authorName?: string;
  detailView: DetailViewState;
};

export type SettingsRouteState = {
  origin: "settings";
};

export const libraryRouteState: LibraryRouteState = {
  origin: "library",
};

export const authorsRouteState: AuthorsRouteState = {
  origin: "authors",
};

export function authorRouteState(authorName: string): AuthorRouteState {
  return {
    origin: "author",
    authorName,
  };
}

export const settingsRouteState: SettingsRouteState = {
  origin: "settings",
};

export function mangaRouteState(
  mangaId: string,
  backOrigin: MangaBackOrigin,
): MangaRouteState {
  return {
    origin: "manga",
    mangaId,
    backOrigin,
  };
}

export function detailHistoryState(
  state: unknown,
  detailView: DetailViewState,
): DetailHistoryState {
  if (isAuthorRouteState(state)) {
    return {
      origin: "author",
      authorName: state.authorName,
      detailView,
    };
  }
  return {
    ...(isLibraryRouteState(state) ? libraryRouteState : {}),
    detailView,
  };
}

export function getDetailViewState(
  state: unknown,
  mangaId: string | undefined,
): DetailViewState | null {
  if (
    typeof state !== "object" ||
    state === null ||
    !("detailView" in state) ||
    typeof state.detailView !== "object" ||
    state.detailView === null
  ) {
    return null;
  }
  const detailView = state.detailView;
  if (
    !("mangaId" in detailView) ||
    detailView.mangaId !== mangaId ||
    !("view" in detailView) ||
    (detailView.view !== "chapters" && detailView.view !== "preview") ||
    !("ascending" in detailView) ||
    typeof detailView.ascending !== "boolean" ||
    !("previewPage" in detailView) ||
    !Number.isSafeInteger(detailView.previewPage) ||
    (detailView.previewPage as number) < 0 ||
    !("scrollY" in detailView) ||
    typeof detailView.scrollY !== "number" ||
    !Number.isFinite(detailView.scrollY) ||
    detailView.scrollY < 0
  ) {
    return null;
  }
  return detailView as DetailViewState;
}

export function isLibraryRouteState(
  state: unknown,
): state is LibraryRouteState {
  return (
    typeof state === "object" &&
    state !== null &&
    "origin" in state &&
    state.origin === "library"
  );
}

export function isAuthorsRouteState(
  state: unknown,
): state is AuthorsRouteState {
  return (
    typeof state === "object" &&
    state !== null &&
    "origin" in state &&
    state.origin === "authors"
  );
}

export function isAuthorRouteState(state: unknown): state is AuthorRouteState {
  return (
    typeof state === "object" &&
    state !== null &&
    "origin" in state &&
    state.origin === "author" &&
    "authorName" in state &&
    typeof state.authorName === "string"
  );
}

export function isAnyMangaRouteState(state: unknown): state is MangaRouteState {
  return (
    typeof state === "object" &&
    state !== null &&
    "origin" in state &&
    state.origin === "manga" &&
    "mangaId" in state &&
    typeof state.mangaId === "string" &&
    "backOrigin" in state &&
    (state.backOrigin === null ||
      state.backOrigin === "library" ||
      state.backOrigin === "author")
  );
}

export function isMangaRouteState(
  state: unknown,
  mangaId: string | undefined,
): state is MangaRouteState {
  return isAnyMangaRouteState(state) && state.mangaId === mangaId;
}

export function isSettingsRouteState(
  state: unknown,
): state is SettingsRouteState {
  return (
    typeof state === "object" &&
    state !== null &&
    "origin" in state &&
    state.origin === "settings"
  );
}
