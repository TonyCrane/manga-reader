import { useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Check,
  Globe,
  Link2,
  Loader2,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
} from "lucide-react";
import { api, json } from "../lib/api";
import { libraryTitle, type TitleLanguage } from "../lib/manga";
import type { AuthorDetail, AuthorLink, ParsedLinkMetadata } from "../types";
import { Sheet } from "./Sheet";
import { TagInput } from "./TagInput";

function linkDomain(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function createLinkId() {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return crypto.randomUUID();
  }
  return `link-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

export function AuthorEditor({
  author,
  titleLanguage,
  onClose,
  onSaved,
}: {
  author: AuthorDetail;
  titleLanguage: TitleLanguage;
  onClose: () => void;
  onSaved: (updated: AuthorDetail) => void;
}) {
  const [aliases, setAliases] = useState<string[]>(author.aliases);
  const [coverMangaId, setCoverMangaId] = useState<string | null>(
    author.coverMangaId,
  );
  const [links, setLinks] = useState<AuthorLink[]>(author.links);
  const [newUrl, setNewUrl] = useState("");
  const [parsing, setParsing] = useState(false);
  const [refreshingId, setRefreshingId] = useState<string | null>(null);
  const [linkNotice, setLinkNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [discard, setDiscard] = useState(false);

  function requestClose() {
    if (busy) {
      return;
    }
    if (dirty) {
      setDiscard(true);
      return;
    }
    onClose();
  }

  async function addLink() {
    const raw = newUrl.trim();
    if (!raw || parsing || busy) {
      return;
    }
    setParsing(true);
    setError("");
    setLinkNotice("");
    try {
      const metadata = await api<ParsedLinkMetadata>(
        "/authors/parse-link",
        json("POST", { url: raw }),
      );
      setLinks((current) => [
        ...current,
        {
          id: createLinkId(),
          url: metadata.url,
          title: metadata.title,
          icon: metadata.icon,
        },
      ]);
      setNewUrl("");
      setDirty(true);
      setLinkNotice(
        metadata.parsed
          ? "已解析网页标题与图标，可继续修改标题"
          : metadata.icon
            ? "目标站点开启了访问限制，已自动获取图标并生成标题，可手动修改"
            : "网页暂无法直接抓取，已使用站点名称，可手动编辑标题",
      );
    } catch (parseError) {
      setError((parseError as Error).message);
    } finally {
      setParsing(false);
    }
  }

  async function refreshLink(link: AuthorLink) {
    if (refreshingId || busy) {
      return;
    }
    setRefreshingId(link.id);
    setError("");
    setLinkNotice("");
    try {
      const metadata = await api<ParsedLinkMetadata>(
        "/authors/parse-link",
        json("POST", { url: link.url, refreshIcon: true }),
      );
      setLinks((current) =>
        current.map((item) =>
          item.id === link.id
            ? {
                ...item,
                url: metadata.url,
                title: metadata.title,
                icon: metadata.icon,
              }
            : item,
        ),
      );
      setDirty(true);
      setLinkNotice(
        metadata.parsed
          ? "已重新解析标题与图标"
          : "未能抓取到新信息，已保留站点名",
      );
    } catch (parseError) {
      setError((parseError as Error).message);
    } finally {
      setRefreshingId(null);
    }
  }

  function moveLink(index: number, delta: -1 | 1) {
    const target = index + delta;
    if (target < 0 || target >= links.length) {
      return;
    }
    setLinks((current) => {
      const next = [...current];
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved);
      return next;
    });
    setDirty(true);
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy || parsing) {
      return;
    }
    const emptyTitle = links.find((item) => !item.title.trim());
    if (emptyTitle) {
      setError("请为每个相关链接填写展示标题");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const updated = await api<AuthorDetail>(
        `/authors/${encodeURIComponent(author.name)}`,
        json("PATCH", {
          aliases,
          coverMangaId,
          links: links.map((item) => ({
            id: item.id,
            url: item.url,
            title: item.title.trim(),
            icon: item.icon,
          })),
        }),
      );
      onSaved(updated);
      onClose();
    } catch (saveError) {
      setError((saveError as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Sheet
        title={`编辑作者 · ${author.name}`}
        className="author-editor-sheet"
        onClose={requestClose}
      >
        <form onSubmit={(event) => void submit(event)}>
          <label>别名</label>
          <TagInput
            value={aliases}
            onChange={(next) => {
              setAliases(next);
              setDirty(true);
            }}
            placeholder="输入别名后按回车添加"
            label="添加作者别名"
          />
          <p className="hint author-editor-hint">
            支持添加多个别名，在书架和作者视图中均可通过别名搜索。
          </p>

          <fieldset className="author-cover-fieldset">
            <legend>堆叠封面首张作品</legend>
            <p className="hint author-editor-hint">
              选择在作者视图中排在最前面的作品；未指定时按设置中的默认顺序排列。
            </p>
            <div className="author-cover-picker">
              <label
                className={`author-cover-choice author-cover-choice-auto${
                  coverMangaId === null ? " selected" : ""
                }`}
              >
                <input
                  type="radio"
                  name="coverMangaId"
                  checked={coverMangaId === null}
                  onChange={() => {
                    setCoverMangaId(null);
                    setDirty(true);
                  }}
                />
                <span className="author-cover-auto-box" aria-hidden="true">
                  <Sparkles size={20} />
                  <span>自动</span>
                </span>
                <span className="author-cover-choice-title">跟随默认排序</span>
                {coverMangaId === null && (
                  <span className="author-cover-check" aria-hidden="true">
                    <Check size={12} strokeWidth={3} />
                  </span>
                )}
              </label>
              {author.manga.map((item) => {
                const title = libraryTitle(item, titleLanguage);
                const selected = coverMangaId === item.id;
                return (
                  <label
                    key={item.id}
                    className={`author-cover-choice${selected ? " selected" : ""}`}
                    title={title}
                  >
                    <input
                      type="radio"
                      name="coverMangaId"
                      checked={selected}
                      onChange={() => {
                        setCoverMangaId(item.id);
                        setDirty(true);
                      }}
                    />
                    <img
                      src={`/api/manga/${item.id}/cover?size=small`}
                      alt=""
                      loading="lazy"
                      decoding="async"
                    />
                    <span className="author-cover-choice-title">{title}</span>
                    {selected && (
                      <span className="author-cover-check" aria-hidden="true">
                        <Check size={12} strokeWidth={3} />
                      </span>
                    )}
                  </label>
                );
              })}
            </div>
          </fieldset>

          <div className="author-links-editor">
            <label htmlFor="author-new-link">相关链接</label>
            <div className="author-link-adder">
              <div className="input-icon">
                <Link2 size={16} />
                <input
                  id="author-new-link"
                  type="url"
                  inputMode="url"
                  placeholder="粘贴链接，自动解析标题和图标"
                  value={newUrl}
                  disabled={parsing || busy}
                  onChange={(event) => setNewUrl(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      void addLink();
                    }
                  }}
                />
              </div>
              <button
                type="button"
                className="soft-button"
                disabled={!newUrl.trim() || parsing || busy}
                onClick={() => void addLink()}
              >
                {parsing ? (
                  <>
                    <Loader2 size={15} className="spin" />
                    解析中…
                  </>
                ) : (
                  <>
                    <Plus size={15} />
                    添加
                  </>
                )}
              </button>
            </div>
            {linkNotice && (
              <p className="hint author-editor-hint" role="status">
                {linkNotice}
              </p>
            )}
            {links.length > 0 && (
              <ul className="author-link-list">
                {links.map((link, index) => (
                  <li key={link.id} className="author-link-item">
                    <span className="author-link-item-icon" aria-hidden="true">
                      {link.icon ? (
                        <img src={link.icon} alt="" width={16} height={16} />
                      ) : (
                        <Globe size={15} />
                      )}
                    </span>
                    <div className="author-link-item-fields">
                      <input
                        aria-label={`链接 ${index + 1} 展示标题`}
                        value={link.title}
                        maxLength={200}
                        placeholder="链接标题"
                        disabled={busy}
                        onChange={(event) => {
                          const title = event.target.value;
                          setLinks((current) =>
                            current.map((item) =>
                              item.id === link.id ? { ...item, title } : item,
                            ),
                          );
                          setDirty(true);
                        }}
                      />
                      <small title={link.url}>{linkDomain(link.url)}</small>
                    </div>
                    <div className="author-link-item-actions">
                      <button
                        type="button"
                        className="icon"
                        aria-label="上移链接"
                        title="上移"
                        disabled={index === 0 || busy}
                        onClick={() => moveLink(index, -1)}
                      >
                        <ArrowUp size={15} />
                      </button>
                      <button
                        type="button"
                        className="icon"
                        aria-label="下移链接"
                        title="下移"
                        disabled={index === links.length - 1 || busy}
                        onClick={() => moveLink(index, 1)}
                      >
                        <ArrowDown size={15} />
                      </button>
                      <button
                        type="button"
                        className="icon"
                        aria-label="重新解析标题和图标"
                        title="重新解析"
                        disabled={refreshingId === link.id || busy}
                        onClick={() => void refreshLink(link)}
                      >
                        <RefreshCw
                          size={15}
                          className={
                            refreshingId === link.id ? "spin" : undefined
                          }
                        />
                      </button>
                      <button
                        type="button"
                        className="icon author-link-remove"
                        aria-label={`删除链接 ${link.title}`}
                        title="删除"
                        disabled={busy}
                        onClick={() => {
                          setLinks((current) =>
                            current.filter((item) => item.id !== link.id),
                          );
                          setDirty(true);
                        }}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <button
            className="primary full"
            disabled={busy || parsing || refreshingId !== null}
          >
            {busy ? "正在保存…" : "保存修改"}
          </button>
        </form>
      </Sheet>
      {discard && (
        <Sheet title="放弃未保存的修改？" onClose={() => setDiscard(false)}>
          <p>你对作者信息的修改还没有保存。</p>
          <p className="hint">放弃后，这些修改将无法恢复。</p>
          <div className="confirm-actions">
            <button className="soft-button" onClick={() => setDiscard(false)}>
              继续编辑
            </button>
            <button className="danger-button" onClick={onClose}>
              放弃修改
            </button>
          </div>
        </Sheet>
      )}
    </>
  );
}
