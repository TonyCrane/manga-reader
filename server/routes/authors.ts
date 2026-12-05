import crypto from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { canRead, requireAdmin } from "../auth/access";
import { mangaIdSchema } from "../library/assets";
import {
  authorDetail,
  authorList,
  saveAuthorProfile,
  type AuthorCoverOrder,
  type AuthorLink,
} from "../library/authors";
import { db } from "../library/database";
import {
  normalizeExternalUrl,
  parseLinkMetadata,
} from "../library/linkMetadata";

export const authorRoutes = Router();

const iconDataUriSchema = z
  .string()
  .max(48000, "图标数据过大")
  .regex(
    /^data:image\/(webp|png|jpeg|gif|x-icon|vnd\.microsoft\.icon);base64,[A-Za-z0-9+/=]+$/,
    "无效的图标格式",
  );

const linkInputSchema = z.object({
  id: z.string().trim().min(1).max(64).optional(),
  url: z
    .string()
    .trim()
    .min(1, "请输入链接地址")
    .max(2000, "链接地址过长")
    .transform((raw, ctx) => {
      try {
        return normalizeExternalUrl(raw).href;
      } catch (error) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: (error as Error).message,
        });
        return z.NEVER;
      }
    }),
  title: z.string().trim().min(1, "请填写链接标题").max(200, "链接标题过长"),
  icon: iconDataUriSchema.nullable().optional(),
});

const authorPatchSchema = z.object({
  aliases: z
    .array(z.string().trim().min(1, "别名不能为空").max(100, "别名过长"))
    .max(30, "最多添加 30 个别名")
    .optional(),
  links: z.array(linkInputSchema).max(100, "最多添加 100 个链接").optional(),
  coverMangaId: mangaIdSchema.nullable().optional(),
});

function userCoverPrefs(user: {
  authorCoverOrder?: AuthorCoverOrder;
  titleLanguage?: "ja" | "zh";
}) {
  return {
    coverOrder: (user.authorCoverOrder || "updated") as AuthorCoverOrder,
    titleLanguage: (user.titleLanguage || "ja") as "ja" | "zh",
  };
}

authorRoutes.post("/authors/parse-link", requireAdmin, async (req, res) => {
  const { url, refreshIcon } = z
    .object({
      url: z.string().trim().min(1, "请输入链接地址").max(2000, "链接地址过长"),
      refreshIcon: z.boolean().optional(),
    })
    .parse(req.body);
  const metadata = await parseLinkMetadata(url, { refreshIcon });
  res.json(metadata);
});

authorRoutes.get("/authors", (_req, res) => {
  const { coverOrder, titleLanguage } = userCoverPrefs(res.locals.user);
  res.json(authorList(res.locals.user.id, coverOrder, titleLanguage));
});

authorRoutes.get("/authors/:name", (req, res) => {
  const name = String(req.params.name).trim();
  const { coverOrder, titleLanguage } = userCoverPrefs(res.locals.user);
  const author = authorDetail(
    res.locals.user.id,
    name,
    coverOrder,
    titleLanguage,
  );
  if (!author) {
    res.status(404).json({ error: "作者不存在或无权访问" });
    return;
  }
  res.json(author);
});

authorRoutes.patch("/authors/:name", requireAdmin, (req, res) => {
  const name = String(req.params.name).trim();
  const { coverOrder, titleLanguage } = userCoverPrefs(res.locals.user);
  const current = authorDetail(
    res.locals.user.id,
    name,
    coverOrder,
    titleLanguage,
  );
  if (!current) {
    res.status(404).json({ error: "作者不存在或无权访问" });
    return;
  }
  const input = authorPatchSchema.parse(req.body);

  let nextCoverMangaId: string | null;
  if (input.coverMangaId === undefined) {
    const existing = db
      .prepare("SELECT cover_manga_id FROM author_profiles WHERE name=?")
      .get(name) as { cover_manga_id: string | null } | undefined;
    nextCoverMangaId = existing?.cover_manga_id || null;
  } else if (input.coverMangaId === null) {
    nextCoverMangaId = null;
  } else {
    if (
      !canRead(res.locals.user.id, input.coverMangaId) ||
      !current.manga.some((item) => item.id === input.coverMangaId)
    ) {
      res.status(400).json({ error: "请选择该作者可见的作品作为封面" });
      return;
    }
    nextCoverMangaId = input.coverMangaId;
  }

  const nextAliases =
    input.aliases === undefined ? current.aliases : input.aliases;
  const nextLinks: AuthorLink[] =
    input.links === undefined
      ? current.links
      : input.links.map((item) => ({
          id: item.id || crypto.randomUUID(),
          url: item.url,
          title: item.title,
          icon: item.icon ?? null,
        }));

  saveAuthorProfile(name, nextAliases, nextLinks, nextCoverMangaId);
  res.json(authorDetail(res.locals.user.id, name, coverOrder, titleLanguage));
});
