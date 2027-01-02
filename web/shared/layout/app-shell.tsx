"use client";
import { defineCopy, isLocale, languageKey, languages, loadLocale, preferredLocale, type Locale, uiText } from "../i18n/locale";
import { online } from "../../shared/demo";

import { IntentLink as Link } from "../ui/intent-link";
import { useParams, usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import { WorkspaceIcon as Icon } from "../ui/workspace-icon";


type WorkspaceState = { dark: boolean; toggleTheme: () => void; localTools: boolean; locale: Locale; hash: string; query: string; clearSearch: () => void; searchRequested: boolean; finishSearch: () => void };
const WorkspaceContext = createContext<WorkspaceState | null>(null);

export function useWorkspace() {
  const workspace = useContext(WorkspaceContext);
  if (!workspace) throw new Error("Workspace layout is missing");
  return workspace;
}

const copy = defineCopy({
  "zh-CN": {
    product: "AI 游戏资产工厂", home: "首页", projects: "项目",
    mcp: "MCP 接入", library: "资产库", search: "搜索项目或游戏…",
    language: "切换语言", workspace: "本地工作区", menu: "菜单", settings: "模型与 Agent",
    collapseSidebar: "收起侧边栏", expandSidebar: "展开侧边栏",
  },
  en: {
    product: "AI Game Asset Studio", home: "Home", projects: "Projects",
    mcp: "MCP Integration", library: "Asset library", search: "Search projects or games…",
    language: "Switch language", workspace: "Local workspace", menu: "Menu", settings: "Models and Agent",
    collapseSidebar: "Collapse sidebar", expandSidebar: "Expand sidebar",
  },
});

const sidebarKey = "pixelforge.sidebar";

function watchHash(update: () => void) {
  window.addEventListener("hashchange", update);
  window.addEventListener("popstate", update);
  return () => {
    window.removeEventListener("hashchange", update);
    window.removeEventListener("popstate", update);
  };
}

export function WorkspaceShell({ localTools, children }: { localTools: boolean; children: ReactNode }) {
  const currentPath = usePathname();
  const pathname = online ? currentPath.replace(/\/$/, "") || "/" : currentPath;
  const router = useRouter();
  const [locale, setLocale] = useState<Locale>("zh-CN");
  const [dark, setDark] = useState(true);
  const [preferencesReady, setPreferencesReady] = useState(false);
  useLayoutEffect(() => {
    if (!preferencesReady) return;
    const root = document.documentElement;
    delete root.dataset.pfLight;
    delete root.dataset.pfCompact;
  }, [preferencesReady]);
  function toggleTheme() {
    setDark(!dark);
    try { localStorage.setItem("pf:canvas-theme", dark ? "light" : "dark"); } catch {}
  }
  const themeLabel = dark ? uiText(locale, "切换到浅色", "Switch to light") : uiText(locale, "切换到深色", "Switch to dark");
  const languageRequest = useRef(0);
  const [languageError, setLanguageError] = useState(false);
  const [selection, setSelection] = useState<Locale>(locale);
  const [query, setQuery] = useState("");
  const [projectQuery, setProjectQuery] = useState("");
  const onProjects = pathname === "/studio";
  const searchValue = onProjects ? projectQuery : query;
  const updateSearch = onProjects ? setProjectQuery : setQuery;
  const [searchRequested, setSearchRequested] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const { projectId } = useParams<{ projectId?: string }>();
  const [preferredCollapsed, setPreferredCollapsed] = useState(false);
  const [expandedProject, setExpandedProject] = useState<string | null>(null);
  const sidebarCollapsed = projectId ? expandedProject !== projectId : preferredCollapsed;
  const search = useRef<HTMLInputElement>(null);
  const sidebar = useRef<HTMLElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const hash = useSyncExternalStore(watchHash, () => window.location.hash, () => "");
  const t = copy[locale];
  const searchLabel = onProjects ? (uiText(locale, "搜索项目…", "Search projects…")) : t.search;
  useEffect(() => {
    if (!onProjects) setProjectQuery("");
  }, [onProjects]);
  const sidebarAction = sidebarCollapsed ? t.expandSidebar : t.collapseSidebar;
  const projectDetail = Boolean(projectId);
  const current = onProjects || projectDetail ? "projects" : pathname === "/" ? "home" : null;

  // Manual expansion lasts for this visit, across all tabs of the same project.
  useEffect(() => {
    setExpandedProject(null);
    setMenuOpen(false);
  }, [projectId]);

  useEffect(() => {
    let saved: string | null = null;
    try {
      setDark(localStorage.getItem("pf:canvas-theme") !== "light");
      saved = localStorage.getItem(languageKey);
      setPreferredCollapsed(localStorage.getItem(sidebarKey) === "collapsed");
    } catch {}
    setPreferencesReady(true);
    void changeLocale(preferredLocale(saved, navigator.languages?.length ? navigator.languages : [navigator.language]), false);
    const shortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setMenuOpen(false);
        search.current?.focus();
      }
    };
    window.addEventListener("keydown", shortcut);
    return () => {
      languageRequest.current++;
      window.removeEventListener("keydown", shortcut);
    };
  }, []);

  useEffect(() => {
    document.documentElement.lang = locale;
    if (!online) document.title = "PixelForge · " + copy[locale].product;
  }, [locale]);

  useEffect(() => {
    if (!menuOpen) return;
    function dismiss(event: PointerEvent) {
      if (event.target instanceof Node && !sidebar.current?.contains(event.target)) setMenuOpen(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      setMenuOpen(false);
      if (sidebar.current?.contains(document.activeElement)) menuButton.current?.focus();
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [menuOpen]);

  async function changeLocale(next: string, remember = true) {
    if (!isLocale(next)) return;
    const request = ++languageRequest.current;
    setSelection(next);
    setLanguageError(false);
    try {
      await loadLocale(next);
    } catch {
      if (request !== languageRequest.current) return;
      const fallback = remember ? locale : "en";
      setSelection(fallback);
      setLocale(fallback);
      setLanguageError(true);
      return;
    }
    if (request !== languageRequest.current) return;
    setLocale(next);
    if (remember) {
      try { localStorage.setItem(languageKey, next); } catch {}
    }
  }

  function toggleSidebar() {
    if (projectId) {
      setExpandedProject(sidebarCollapsed ? projectId : null);
      return;
    }
    const next = !preferredCollapsed;
    setPreferredCollapsed(next);
    try { localStorage.setItem(sidebarKey, next ? "collapsed" : "expanded"); } catch {}
  }

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (onProjects) {
      search.current?.blur();
      document.getElementById("studio-projects-title")?.focus();
      return;
    }
    setSearchRequested(true);
    if (pathname !== "/") router.push("/");
  }

  const github = <a className="pf-github" href="https://github.com/linyshdhhcb/PixelForge" target="_blank" rel="noopener noreferrer"
    title="PixelForge · GitHub" aria-label={uiText(locale, "在新标签页打开 PixelForge GitHub 仓库", "Open PixelForge on GitHub in a new tab")}>
    <Icon name="github" />
  </a>;

  return (
    <WorkspaceContext.Provider value={{ dark, toggleTheme, localTools, locale, hash, query: searchValue, clearSearch: () => updateSearch(""), searchRequested, finishSearch: () => setSearchRequested(false) }}>
      <div className="pf-shell" data-theme={dark ? "dark" : "light"} data-sidebar-collapsed={sidebarCollapsed}>
        <aside className="pf-sidebar" ref={sidebar}>
          <div className="pf-sidebar-top">
            <Link className="pf-brand" href="/" aria-label="PixelForge" onNavigate={() => setMenuOpen(false)}>
              <img width={48} height={48} src="/home/mark.svg" alt="" />
              <span><strong>PixelForge<Icon name="sparkle" /></strong><small>{t.product}</small></span>
            </Link>
            <button type="button" className="pf-sidebar-toggle" aria-controls="workspace-navigation"
              aria-expanded={!sidebarCollapsed} aria-label={sidebarAction} title={sidebarAction} onClick={toggleSidebar}>
              <Icon name={sidebarCollapsed ? "sidebar-expand" : "sidebar-collapse"} />
            </button>
          </div>
          {github}
          <button ref={menuButton} type="button" className="pf-mobile-menu" aria-controls="workspace-navigation"
            aria-expanded={menuOpen} onClick={() => setMenuOpen(open => !open)}>
            <Icon name={menuOpen ? "close" : "menu"} />{t.menu}
          </button>
          <nav id="workspace-navigation" className="pf-navigation" data-open={menuOpen} aria-label={t.workspace}>
            <Link href="/" onNavigate={() => setMenuOpen(false)} title={sidebarCollapsed ? t.home : undefined}
              aria-current={current === "home" ? "page" : undefined}><Icon name="home" /><span>{t.home}</span></Link>
            <Link href="/studio" onNavigate={() => setMenuOpen(false)} title={sidebarCollapsed ? t.projects : undefined}
              aria-current={current === "projects" ? "page" : undefined}>
              <Icon name="folder" /><span>{t.projects}</span>
            </Link>
            <Link href="/library" onNavigate={() => setMenuOpen(false)} title={sidebarCollapsed ? t.library : undefined}
              aria-current={pathname === "/library" ? "page" : pathname.startsWith("/library/") ? "location" : undefined}>
              <Icon name="grid" /><span>{t.library}</span>
            </Link>
            <Link href="/integrations" onNavigate={() => setMenuOpen(false)} title={sidebarCollapsed ? t.mcp : undefined}
              aria-current={pathname === "/integrations" ? "page" : undefined}>
              <Icon name="link" /><span>{t.mcp}</span>
            </Link>
            <Link href="/settings" onNavigate={() => setMenuOpen(false)} title={sidebarCollapsed ? t.settings : undefined}
              aria-current={pathname === "/settings" ? "page" : undefined}>
              <Icon name="settings" /><span>{t.settings}</span>
            </Link>
          </nav>
          <div className="pf-sidebar-art" aria-hidden="true" />
        </aside>
        <div className="pf-page">
          <header className="pf-toolbar" data-project-detail={projectDetail || undefined}>
            {projectDetail && <div id="workspace-project-location" className="pf-project-location" />}
            <form className="pf-search" onSubmit={submitSearch} role="search">
              <Icon name="search" />
              <input ref={search} type="search" name="search" autoComplete="off" aria-label={searchLabel} value={searchValue}
                onKeyDown={event => {
                  if (event.key === "Escape" && !event.nativeEvent.isComposing && !searchValue) event.currentTarget.blur();
                }}
                onChange={event => updateSearch(event.target.value)} placeholder={searchLabel} />
              <kbd aria-hidden="true">Ctrl K</kbd>
            </form>
            <div className="pf-toolbar-end">
              <span className="pf-workspace"><Icon name="folder" />{online ? (uiText(locale, "在线体验版", "Online demo")) : t.workspace}</span>
              <button type="button" className="pf-theme" title={themeLabel} aria-label={themeLabel} onClick={toggleTheme}>
                <Icon name="palette" /><span>{dark ? uiText(locale, "浅色", "Light") : uiText(locale, "深色", "Dark")}</span>
              </button>
              <div className="pf-languages">
                <span aria-hidden="true" lang={selection}>{languages[selection]}</span>
                <span aria-hidden="true" className="pf-language-short">{selection === "zh-CN" ? "中文" : selection.toUpperCase()}</span>
                <Icon name="chevron-down" />
                <select className="pf-language-select" aria-label={t.language} title={t.language}
                  value={selection} aria-busy={selection !== locale} onChange={event => void changeLocale(event.target.value)}>
                  {Object.entries(languages).map(([tag, name]) =>
                    <option key={tag} value={tag} lang={tag}>{name}</option>)}
                </select>
                {languageError && <span className="pf-language-error" role="alert">
                  {uiText(locale, "语言包加载失败，请重试。", "Could not load this language. Try again.")}
                </span>}
              </div>
              {github}
            </div>
          </header>
          {children}
        </div>
      </div>
    </WorkspaceContext.Provider>
  );
}
