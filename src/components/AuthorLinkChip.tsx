import { useState } from "react";
import { ExternalLink, Globe } from "lucide-react";
import type { AuthorLink } from "../types";

function linkHost(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

export function AuthorLinkChip({ link }: { link: AuthorLink }) {
  const [iconFailed, setIconFailed] = useState(false);
  const host = linkHost(link.url);
  const displayTitle = link.title.trim() || host || "相关链接";

  return (
    <a
      className="author-ext-link"
      href={link.url}
      target="_blank"
      rel="noopener noreferrer"
      title={displayTitle}
      aria-label={`${displayTitle}（在新标签页打开）`}
    >
      <span className="author-ext-link-icon" aria-hidden="true">
        {link.icon && !iconFailed ? (
          <img
            src={link.icon}
            alt=""
            width={16}
            height={16}
            loading="lazy"
            decoding="async"
            onError={() => setIconFailed(true)}
          />
        ) : (
          <Globe size={14} />
        )}
      </span>
      <span className="author-ext-link-title">{displayTitle}</span>
      <ExternalLink
        className="author-ext-link-arrow"
        size={12}
        aria-hidden="true"
      />
    </a>
  );
}
