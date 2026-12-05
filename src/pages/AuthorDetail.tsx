import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, ArrowUp, ListChecks, Pencil } from "lucide-react";
import { AuthorEditor } from "../components/AuthorEditor";
import { AuthorLinkChip } from "../components/AuthorLinkChip";
import { MangaCollection } from "../components/MangaCollection";
import { StackedCover } from "../components/StackedCover";
import { useAccount } from "../context/AccountContext";
import { api } from "../lib/api";
import {
  authorRouteState,
  isAnyMangaRouteState,
  isAuthorsRouteState,
} from "../lib/navigation";
import type { AuthorDetail as AuthorDetailData } from "../types";

type AuthorDetailBrowserState = {
  search: string;
  tags: string[];
  untagged: boolean;
  scrollY?: number;
};

const browserStates = new Map<string, AuthorDetailBrowserState>();

export function AuthorDetail() {
  const { name: rawName } = useParams();
  const authorName = rawName || "";
  const { user } = useAccount();
  const navigate = useNavigate();
  const location = useLocation();
  const stateKey = `${user.id}:${authorName}`;
  const remembered = browserStates.get(stateKey);
  const restoreScrollY = useRef(remembered?.scrollY ?? null);
  const backButton = useRef<HTMLButtonElement>(null);

  const [author, setAuthor] = useState<AuthorDetailData | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [floatingActions, setFloatingActions] = useState(false);
  const [search, setSearch] = useState(remembered?.search || "");
  const [selectedTags, setSelectedTags] = useState<string[]>(
    remembered?.tags || [],
  );
  const [untagged, setUntagged] = useState(remembered?.untagged || false);

  useEffect(() => {
    const controller = new AbortController();
    const saved = browserStates.get(stateKey);
    setSearch(saved?.search || "");
    setSelectedTags(saved?.tags || []);
    setUntagged(saved?.untagged || false);
    restoreScrollY.current = saved?.scrollY ?? null;
    setSelecting(false);
    setError("");
    setLoaded(false);

    api<AuthorDetailData>(`/authors/${encodeURIComponent(authorName)}`, {
      signal: controller.signal,
    })
      .then(setAuthor)
      .catch((loadError) => {
        if (!controller.signal.aborted) {
          setAuthor(null);
          setError((loadError as Error).message);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoaded(true);
        }
      });

    return () => controller.abort();
  }, [authorName, stateKey, user.authorCoverOrder, user.titleLanguage]);

  useEffect(() => {
    const button = backButton.current;
    if (!button) {
      return;
    }
    const observer = new IntersectionObserver(([entry]) => {
      setFloatingActions(
        !entry.isIntersecting && entry.boundingClientRect.bottom < 0,
      );
    });
    observer.observe(button);
    return () => observer.disconnect();
  }, [author?.name]);

  useLayoutEffect(() => {
    if (!loaded || !author || restoreScrollY.current === null) {
      return;
    }
    const scrollY = restoreScrollY.current;
    restoreScrollY.current = null;
    window.scrollTo(0, scrollY);
    const current = browserStates.get(stateKey);
    if (current?.scrollY === scrollY) {
      browserStates.set(stateKey, { ...current, scrollY: undefined });
    }
  }, [loaded, author, stateKey]);

  const fromAuthors = isAuthorsRouteState(location.state);
  const fromManga = isAnyMangaRouteState(location.state);
  const backLabel = fromManga ? "返回漫画" : "返回作者列表";

  function goBack() {
    if (fromAuthors || fromManga) {
      navigate(-1);
      return;
    }
    navigate("/authors", { replace: true });
  }

  function scrollToTop() {
    const behavior = matchMedia("(prefers-reduced-motion: reduce)").matches
      ? "auto"
      : "smooth";
    window.scrollTo({ top: 0, behavior });
  }

  function saveState(overrides: Partial<AuthorDetailBrowserState> = {}) {
    browserStates.set(stateKey, {
      search,
      tags: selectedTags,
      untagged,
      ...overrides,
    });
  }

  if (!loaded) {
    return <div className="loading">正在打开作者页面…</div>;
  }

  if (!author) {
    return (
      <>
        <button className="back-link" onClick={goBack}>
          <ArrowLeft size={17} />
          {backLabel}
        </button>
        <div className="loading">{error || "作者不存在或无权访问"}</div>
      </>
    );
  }

  return (
    <>
      <button ref={backButton} className="back-link" onClick={goBack}>
        <ArrowLeft size={17} />
        {backLabel}
      </button>

      <section className="detail-hero author-hero">
        <div className="author-hero-cover">
          <StackedCover
            covers={author.covers}
            authorName={author.name}
            size="hero"
            priority
            showOverlay={false}
          />
        </div>
        <div className="detail-info author-hero-info">
          <h1>{author.name}</h1>
          {author.aliases.length > 0 && (
            <p className="author-aliases-row">
              <span className="author-aliases-label">别名</span>
              <span>{author.aliases.join(" · ")}</span>
            </p>
          )}
          <p className="muted">
            {author.workCount} 部作品
            <span className="dot">·</span>
            {author.chapterCount} 话<span className="dot">·</span>
            {author.pageCount} 页
          </p>
          {author.links.length > 0 && (
            <div className="author-links" aria-label="相关链接">
              {author.links.map((link) => (
                <AuthorLinkChip key={link.id} link={link} />
              ))}
            </div>
          )}
          {user.isAdmin && (
            <div className="detail-actions">
              <button className="soft-button" onClick={() => setEditing(true)}>
                <Pencil size={16} />
                编辑作者
              </button>
              <button
                className="soft-button"
                aria-pressed={selecting}
                onClick={() => setSelecting((current) => !current)}
              >
                <ListChecks size={16} />
                {selecting ? "完成管理" : "批量管理"}
              </button>
            </div>
          )}
        </div>
      </section>

      <section className="author-works-section">
        <MangaCollection
          manga={author.manga}
          loaded={loaded}
          error={error}
          setError={setError}
          search={search}
          onSearchChange={(value) => {
            setSearch(value);
            saveState({ search: value });
          }}
          selectedTags={selectedTags}
          onSelectedTagsChange={(value) => {
            setSelectedTags(value);
            setUntagged(false);
            saveState({ tags: value, untagged: false });
          }}
          untagged={untagged}
          onToggleUntagged={() => {
            const next = !untagged;
            const nextTags = next ? [] : selectedTags;
            setUntagged(next);
            setSelectedTags(nextTags);
            saveState({ tags: nextTags, untagged: next });
          }}
          hideAuthorSort
          sectionLabel="漫画列表"
          searchPlaceholder="搜索该作者的漫画"
          emptyTitle="没有匹配的漫画"
          emptyHint="试试其他漫画名称或标签。"
          selecting={selecting}
          onFinishSelecting={() => setSelecting(false)}
          onDeletedManga={(id) => {
            setAuthor((current) => {
              if (!current) {
                return null;
              }
              const nextManga = current.manga.filter((item) => item.id !== id);
              if (!nextManga.length) {
                navigate("/authors", { replace: true });
                return null;
              }
              return {
                ...current,
                manga: nextManga,
                workCount: nextManga.length,
                chapterCount: nextManga.reduce(
                  (sum, item) => sum + item.chapterCount,
                  0,
                ),
                pageCount: nextManga.reduce(
                  (sum, item) => sum + item.pageCount,
                  0,
                ),
                coverMangaId:
                  current.coverMangaId === id ? null : current.coverMangaId,
                covers: current.covers.filter((item) => item.id !== id),
              };
            });
          }}
          routeState={authorRouteState(author.name)}
          onOpenManga={() => saveState({ scrollY: window.scrollY })}
        />
      </section>

      <div
        className="detail-floating-actions"
        data-visible={floatingActions}
        aria-hidden={!floatingActions}
        inert={!floatingActions}
      >
        <button className="detail-floating-back" onClick={goBack}>
          <ArrowLeft size={17} />
          {backLabel}
        </button>
        <button
          className="detail-floating-top"
          aria-label="回到顶部"
          title="回到顶部"
          onClick={scrollToTop}
        >
          <ArrowUp size={18} />
        </button>
      </div>

      {editing && user.isAdmin && (
        <AuthorEditor
          author={author}
          titleLanguage={user.titleLanguage}
          onClose={() => setEditing(false)}
          onSaved={(updated) => setAuthor(updated)}
        />
      )}
    </>
  );
}
