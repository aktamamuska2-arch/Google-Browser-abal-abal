export type ChromeThemeMode = 'light' | 'dark';
export type ChromeColorTheme = 'classic' | 'sage' | 'lavender' | 'graphite' | 'terracotta' | 'sky';
export type SearchEngineId = 'google' | 'duckduckgo' | 'wikipedia';
export type TabGroupColor = 'grey' | 'blue' | 'red' | 'yellow' | 'green' | 'pink' | 'purple' | 'cyan';

export interface TabGroup {
  id: string;
  title: string;
  color: TabGroupColor;
  collapsed: boolean;
}

export interface BrowserTab {
  id: string;
  url: string;
  title: string;
  favicon: string;
  loading: boolean;
  pinned: boolean;
  muted: boolean;
  groupId: string | null;
  history: string[];
  historyIndex: number;
  reloadKey: number;
  readerMode: boolean;
  incognito: boolean;
  lastError?: string;
}

export interface ClosedTabRecord {
  url: string;
  title: string;
  favicon: string;
  closedAt: number;
}

export interface BookmarkItem {
  id: string;
  title: string;
  url: string;
  folder: 'bar' | 'other';
  createdAt: number;
}

export interface ShortcutItem {
  id: string;
  title: string;
  url: string;
}

export interface HistoryItem {
  id: string;
  title: string;
  url: string;
  domain: string;
  visitedAt: number;
}

export interface DownloadItem {
  id: string;
  filename: string;
  url: string;
  domain: string;
  sizeLabel: string;
  downloadedAt: number;
  status: 'complete' | 'downloading' | 'failed';
}

export interface BrowserExtensions {
  adblock: boolean;
  darkPages: boolean;
  autoReader: boolean;
}

export interface BrowserSettings {
  themeMode: ChromeThemeMode;
  colorTheme: ChromeColorTheme;
  showBookmarkBar: boolean;
  showHomeButton: boolean;
  showShortcuts: boolean;
  wallpaperUrl: string;
  defaultSearchEngine: SearchEngineId;
  zoomLevel: number;
}

export interface SearchResultItem {
  title: string;
  url: string;
  displayUrl: string;
  domain: string;
  snippet: string;
  source?: string;
  pubDate?: string;
  imageUrl?: string;
  thumbUrl?: string;
  width?: number;
  height?: number;
}

export interface WikipediaKnowledge {
  title: string;
  extract: string;
  url: string;
  thumbnail: string | null;
  lang: string;
}

export interface SearchResponse {
  query: string;
  type: 'all' | 'news' | 'images';
  results: SearchResultItem[];
  knowledge: WikipediaKnowledge | null;
  related?: string[];
  error?: string;
}

export interface ReaderData {
  url: string;
  domain: string;
  title: string;
  excerpt: string;
  heroImage: string | null;
  blocks: {tag: string; text: string}[];
}

export interface ThemeSwatch {
  id: ChromeColorTheme;
  label: string;
  primary: string;
  secondary: string;
}

export interface WallpaperOption {
  id: string;
  label: string;
  url: string;
}

export const CHROME_THEME_SWATCHES: ThemeSwatch[] = [
  {id: 'classic', label: 'Biru Klasik', primary: '#d3e3fd', secondary: '#0b57d0'},
  {id: 'sage', label: 'Hijau Sage', primary: '#d5e5d8', secondary: '#146c2e'},
  {id: 'lavender', label: 'Lavender', primary: '#e3d7f8', secondary: '#6236b3'},
  {id: 'graphite', label: 'Grafit', primary: '#dfe3e7', secondary: '#1a73e8'},
  {id: 'terracotta', label: 'Terracotta', primary: '#f7dcd1', secondary: '#a63d20'},
  {id: 'sky', label: 'Biru Langit', primary: '#cbeaf4', secondary: '#006684'},
];

export const CHROME_WALLPAPERS: WallpaperOption[] = [
  {id: 'none', label: 'Tanpa Latar', url: ''},
  {
    id: 'peaks',
    label: 'Pegunungan Pagi',
    url: '/src/assets/images/chrome_bg_peaks_1797752673852.jpg',
  },
  {
    id: 'waves',
    label: 'Gelombang Halus',
    url: '/src/assets/images/chrome_bg_waves_1797752673318.jpg',
  },
  {
    id: 'ocean',
    label: 'Pesisir Tenang',
    url: '/src/assets/images/chrome_bg_ocean_1797752672894.jpg',
  },
];

export const TAB_GROUP_COLORS: Record<TabGroupColor, {label: string; hex: string; bg: string}> = {
  grey: {label: 'Abu-abu', hex: '#5f6368', bg: 'rgba(95, 99, 104, 0.2)'},
  blue: {label: 'Biru', hex: '#1a73e8', bg: 'rgba(26, 115, 232, 0.2)'},
  red: {label: 'Merah', hex: '#d93025', bg: 'rgba(217, 48, 37, 0.2)'},
  yellow: {label: 'Kuning', hex: '#e37400', bg: 'rgba(227, 116, 0, 0.22)'},
  green: {label: 'Hijau', hex: '#188038', bg: 'rgba(24, 128, 56, 0.2)'},
  pink: {label: 'Merah muda', hex: '#d01884', bg: 'rgba(208, 24, 132, 0.2)'},
  purple: {label: 'Ungu', hex: '#9334e6', bg: 'rgba(147, 52, 230, 0.2)'},
  cyan: {label: 'Sian', hex: '#007b83', bg: 'rgba(0, 123, 131, 0.2)'},
};
