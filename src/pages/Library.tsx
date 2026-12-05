import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { ArrowUpRight, ListChecks } from "lucide-react";
import { LibraryViewSwitch } from "../components/LibraryViewSwitch";
import { MangaCollection } from "../components/MangaCollection";
import { useAccount } from "../context/AccountContext";
import { api } from "../lib/api";
import { getLibraryView, saveLibraryView } from "../lib/libraryView";
import { libraryRouteState } from "../lib/navigation";
import type { Manga } from "../types";

type LibraryBrowserState = {
  tags: string[];
  author: string;
  untagged: boolean;
  search: string;
  scrollY?: number;
};

const browserStates = new Map<string, LibraryBrowserState>();

export function Library() {
  const { user } = useAccount();
  const rememberedState = browserStates.get(user.id);
  const [searchParams, setSearchParams] = useSearchParams();
  const hasExplicitFilter =
    searchParams.has("tag") || searchParams.has("author");
  const shouldRedirectToAuthors =
    !hasExplicitFilter && getLibraryView() === "authors";
  const restoreScrollY = useRef(
    hasExplicitFilter ? null : (rememberedState?.scrollY ?? null),
  );
  const [manga, setManga] = useState<Manga[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [search, setSearch] = useState(rememberedState?.search || "");
  const [selectedTags, setSelectedTags] = useState<string[]>(
    rememberedState?.tags || [],
  );
  const [author, setAuthor] = useState(rememberedState?.author || "");
  const [untagged, setUntagged] = useState(rememberedState?.untagged || false);
  const [selecting, setSelecting] = useState(false);

  useEffect(() => {
    if (shouldRedirectToAuthors) {
      return;
    }
    api<Manga[]>("/manga")
      .then(setManga)
      .catch((e) => setError((e as Error).message))
      .finally(() => setLoaded(true));
  }, [shouldRedirectToAuthors]);

  useLayoutEffect(() => {
    if (!loaded || restoreScrollY.current === null) {
      return;
    }
    const scrollY = restoreScrollY.current;
    restoreScrollY.current = null;
    window.scrollTo(0, scrollY);
    const current = browserStates.get(user.id);
    if (current?.scrollY === scrollY) {
      browserStates.set(user.id, { ...current, scrollY: undefined });
    }
  }, [loaded, user.id]);

  useEffect(() => {
    const incomingTags = [...new Set(searchParams.getAll("tag"))];
    const incomingAuthor = searchParams.get("author") || "";
    if (!incomingTags.length && !incomingAuthor) {
      return;
    }
    saveLibraryView("works");
    setSelectedTags(incomingTags);
    setAuthor(incomingAuthor);
    setUntagged(false);
    setSearch("");
    browserStates.set(user.id, {
      tags: incomingTags,
      author: incomingAuthor,
      untagged: false,
      search: "",
    });
    const next = new URLSearchParams(searchParams);
    next.delete("tag");
    next.delete("author");
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams, user.id]);

  function saveBrowserState(overrides: Partial<LibraryBrowserState> = {}) {
    browserStates.set(user.id, {
      tags: selectedTags,
      author,
      untagged,
      search,
      ...overrides,
    });
  }

  if (shouldRedirectToAuthors) {
    return <Navigate to="/authors" replace />;
  }

  return (
    <>
      <section className="page-heading library-heading">
        <div className="library-heading-main">
          <h1>
            我的书架<span className="count">{manga.length}</span>
          </h1>
          <LibraryViewSwitch active="works" />
        </div>
        {user.isAdmin && (
          <div className="page-actions">
            <button
              className="soft-button"
              aria-pressed={selecting}
              onClick={() => setSelecting((current) => !current)}
            >
              <ListChecks size={17} />
              {selecting ? "完成" : "批量管理"}
            </button>
            <Link
              className="soft-button"
              to="/settings/system"
              state={libraryRouteState}
            >
              管理导入
              <ArrowUpRight size={17} />
            </Link>
          </div>
        )}
      </section>

      <MangaCollection
        manga={manga}
        loaded={loaded}
        error={error}
        setError={setError}
        search={search}
        onSearchChange={(value) => {
          setSearch(value);
          saveBrowserState({ search: value });
        }}
        selectedTags={selectedTags}
        onSelectedTagsChange={(value) => {
          setSelectedTags(value);
          setUntagged(false);
          saveBrowserState({ tags: value, untagged: false });
        }}
        untagged={untagged}
        onToggleUntagged={() => {
          const next = !untagged;
          const tags = next ? [] : selectedTags;
          setUntagged(next);
          setSelectedTags(tags);
          saveBrowserState({ tags, untagged: next });
        }}
        author={author}
        onAuthorChange={(value) => {
          setAuthor(value);
          saveBrowserState({ author: value });
        }}
        showAuthorFilter
        searchPlaceholder="搜索漫画名称或作者"
        showImportLink
        selecting={selecting}
        onFinishSelecting={() => setSelecting(false)}
        onDeletedManga={(id) =>
          setManga((current) => current.filter((item) => item.id !== id))
        }
        routeState={libraryRouteState}
        onOpenManga={() => saveBrowserState({ scrollY: window.scrollY })}
      />
    </>
  );
}
