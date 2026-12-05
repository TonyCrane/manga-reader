export type AppTheme = "light" | "dark";

export function normalizeTheme(value: string | null | undefined): AppTheme {
  return value === "dark" ? "dark" : "light";
}

export function themeColor(theme: AppTheme) {
  return theme === "dark" ? "#11141b" : "#f8f9fc";
}

export function setThemeColorMeta(color: string) {
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", color);
}

export function applyTheme(theme: AppTheme) {
  document.documentElement.dataset.theme = theme;
  setThemeColorMeta(themeColor(theme));
}

export function restoreCurrentThemeColor() {
  const current = normalizeTheme(document.documentElement.dataset.theme);
  setThemeColorMeta(themeColor(current));
}
