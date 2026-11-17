/**
 * Facebook Page Detail Scraper & Parser
 *
 * Primary Strategy (Strategy P): Left-hand "Details / Contact info" Panel Parser.
 * Reads the main Page profile URL only (no About tab navigation).
 *
 * Fallback Strategy: Embedded Relay hydration JSON scripts (Strategy C).
 */

import {
  unwrapFacebookOutboundUrl,
} from './facebookScraper';
import {
  namesMatch,
} from './domUtils';
import {
  extractInstagram,
  extractLinkedIn,
  extractWhatsApp,
  isAnySocialProfile,
  isSocialSharingOrExcluded,
} from '@/lib/url';

export const FB_DEBUG = true;

// Constant: Keep false to only scrape the main Page URL (no About tab navigation)
export const FB_ENABLE_ABOUT_FALLBACK = false;

// Constant: Append region to street address if region token not already present
export const FB_APPEND_REGION_TO_ADDRESS = false;

// ── Generic Names to Reject (Bug 1) ─────────────────────────────────────────

export const GENERIC_FB_NAMES = new Set([
  'facebook',
  'facebook business page',
  'facebook page',
  'chats',
  'chat',
  'messenger',
  'notifications',
  'notification',
  'home',
  'menu',
  'watch',
  'marketplace',
  'search results',
  'log in',
  'login',
  'log into facebook',
  'sign up',
  'create',
  'stories',
  'friends',
  'groups',
  'gaming',
  'settings',
  'privacy',
  'help',
  'page',
  'pages',
  'posts',
  'about',
  'photos',
  'videos',
  'reels',
  'all',
  'details',
  'intro',
  'highlights',
  'contact info',
  'services',
  'links',
  'featured',
  'more',
]);

export function stripFbTitleNoise(s: string): string {
  let t = (s || '').replace(/\s+/g, ' ').trim();
  t = t.replace(/^\(\d+\+?\)\s*/, ''); // "(3) " notification counter
  let prev = '';
  while (prev !== t) { // repeat: "Name - Home | Facebook"
    prev = t;
    t = t
      .replace(
        /\s*[|\-\u2013\u2014\u00B7]\s*(?:Facebook|Home|About|Posts|Photos|Videos|Reels|Reviews|Services)\s*$/i,
        ''
      )
      .trim();
  }
  return t;
}

export function isGenericFbName(raw: string): boolean {
  const t = stripFbTitleNoise(raw).toLowerCase();
  return !t || GENERIC_FB_NAMES.has(t) || t.length < 2;
}

export function cleanPageName(raw: string): string {
  const stripped = stripFbTitleNoise(raw);
  return isGenericFbName(stripped) ? '' : stripped;
}

// ── Types ───────────────────────────────────────────────────────────────────

export interface PanelRow {
  sectionTitle: string;
  text: string;
  href?: string;
  isButtonOnly: boolean;
  iconSig?: string;
  lat?: number;
  lng?: number;
  nameFallback?: string;
  mapText?: string;
}

export interface PanelSection {
  title: string;
  list: HTMLElement;
  rows: PanelRow[];
}

export interface NameCandidate {
  source: 'h1' | 'og:title' | 'json' | 'title' | 'aria';
  value: string;
}

export interface FbDetailSignals {
  url: string;
  title: string;
  nameCandidates?: NameCandidate[];
  nameHint?: string;
  category?: string;
  metas: Record<string, string>;
  anchors: { href: string; text: string; ariaLabel?: string }[];
  rows: { value: string; label: string; href?: string }[];
  panelSections?: { title: string; rowCount: number }[];
  panelRows?: PanelRow[];
  panelFound?: boolean;
  emptyPanel?: boolean;
  jsonBlobs: unknown[];
  aboutHref?: string;
  blocked?: 'login' | 'checkpoint' | 'rate_limit' | 'unavailable';
  scopedText?: string;
}

export interface FbDetailResult {
  ok: boolean;
  panelFound?: boolean;
  emptyPanel?: boolean;
  lead?: {
    name: string;
    phone: string;
    email: string;
    website: string;
    address?: string;
    whatsapp?: string;
    instagram?: string;
    linkedin?: string;
    region?: string;
    lat?: number;
    lng?: number;
    phoneE164?: string;
  };
  pageId?: string;
  category?: string;
  aboutHref?: string;
  stagesRead?: ('home' | 'about')[];
  debug?: {
    strategiesUsed?: Record<string, string>;
    jsonMatchedCount?: number;
    jsonPaths?: string[];
    panelSections?: { title: string; rowCount: number }[];
    panelRowsCount?: number;
    addressConfidence?: string;
    region?: string;
    lat?: number;
    lng?: number;
    phoneE164?: string;
    addressCandidatesTried?: {
      source: string;
      value: string;
      passed: boolean;
      reason?: string;
    }[];
    [key: string]: unknown;
  };
  reason?:
    | 'login'
    | 'checkpoint'
    | 'rate_limit'
    | 'unavailable'
    | 'navigation_failed'
    | 'no_content_script'
    | 'timeout'
    | 'panel_not_found'
    | 'name_not_found'
    | string;
}

// ── Boosters / Patterns for Content Validation ──────────────────────────────

export const COUNTER_WORDS_REGEX =
  /\b(?:followers?|likes?|following|talking about|people|reviews?|joined|stars?|rating|posts?)\b/i;
export const COUNTER_LINE_REGEX =
  /^\s*[\d.,]+\s*[kKmM]?\s+(?:followers?|likes?|following|talking about|reviews?|posts?)\b/i;
export const COUNTER_WORDS_BN_REGEX = /(?:অনুসারী|লাইক|রিভিউ|যুক্ত|রেটিং)/;

// Section 5.4: Items that must NEVER be treated as phone or address
export const RATING_ROW_REGEX =
  /\b\d+%\s*recommend|not yet rated|\(\s*\d+\s*reviews?\s*\)|\b\d+(?:\.\d+)?\s*stars?\b/i;
export const PRICE_ROW_REGEX = /^[£$€৳¥]{1,4}$/;
export const HOURS_ROW_REGEX =
  /^(?:always open|open now|closed now|closed|opens? (?:at|soon)|closes?)/i;
export const HOURS_TIME_REGEX = /\b\d{1,2}[:.]\d{2}\s?(?:am|pm)?\b/i;
export const PROFILE_STYLE_REGEX =
  /^(?:lives in\b|from\b|works at\b|studied\b)/i;
export const DATE_ROW_REGEX = /^\d{4}\b|\b(?:19|20)\d{2}\s+(?:0[1-9]|1[0-2])\d{2}\b/;
export const STRICT_DATE_REGEX = /^\d{4}[-/. ]\d{1,2}[-/. ]\d{1,2}$/;

// ── Pure URL Variants Generator ─────────────────────────────────────────────

export function buildFbDetailUrls(pageUrl: string): string[] {
  if (!pageUrl) return [];
  try {
    let target = pageUrl.trim();
    if (target.startsWith('/')) {
      target = 'https://www.facebook.com' + target;
    }
    if (!/^https?:\/\//i.test(target)) {
      target = 'https://' + target;
    }

    const parsed = new URL(target);
    const baseHost = `${parsed.protocol}//${parsed.host}`;

    if (parsed.pathname === '/profile.php') {
      const id = parsed.searchParams.get('id');
      if (!id) return [`${baseHost}/profile.php`];
      return [
        `${baseHost}/profile.php?id=${id}`,
        `${baseHost}/profile.php?id=${id}&sk=about`,
        `${baseHost}/profile.php?id=${id}&sk=about_contact_and_basic_info`,
      ];
    }

    // Clean pathname
    let cleanPath = parsed.pathname.replace(/\/+$/, '');
    cleanPath = cleanPath
      .replace(/\/about_contact_and_basic_info$/i, '')
      .replace(/\/about$/i, '');

    if (!cleanPath) cleanPath = '';

    if (
      cleanPath.startsWith('/people/') ||
      cleanPath.startsWith('/pages/') ||
      cleanPath.startsWith('/p/')
    ) {
      return [
        `${baseHost}${cleanPath}`,
        `${baseHost}${cleanPath}?sk=about`,
        `${baseHost}${cleanPath}?sk=about_contact_and_basic_info`,
      ];
    }

    return [
      `${baseHost}${cleanPath}`,
      `${baseHost}${cleanPath}/about`,
      `${baseHost}${cleanPath}/about_contact_and_basic_info`,
    ];
  } catch {
    return [pageUrl];
  }
}

// ── Pure Validators & Normalizers ───────────────────────────────────────────

export function validatePhone(raw: string, adjacentText = ''): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();

  // Reject ratings, prices, hours, profile lines, dates
  if (
    RATING_ROW_REGEX.test(trimmed) ||
    PRICE_ROW_REGEX.test(trimmed) ||
    HOURS_ROW_REGEX.test(trimmed) ||
    HOURS_TIME_REGEX.test(trimmed) ||
    PROFILE_STYLE_REGEX.test(trimmed) ||
    DATE_ROW_REGEX.test(trimmed)
  ) {
    return null;
  }

  // Reject if raw or adjacent text contains follower/like/rating counters
  if (
    COUNTER_WORDS_REGEX.test(trimmed) ||
    COUNTER_WORDS_BN_REGEX.test(trimmed) ||
    COUNTER_WORDS_REGEX.test(adjacentText) ||
    COUNTER_WORDS_BN_REGEX.test(adjacentText)
  ) {
    return null;
  }

  const digits = trimmed.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) return null;

  // Reject all-same digits (e.g. 000000000, 11111111111)
  if (/^(\d)\1+$/.test(digits)) return null;

  // Must have phone-like character structure: digits, optional +, spaces, dashes, parentheses
  if (!/^[+]?[\d\s().-]{7,25}$/.test(trimmed)) {
    return null;
  }

  return trimmed;
}

export function validateEmail(raw: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().toLowerCase();

  if (!/^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(trimmed)) {
    return null;
  }

  if (trimmed.length < 5 || trimmed.length > 80) return null;

  if (/\.(?:png|jpe?g|webp|svg|gif|js|css)$/i.test(trimmed)) return null;
  if (trimmed.includes('@2x')) return null;

  const [localPart, domain] = trimmed.split('@');
  if (!domain || !localPart) return null;

  const rejectedDomains = [
    'sentry.io',
    'example.com',
    'example.org',
    'facebook.com',
    'fb.com',
    'facebookmail.com',
    'fbcdn.net',
  ];
  if (rejectedDomains.some((d) => domain === d || domain.endsWith('.' + d))) {
    return null;
  }

  const rejectedLocal = ['noreply', 'no-reply', 'sentry', 'donotreply'];
  if (rejectedLocal.includes(localPart)) {
    return null;
  }

  return trimmed;
}

export function validateWebsite(raw: string): string | null {
  if (!raw) return null;
  const unwrapped = unwrapFacebookOutboundUrl(raw);
  if (!unwrapped) return null;

  try {
    let target = unwrapped.trim();
    if (target.startsWith('//')) {
      target = 'https:' + target;
    }
    if (!/^https?:\/\//i.test(target)) {
      return null;
    }

    const parsed = new URL(target);
    const host = parsed.hostname.toLowerCase();

    // If host is l.facebook.com or lm.facebook.com (unwrappable wrapper returned as-is), reject
    if (host.includes('facebook.com') || host.includes('fb.com')) {
      return null;
    }

    // Exclude maps domains: Google Maps, Bing Maps, MSN
    const excludedHosts = [
      'bing.com',
      'maps.bing.com',
      'msn.com',
      'google.com',
      'maps.google.com',
      'goo.gl',
    ];
    if (excludedHosts.some((h) => host === h || host.endsWith('.' + h))) {
      return null;
    }

    if (isAnySocialProfile(unwrapped) || isSocialSharingOrExcluded(unwrapped)) {
      return null;
    }

    // Strip fbclid, utm_*, __tn__, ref, mibextid, _rdr
    const cleanParams = new URLSearchParams();
    parsed.searchParams.forEach((val, key) => {
      const lower = key.toLowerCase();
      if (
        !lower.startsWith('utm_') &&
        lower !== 'fbclid' &&
        lower !== '__tn__' &&
        lower !== 'ref' &&
        lower !== 'mibextid' &&
        lower !== '_rdr'
      ) {
        cleanParams.append(key, val);
      }
    });

    const searchStr = cleanParams.toString();
    parsed.search = searchStr ? `?${searchStr}` : '';
    parsed.hostname = host;

    let path = parsed.pathname;
    if (path.length > 1 && path.endsWith('/')) {
      path = path.slice(0, -1);
    }
    parsed.pathname = path;

    return parsed.toString().replace(/\/+$/, '');
  } catch {
    return null;
  }
}

// Section 7.1: Validator for labelled address rows (from map link or pin icon)
export function validateStreetAddress(raw: string): string | null {
  const t = (raw || '')
    .replace(/^(?:address|location|located in|ঠিকানা)\s*:?\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (t.length < 4 || t.length > 300) return null;
  if (!/\p{L}/u.test(t)) return null; // must contain a letter
  if (validateEmail(t)) return null;
  if (/^https?:\/\//i.test(t)) return null;
  if (/^[+\d\s().-]{7,25}$/.test(t)) return null; // pure phone-like
  if (
    COUNTER_LINE_REGEX.test(t) ||
    RATING_ROW_REGEX.test(t) ||
    PRICE_ROW_REGEX.test(t) ||
    HOURS_ROW_REGEX.test(t)
  ) {
    return null;
  }
  return t;
}

// Section 7.1: Narrowed validator for unlabelled text / JSON fallback
export function validateAddress(raw: string, category = ''): string | null {
  if (!raw) return null;
  const trimmed = raw
    .replace(/^address:?\s*/i, '')
    .replace(/^ঠিকানা:?\s*/i, '')
    .replace(/^located in:?\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (trimmed.length < 6 || trimmed.length > 300) return null;

  // Reject if it matches rating, price, hours, profile-style lines, or strict full date
  if (
    RATING_ROW_REGEX.test(trimmed) ||
    PRICE_ROW_REGEX.test(trimmed) ||
    HOURS_ROW_REGEX.test(trimmed) ||
    PROFILE_STYLE_REGEX.test(trimmed) ||
    STRICT_DATE_REGEX.test(trimmed)
  ) {
    return null;
  }

  // Must contain letters
  if (!/\p{L}/u.test(trimmed)) {
    return null;
  }

  // Reject if it equals category
  if (category && trimmed.toLowerCase() === category.toLowerCase()) return null;

  // Reject only when whole string is a counter line
  if (COUNTER_LINE_REGEX.test(trimmed)) {
    return null;
  }

  // Reject if it's a phone or email or URL
  if (validatePhone(trimmed) || validateEmail(trimmed) || validateWebsite(trimmed)) {
    return null;
  }

  return trimmed;
}

// Section 7.2: Map-link parser for Bing Maps and Google Maps
export function parseMapLink(
  href: string
): { text?: string; lat?: number; lng?: number } {
  try {
    const raw = href.startsWith('//') ? 'https:' + href : href;
    const u = new URL(raw);
    const host = u.hostname.toLowerCase();
    const isBing = host.endsWith('bing.com') && u.pathname.startsWith('/maps');
    const isGoogle =
      /(^|\.)google\.[a-z.]+$/.test(host) &&
      (u.pathname.startsWith('/maps') || host.startsWith('maps.'));
    if (!isBing && !isGoogle) return {};
    const coordRe =
      /^\s*(-?\d{1,3}(?:\.\d+)?)\s*[,;]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/;
    const out: { text?: string; lat?: number; lng?: number } = {};
    const where1 = u.searchParams.get('where1') || '';
    const m = where1.match(coordRe);
    if (m) {
      out.lat = +m[1];
      out.lng = +m[2];
    }
    const nameParam = u.searchParams.get('name') || '';
    const q = u.searchParams.get('q') || u.searchParams.get('query') || '';
    out.text = [nameParam, m ? '' : where1, q]
      .map((s) => s.trim())
      .find((s) => s && !coordRe.test(s));
    return out;
  } catch {
    return {};
  }
}

// ── SVG Icon Path Signature Decoder ─────────────────────────────────────────

export function extractIconSig(src: string): string | undefined {
  if (!src) return undefined;
  try {
    let decoded = '';
    if (src.includes(';base64,')) {
      const b64 = src.split(';base64,')[1];
      decoded =
        typeof atob === 'function'
          ? atob(b64)
          : ((globalThis as any).Buffer?.from(b64, 'base64').toString('utf-8') || '');
    } else {
      decoded = decodeURIComponent(src);
    }
    const match =
      decoded.match(/<path[^>]*\bd=["']([^"']+)["']/i) ||
      decoded.match(/\bd=["']([^"']+)["']/i);
    if (match && match[1]) {
      return match[1].slice(0, 24);
    }
  } catch {
    // ignore
  }
  return undefined;
}

// ── Bangladesh / International Phone & WhatsApp Helpers ─────────────────────

export function normalizeBDDigits(digits: string): string {
  const d = digits.replace(/\D/g, '');
  if (d.startsWith('880') && d.length === 13) {
    return '0' + d.slice(3);
  }
  return d;
}

export function formatWhatsAppLink(phoneStr: string): string {
  const valid = validatePhone(phoneStr);
  if (!valid) return '';

  const digits = valid.replace(/\D/g, '');
  if (digits.startsWith('880')) {
    return `https://wa.me/${digits}`;
  }
  if (digits.startsWith('01') && digits.length === 11) {
    return `https://wa.me/880${digits.slice(1)}`;
  }
  if (digits.length >= 7) {
    return `https://wa.me/${digits}`;
  }
  return '';
}

export function cleanSocialUrl(rawUrl: string): string {
  if (!rawUrl) return '';
  try {
    const u = new URL(rawUrl.startsWith('//') ? 'https:' + rawUrl : rawUrl);
    const cleanParams = new URLSearchParams();
    u.searchParams.forEach((val, key) => {
      const lower = key.toLowerCase();
      if (
        !lower.startsWith('utm_') &&
        lower !== 'fbclid' &&
        lower !== '__tn__' &&
        lower !== 'ref' &&
        lower !== 'mibextid' &&
        lower !== '_rdr'
      ) {
        cleanParams.append(key, val);
      }
    });
    u.search = cleanParams.toString() ? `?${cleanParams.toString()}` : '';
    return u.toString().replace(/\/+$/, '');
  } catch {
    return rawUrl;
  }
}

// ── Section 6.3: Pick Page Name from Candidates ─────────────────────────────

export function pickName(
  cands: NameCandidate[] = [],
  nameHint?: string
): string {
  const clean = cands
    .map((c) => ({ ...c, value: stripFbTitleNoise(c.value) }))
    .filter((c) => !isGenericFbName(c.value));

  // 1) agreement with the search-card hint wins
  if (nameHint && !isGenericFbName(nameHint)) {
    const agree = clean.find((c) => namesMatch(c.value, nameHint));
    if (agree) return agree.value;
  }
  // 2) priority order
  for (const src of ['h1', 'og:title', 'json', 'aria', 'title'] as const) {
    const hit = clean.find((c) => c.source === src);
    if (hit) return hit.value;
  }
  // 3) hint
  if (nameHint && !isGenericFbName(nameHint)) return nameHint;
  return '';
}

// ── Strategy P: Locate & Extract Left Panel Sections ────────────────────────

export function extractPanelRows(
  list: HTMLElement,
  sectionTitle: string
): PanelRow[] {
  const allListitems = Array.from(
    list.querySelectorAll<HTMLElement>('[role="listitem"]')
  );
  // Pick only listitems whose direct parent list is this list (skips nested lists like Specialities)
  const directListitems = allListitems.filter((li) => {
    let cur = li.parentElement;
    while (cur && cur !== list) {
      if (cur.getAttribute('role') === 'list') return false;
      cur = cur.parentElement;
    }
    return true;
  });

  const rows: PanelRow[] = [];

  for (const li of directListitems) {
    const rowContainer = li.closest('[role="list"] > div') || li.parentElement || li;

    // Extract icon sig
    const img =
      rowContainer.querySelector<HTMLImageElement>(
        'img[aria-hidden="true"], img[src^="data:image/svg+xml"]'
      ) || li.querySelector<HTMLImageElement>('img');
    const iconSig = img
      ? extractIconSig(img.getAttribute('src') || img.src || '')
      : undefined;

    // Extract text: strip nested <object> noise
    let text: string;
    if (typeof (li as any).cloneNode === 'function') {
      const clone = li.cloneNode(true) as HTMLElement;
      if (typeof clone.querySelectorAll === 'function') {
        clone.querySelectorAll('object').forEach((o) => o.remove());
      }
      text = (clone.textContent || '').replace(/\s+/g, ' ').trim();
    } else {
      text = (li.textContent || '').replace(/\s+/g, ' ').trim();
    }

    // Extract href from first anchor
    const a = li.querySelector<HTMLAnchorElement>('a[href]');
    const rawHrefAttr = a?.getAttribute('href') || a?.href || undefined;
    const rawHref = rawHrefAttr ? rawHrefAttr.replace(/&amp;/g, '&') : undefined;

    // Check if Messenger row: role="button" with no href
    const isButtonOnly = !rawHref && !!li.querySelector('[role="button"]');

    // Parse lat/lng and mapText from map link
    let lat: number | undefined;
    let lng: number | undefined;
    let mapText: string | undefined;

    if (rawHref && (rawHref.includes('bing.com') || rawHref.includes('google.'))) {
      const parsedMap = parseMapLink(rawHref);
      lat = parsedMap.lat;
      lng = parsedMap.lng;
      mapText = parsedMap.text;
    }

    rows.push({
      sectionTitle,
      text,
      href: rawHref,
      isButtonOnly,
      iconSig,
      lat,
      lng,
      mapText,
      nameFallback: mapText,
    });
  }

  return rows;
}

export function findPanelSections(
  root: Document | HTMLElement = document
): PanelSection[] {
  const main: any =
    root.querySelector?.('[role="main"]') ??
    ((root as any).body ? (root as any).body : root);
  if (!main || typeof main.querySelectorAll !== 'function') return [];

  const lists = Array.from(
    main.querySelectorAll('[role="list"][aria-labelledby]')
  ) as HTMLElement[];
  const sections: PanelSection[] = [];

  for (const list of lists) {
    if (
      list.closest?.(
        '[role="article"], [role="feed"], [role="banner"], [role="navigation"]'
      )
    ) {
      continue;
    }

    const labelledBy = list.getAttribute('aria-labelledby');
    if (!labelledBy) continue;

    let headingEl: HTMLElement | null = null;
    if (typeof (root as any).getElementById === 'function') {
      headingEl = (root as Document).getElementById(labelledBy);
    }
    if (!headingEl && typeof main.querySelector === 'function') {
      headingEl = main.querySelector(`[id="${labelledBy}"]`);
    }
    // Skip nested lists
    if (list.parentElement?.closest?.('[role="list"][aria-labelledby]')) {
      continue;
    }

    const rawTitle = (headingEl?.textContent || 'Contact info')
      .trim()
      .replace(/\s+/g, ' ');

    // Ignore sections that are not business contact details
    if (
      /^(?:highlights|photos|posts|reels|featured|personal details)\b/i.test(
        rawTitle
      )
    ) {
      continue;
    }

    const rows = extractPanelRows(list, rawTitle);

    // Skip section if all rows are photo or story links
    const isPhotoOnly =
      rows.length > 0 &&
      rows.every(
        (r) =>
          r.href &&
          (r.href.includes('/photo') ||
            r.href.includes('/stories') ||
            r.href.includes('sk=photos'))
      );
    if (isPhotoOnly) continue;

    sections.push({ title: rawTitle, list, rows });
  }

  // Fallback if no [role=list][aria-labelledby] found: find h2 elements in main outside feed
  if (sections.length === 0) {
    const h2s = Array.from(main.querySelectorAll('h2')) as HTMLElement[];
    for (const h2 of h2s) {
      if (
        h2.closest?.(
          '[role="article"], [role="feed"], [role="banner"], [role="navigation"]'
        )
      ) {
        continue;
      }
      const rawTitle = (h2.textContent || '').trim().replace(/\s+/g, ' ');
      if (
        /^(?:highlights|photos|posts|reels|featured|personal details)\b/i.test(
          rawTitle
        )
      ) {
        continue;
      }

      let next: Element | null = h2.nextElementSibling;
      while (
        next &&
        next.getAttribute?.('role') !== 'list' &&
        !next.querySelector?.('[role="list"]')
      ) {
        next = next.nextElementSibling;
      }
      const listEl =
        next?.getAttribute?.('role') === 'list'
          ? (next as HTMLElement)
          : next?.querySelector?.<HTMLElement>('[role="list"]');
      if (listEl) {
        const rows = extractPanelRows(listEl, rawTitle);
        if (rows.length > 0) {
          sections.push({ title: rawTitle, list: listEl, rows });
        }
      }
    }
  }

  return sections;
}

// ── Pure JSON Walker (Strategy C Fallback) ───────────────────────────────────

interface JsonExtractResult {
  phone?: string;
  email?: string;
  website?: string;
  address?: string;
  pageId?: string;
  category?: string;
  paths: string[];
}

export function extractFromJsonBlobs(blobs: unknown[]): JsonExtractResult {
  const result: JsonExtractResult = { paths: [] };
  let visitedNodes = 0;
  const MAX_NODES = 200000;

  function walk(node: unknown, path: string) {
    if (!node || visitedNodes++ > MAX_NODES) return;
    if (typeof node !== 'object') return;

    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) {
        walk(node[i], `${path}[${i}]`);
      }
      return;
    }

    const obj = node as Record<string, unknown>;

    const fieldType = String(obj.field_type || obj.type || '').toUpperCase();
    if (fieldType) {
      if (
        (fieldType === 'PHONE' || fieldType === 'MOBILE_PHONE') &&
        !result.phone
      ) {
        const val = String(
          obj.text || obj.value || obj.phone_number || obj.uri || ''
        );
        const valid = validatePhone(val);
        if (valid) {
          result.phone = valid;
          result.paths.push(`${path}.field_type:${fieldType}`);
        }
      }

      if (fieldType === 'EMAIL' && !result.email) {
        const val = String(obj.text || obj.value || obj.uri || '');
        const valid = validateEmail(val);
        if (valid) {
          result.email = valid;
          result.paths.push(`${path}.field_type:${fieldType}`);
        }
      }

      if (
        (fieldType === 'WEBSITE' || fieldType === 'LINK') &&
        !result.website
      ) {
        const val = String(obj.text || obj.value || obj.uri || '');
        const valid = validateWebsite(val);
        if (valid) {
          result.website = valid;
          result.paths.push(`${path}.field_type:${fieldType}`);
        }
      }

      if (
        (fieldType === 'ADDRESS' || fieldType === 'LOCATION') &&
        !result.address
      ) {
        const val = String(
          obj.text || obj.value || obj.single_line_address || ''
        );
        const valid = validateAddress(val);
        if (valid) {
          result.address = valid;
          result.paths.push(`${path}.field_type:${fieldType}`);
        }
      }
    }

    if (obj.delegate_page && typeof obj.delegate_page === 'object') {
      const dp = obj.delegate_page as Record<string, unknown>;
      if (!result.pageId && dp.id) result.pageId = String(dp.id);
      if (!result.category && dp.category_name) {
        result.category = String(dp.category_name);
      }
    }

    for (const [key, value] of Object.entries(obj)) {
      if (typeof value === 'string' && value.length > 0 && value.length < 500) {
        const lkey = key.toLowerCase();
        if (
          !result.phone &&
          (lkey === 'phone' ||
            lkey === 'telephone' ||
            lkey === 'phone_number' ||
            lkey === 'mobile')
        ) {
          const v = validatePhone(value);
          if (v) {
            result.phone = v;
            result.paths.push(`${path}.${key}`);
          }
        }
        if (
          !result.email &&
          (lkey === 'email' || lkey === 'contact_email' || lkey === 'mail')
        ) {
          const v = validateEmail(value);
          if (v) {
            result.email = v;
            result.paths.push(`${path}.${key}`);
          }
        }
        if (
          !result.website &&
          (lkey === 'website' ||
            lkey === 'external_url' ||
            lkey === 'website_url')
        ) {
          const v = validateWebsite(value);
          if (v) {
            result.website = v;
            result.paths.push(`${path}.${key}`);
          }
        }
        if (
          !result.address &&
          (lkey === 'address' ||
            lkey === 'street_address' ||
            lkey === 'full_address')
        ) {
          const v = validateAddress(value, result.category);
          if (v) {
            result.address = v;
            result.paths.push(`${path}.${key}`);
          }
        }
      } else if (typeof value === 'object') {
        walk(value, `${path}.${key}`);
      }
    }
  }

  for (let i = 0; i < blobs.length; i++) {
    walk(blobs[i], `blob[${i}]`);
  }

  return result;
}

// ── Pure FB Detail Parser ───────────────────────────────────────────────────

/**
 * Pure parser: receives plain signals (no DOM/chrome dependency) and produces FbDetailResult.
 */
export function parseFbDetail(
  signals: FbDetailSignals,
  nameHint?: string
): FbDetailResult {
  if (signals.blocked) {
    return {
      ok: false,
      reason: signals.blocked,
      aboutHref: signals.aboutHref,
      panelFound: signals.panelFound,
    };
  }

  const strategiesUsed: Record<string, string> = {};
  let name = '';
  let phone = '';
  let email = '';
  let website = '';
  let address = '';
  let region: string | undefined;
  let lat: number | undefined;
  let lng: number | undefined;
  let phoneE164: string | undefined;
  let whatsapp: string | undefined;
  let instagram: string | undefined;
  let linkedin: string | undefined;
  let pageId: string | undefined;
  let category = signals.category;
  let addressConfidence: string | undefined;
  const addressCandidatesTried: {
    source: string;
    value: string;
    passed: boolean;
    reason?: string;
  }[] = [];

  // Step 6.3: Pick Page Name from Candidates
  const effectiveHint = nameHint || signals.nameHint;
  const picked = pickName(signals.nameCandidates, effectiveHint);
  if (picked) {
    name = picked;
    strategiesUsed['name'] = 'pickName';
  } else if (signals.title && !isGenericFbName(signals.title)) {
    name = cleanPageName(signals.title);
    strategiesUsed['name'] = 'signals.title';
  } else if (signals.metas?.['og:title'] && !isGenericFbName(signals.metas['og:title'])) {
    name = cleanPageName(signals.metas['og:title']);
    strategiesUsed['name'] = 'signals.metas.og:title';
  }

  if (signals.metas?.['al:android:url']) {
    const m = signals.metas['al:android:url'].match(/id=(\d+)/);
    if (m) pageId = m[1];
  }

  const panelRows = signals.panelRows || [];

  // Extract contact details from Panel Rows (Strategy P)
  if (panelRows.length > 0) {
    strategiesUsed['panel'] = 'strategy_p';

    for (const row of panelRows) {
      if (row.isButtonOnly) continue;

      const text = row.text;
      const rawHref = row.href;

      // Email
      if (!email && (rawHref?.startsWith('mailto:') || validateEmail(text))) {
        const mail = rawHref ? rawHref.replace(/^mailto:/i, '').split('?')[0] : text;
        const v = validateEmail(mail);
        if (v) {
          email = v;
          continue;
        }
      }

      // Instagram
      if (!instagram && rawHref) {
        const ig = extractInstagram(rawHref);
        if (ig) {
          instagram = cleanSocialUrl(ig);
          continue;
        }
      }

      // LinkedIn
      if (!linkedin && rawHref) {
        const li = extractLinkedIn(rawHref);
        if (li) {
          linkedin = cleanSocialUrl(li);
          continue;
        }
      }

      // WhatsApp link
      if (!whatsapp && rawHref) {
        const wa = extractWhatsApp(rawHref);
        if (wa) {
          whatsapp = wa;
          continue;
        }
      }

      // Website link
      if (!website && rawHref) {
        const v = validateWebsite(rawHref);
        if (v) {
          website = v;
          continue;
        }
      }

      // Phone plain text
      const isWaIcon = row.iconSig && row.iconSig.startsWith('M15.372');

      const validP = validatePhone(text);
      if (validP) {
        if (isWaIcon && !whatsapp) {
          whatsapp = formatWhatsAppLink(validP);
        } else if (!phone) {
          phone = validP;
        } else if (!whatsapp && phone) {
          // Second phone row in contact info: if identical, it represents Facebook's WhatsApp/mobile duplicate; if different, it's alternate WA
          whatsapp = formatWhatsAppLink(validP);
        }
      }
    }



    // Step 7.3: Address extraction in priority order
    // 1. Map-link row: link text -> map param text
    const mapLinkRow = panelRows.find(
      (r) => r.href && (r.href.includes('bing.com') || r.href.includes('google.'))
    );

    if (mapLinkRow) {
      let parsedMap: { text?: string; lat?: number; lng?: number } | undefined;
      if (mapLinkRow.href) {
        parsedMap = parseMapLink(mapLinkRow.href);
        if (parsedMap.lat !== undefined && parsedMap.lng !== undefined) {
          lat = parsedMap.lat;
          lng = parsedMap.lng;
        }
      }

      const textVal = mapLinkRow.text;
      if (textVal) {
        const v = validateStreetAddress(textVal);
        if (v) {
          address = v;
          addressConfidence = 'map_link';
          addressCandidatesTried.push({ source: 'link_text', value: textVal, passed: true });
        } else {
          addressCandidatesTried.push({ source: 'link_text', value: textVal, passed: false, reason: 'failed_validation' });
        }
      }

      if (!address && parsedMap?.text) {
        const v = validateStreetAddress(parsedMap.text);
        if (v) {
          address = v;
          addressConfidence = 'map_link';
          addressCandidatesTried.push({ source: 'map_param', value: parsedMap.text, passed: true });
        } else {
          addressCandidatesTried.push({ source: 'map_param', value: parsedMap.text, passed: false, reason: 'failed_validation' });
        }
      }

      if (lat === undefined && mapLinkRow.lat !== undefined) {
        lat = mapLinkRow.lat;
        lng = mapLinkRow.lng;
      }
    }

    // 2. Pin-icon plain-text row
    if (!address) {
      const pinRow = panelRows.find(
        (r) => !r.href && r.iconSig && r.iconSig.startsWith('M12 5.499')
      );
      if (pinRow) {
        const v = validateStreetAddress(pinRow.text);
        if (v) {
          address = v;
          addressConfidence = 'pin_row';
          addressCandidatesTried.push({ source: 'pin_row', value: pinRow.text, passed: true });
        } else {
          addressCandidatesTried.push({ source: 'pin_row', value: pinRow.text, passed: false, reason: 'failed_validation' });
        }
      }
    }

    // 3. Region row
    const regionRow = panelRows.find(
      (r) => r.iconSig && r.iconSig.startsWith('M9.324')
    );
    if (regionRow) {
      region = regionRow.text;
    } else if (mapLinkRow) {
      const mapIdx = panelRows.indexOf(mapLinkRow);
      const nextRow = panelRows[mapIdx + 1];
      if (nextRow && !nextRow.href && !validatePhone(nextRow.text) && !validateEmail(nextRow.text)) {
        region = nextRow.text;
      }
    }

    // 4. Region fallback if no street address
    if (!address && region) {
      address = region;
      addressConfidence = 'region_only';
      addressCandidatesTried.push({ source: 'region_only', value: region, passed: true });
    }

    // 5. Append region if requested
    if (address && region && addressConfidence !== 'region_only' && FB_APPEND_REGION_TO_ADDRESS) {
      const firstToken = region.split(/[,·]/)[0].trim().toLowerCase();
      if (firstToken && !address.toLowerCase().includes(firstToken)) {
        address = `${address}, ${region}`;
      }
    }
  }

  // Strategy C: JSON Blobs Fallback if fields are missing
  if (!phone || !email || !website || !address) {
    const jsonRes = extractFromJsonBlobs(signals.jsonBlobs);
    if (!phone && jsonRes.phone) {
      phone = jsonRes.phone;
      strategiesUsed['phone'] = 'json';
    }
    if (!email && jsonRes.email) {
      email = jsonRes.email;
      strategiesUsed['email'] = 'json';
    }
    if (!website && jsonRes.website) {
      website = jsonRes.website;
      strategiesUsed['website'] = 'json';
    }
    if (!address && jsonRes.address) {
      const v = validateStreetAddress(jsonRes.address) || validateAddress(jsonRes.address, category);
      if (v) {
        address = v;
        addressConfidence = 'json';
        strategiesUsed['address'] = 'json';
        addressCandidatesTried.push({ source: 'json', value: jsonRes.address, passed: true });
      }
    }
    if (!pageId && jsonRes.pageId) pageId = jsonRes.pageId;
    if (!category && jsonRes.category) category = jsonRes.category;
  }

  if (phone) {
    phoneE164 = phone.replace(/[^\d+]/g, '');
  }

  // Name check: reject if generic or missing
  if (!name || isGenericFbName(name)) {
    return {
      ok: false,
      reason: 'name_not_found',
      panelFound: signals.panelFound,
      emptyPanel: signals.emptyPanel,
      lead: {
        name: '',
        phone,
        email,
        website,
        address,
        whatsapp,
        instagram,
        linkedin,
        region,
        lat,
        lng,
        phoneE164,
      },
      debug: {
        strategiesUsed,
        panelSections: signals.panelSections,
        addressConfidence,
        addressCandidatesTried,
        region,
        lat,
        lng,
      },
    };
  }

  const isOk = !!signals.panelFound;

  return {
    ok: isOk,
    panelFound: signals.panelFound,
    emptyPanel: signals.emptyPanel,
    lead: {
      name,
      phone,
      email,
      website,
      address,
      whatsapp,
      instagram,
      linkedin,
      region,
      lat,
      lng,
      phoneE164,
    },
    pageId,
    category,
    debug: {
      strategiesUsed,
      panelSections: signals.panelSections,
      panelRowsCount: panelRows.length,
      addressConfidence,
      addressCandidatesTried,
      region,
      lat,
      lng,
      phoneE164,
    },
    reason: isOk ? undefined : 'panel_not_found',
  };
}

// ── DOM Helpers ─────────────────────────────────────────────────────────────

function isElementVisible(el: Element): boolean {
  if (typeof (el as any).checkVisibility === 'function') {
    return (el as any).checkVisibility({ checkVisibilityCSS: true });
  }
  return true;
}

export function checkBlockStatus(
  root: Document = document
): 'login' | 'checkpoint' | 'rate_limit' | 'unavailable' | null {
  if (typeof window !== 'undefined' && window.location) {
    const path = window.location.pathname.toLowerCase();
    if (path.startsWith('/login') || path.includes('/login/')) {
      return 'login';
    }
    if (path.includes('/checkpoint')) {
      return 'checkpoint';
    }
  }

  const bodyText = (root.body?.innerText || root.body?.textContent || '').toLowerCase();

  const rateLimitPhrases = [
    'temporarily blocked',
    'going too fast',
    'try again later',
    "you're temporarily blocked",
    'you’re temporarily blocked',
    'we limit how often you can post',
  ];
  if (rateLimitPhrases.some((phrase) => bodyText.includes(phrase))) {
    return 'rate_limit';
  }

  const unavailablePhrases = [
    "this content isn't available",
    'this content isn’t available',
    'the link you followed may be broken',
    "page isn't available",
    'page isn’t available',
    'page not found',
  ];
  if (unavailablePhrases.some((phrase) => bodyText.includes(phrase))) {
    return 'unavailable';
  }

  if (typeof root.querySelector === 'function') {
    const dialog = root.querySelector('div[role="dialog"]');
    if (dialog && isElementVisible(dialog)) {
      const hasAuthInputs = !!dialog.querySelector(
        'input[type="password"], input[name="email"], input[name="pass"]'
      );
      const main = root.querySelector('[role="main"]');
      if (hasAuthInputs && (!main || !isElementVisible(main))) {
        return 'login';
      }
    }
  }

  return null;
}

/**
 * Polls for Facebook left panel hydration until stable or timeout.
 * Ready when findPanelSections finds >= 1 section with >= 1 row, unchanged for ~1.5 s.
 * Alternatively ready if name candidate is resolved and DOM signature has been stable for 3 s.
 */
export async function waitForFbHydration(
  timeoutMs = 20000,
  checkActive: () => boolean = () => true
): Promise<'ready' | 'blocked' | 'panel_not_found'> {
  const start = Date.now();
  let lastSig = '';
  let stableSince = 0;
  let nameStableSince = 0;

  while (Date.now() - start < timeoutMs && checkActive()) {
    const block = checkBlockStatus();
    if (block) return 'blocked';

    const sections = findPanelSections(document);
    const totalRows = sections.reduce((sum, s) => sum + s.rows.length, 0);

    if (sections.length > 0 && totalRows > 0) {
      const sig = `${sections.length}:${totalRows}`;
      if (sig !== lastSig) {
        lastSig = sig;
        stableSince = Date.now();
      } else if (Date.now() - stableSince >= 1500) {
        return 'ready';
      }
    } else {
      // Check if a non-generic name is present (h1 or og:title)
      const h1 = document.querySelector('[role="main"] h1, h1');
      const ogTitle = document.querySelector('meta[property="og:title"]')?.getAttribute('content');
      const candName = (h1?.textContent || ogTitle || '').trim();
      if (candName && !isGenericFbName(candName)) {
        if (!nameStableSince) {
          nameStableSince = Date.now();
        } else if (Date.now() - nameStableSince >= 3000) {
          return 'ready';
        }
      }
    }

    await new Promise((r) => setTimeout(r, 500));
  }

  const finalSections = findPanelSections(document);
  if (finalSections.length > 0 && finalSections.some((s) => s.rows.length > 0)) {
    return 'ready';
  }

  const h1 = document.querySelector('[role="main"] h1, h1');
  const ogTitle = document.querySelector('meta[property="og:title"]')?.getAttribute('content');
  const candName = (h1?.textContent || ogTitle || '').trim();
  if (candName && !isGenericFbName(candName)) {
    return 'ready';
  }

  return 'panel_not_found';
}

/**
 * Collects plain signal data from the Facebook DOM.
 */
export function collectFbDetailSignals(
  root: Document = document,
  nameHint?: string
): FbDetailSignals {
  const blocked = checkBlockStatus(root) || undefined;
  const url = typeof window !== 'undefined' ? window.location.href : '';

  const main = root.querySelector<HTMLElement>('[role="main"]');
  const searchRoot = main || (root.body ? root.body : root);

  // 1. h1 candidates
  const nameCandidates: NameCandidate[] = [];
  if (typeof searchRoot.querySelectorAll === 'function') {
    const allH1 = Array.from(searchRoot.querySelectorAll<HTMLElement>('h1'));
    for (const h1 of allH1) {
      if (
        h1.closest?.(
          '[role="banner"], [role="navigation"], [role="complementary"], [role="dialog"], [role="feed"], [role="article"]'
        )
      ) {
        continue;
      }

      const btn = h1.querySelector?.('[role="button"]');
      const targetEl = btn || h1;
      let textVal = '';
      if (targetEl.childNodes && targetEl.childNodes.length > 0) {
        for (const child of Array.from(targetEl.childNodes)) {
          if ((child as Node).nodeType === 3 /* Node.TEXT_NODE */) {
            const t = (child.textContent || '').trim();
            if (t) {
              textVal = t;
              break;
            }
          }
        }
      }
      if (!textVal) {
        textVal = (targetEl.textContent || '').trim();
      }

      if (textVal && !isGenericFbName(textVal)) {
        nameCandidates.push({ source: 'h1', value: textVal });
      }
    }
  }

  // 2. og:title
  const ogTitle = root.querySelector?.('meta[property="og:title"]')?.getAttribute('content');
  if (ogTitle && !isGenericFbName(ogTitle)) {
    nameCandidates.push({ source: 'og:title', value: ogTitle });
  }

  // 3. Embedded JSON Scripts
  const jsonBlobs: unknown[] = [];
  if (typeof root.querySelectorAll === 'function') {
    const scriptTags = Array.from(
      root.querySelectorAll<HTMLScriptElement>('script[type="application/json"]')
    );
    const markers = [
      '"phone',
      'EMAIL',
      'PHONE',
      'WEBSITE',
      'ADDRESS',
      'websites',
      'delegate_page',
      'contact',
    ];

    for (const script of scriptTags) {
      const content = script.textContent || '';
      if (content.length > 8 * 1024 * 1024) continue;
      if (!markers.some((m) => content.includes(m))) continue;

      try {
        jsonBlobs.push(JSON.parse(content));
      } catch {
        // ignore
      }
    }
  }

  // Find JSON Page names
  function findJsonPageNames(node: unknown, depth = 0) {
    if (!node || depth > 15 || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) findJsonPageNames(item, depth + 1);
      return;
    }
    const obj = node as Record<string, unknown>;
    if (
      (obj.delegate_page || obj.page_id || obj.__typename === 'Page') &&
      typeof obj.name === 'string'
    ) {
      const n = obj.name.trim();
      if (n && !isGenericFbName(n)) {
        nameCandidates.push({ source: 'json', value: n });
      }
    }
    for (const val of Object.values(obj)) {
      if (typeof val === 'object') findJsonPageNames(val, depth + 1);
    }
  }
  for (const blob of jsonBlobs) {
    findJsonPageNames(blob);
  }

  // 4. aria candidate: main[aria-label]
  const ariaLabel = main?.getAttribute?.('aria-label')?.trim();
  if (ariaLabel && !isGenericFbName(ariaLabel)) {
    nameCandidates.push({ source: 'aria', value: ariaLabel });
  }

  // 5. document.title as last candidate
  const docTitle = root.title || '';
  if (docTitle) {
    nameCandidates.push({ source: 'title', value: docTitle });
  }

  // Category extraction using header associated with candidate h1
  let category: string | undefined;
  if (main) {
    const chosenH1 = main.querySelector('h1');
    const headerParent = chosenH1?.parentElement?.parentElement || main;
    const headerElements = Array.from(
      headerParent.querySelectorAll('span, div')
    ).filter((el) => !el.querySelector?.('h1'));

    const primaryName = nameCandidates[0]?.value || '';
    for (const el of headerElements) {
      let line = (el.textContent || '').trim();
      if (primaryName && line.startsWith(primaryName)) {
        line = line.slice(primaryName.length).trim();
      }
      if (line && line.includes('·')) {
        const parts = line.split('·').map((p) => p.trim());
        if (parts[0] && parts[0].length < 50 && !parts[0].includes('\n')) {
          category = parts[0];
          break;
        }
      }
    }
  }

  // Metas
  const metas: Record<string, string> = {};
  if (typeof root.querySelectorAll === 'function') {
    root.querySelectorAll<HTMLMetaElement>('meta[property], meta[name]').forEach((m) => {
      const key = m.getAttribute('property') || m.getAttribute('name') || '';
      const content = m.getAttribute('content') || '';
      if (key && content) metas[key] = content;
    });
  }

  // Strategy P: Left-hand intro panel
  const sections = findPanelSections(root);
  const panelSections = sections.map((s) => ({
    title: s.title,
    rowCount: s.rows.length,
  }));
  const panelRows = sections.flatMap((s) => s.rows);
  const panelFound = sections.length > 0 && panelRows.length > 0;

  return {
    url,
    title: nameCandidates[0]?.value || '',
    nameCandidates,
    nameHint,
    category,
    metas,
    anchors: [],
    rows: [],
    panelSections,
    panelRows,
    panelFound,
    jsonBlobs,
    blocked,
  };
}

// ── Debug Dump (Section 10) ─────────────────────────────────────────────────

export function maskPhone(phone: string): string {
  if (!phone) return '';
  const digits = phone.replace(/\D/g, '');
  if (digits.length <= 4) return 'xxxx';
  return phone.slice(0, -4) + 'xxxx';
}

export function maskEmail(email: string): string {
  if (!email) return '';
  const parts = email.split('@');
  if (parts.length < 2) return '***';
  return '***@' + parts[1];
}

export function dumpFbRegion(
  root: Document = document,
  result: FbDetailResult
): string {
  const currentUrl = typeof window !== 'undefined' ? window.location.href : '';
  const main = root.querySelector('[role="main"]');
  const sections = findPanelSections(root);

  const dumpObj = {
    url: currentUrl,
    panelFound: result.panelFound,
    sections: sections.map((s) => ({
      title: s.title,
      rows: s.rows.map((r) => ({
        text: r.text,
        href: r.href,
        iconSig: r.iconSig,
        lat: r.lat,
        lng: r.lng,
      })),
    })),
    lead: result.lead
      ? {
          name: result.lead.name,
          phone: maskPhone(result.lead.phone),
          email: maskEmail(result.lead.email),
          website: result.lead.website,
          address: result.lead.address,
          whatsapp: result.lead.whatsapp,
          instagram: result.lead.instagram,
          linkedin: result.lead.linkedin,
          region: result.lead.region,
          lat: result.lead.lat,
          lng: result.lead.lng,
        }
      : null,
    debug: result.debug,
    reason: result.reason,
    mainHtmlSnippet: main ? (main as any).outerHTML?.slice(0, 5000) : '',
  };

  const dumpStr = JSON.stringify(dumpObj, null, 2);

  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      chrome.storage.local.get(['fbDebugLast'], (res: Record<string, any>) => {
        let history: any[] = res?.fbDebugLast || [];
        if (!Array.isArray(history)) history = [];
        history.push({
          url: currentUrl,
          timestamp: Date.now(),
          dump: dumpStr.slice(0, 20000),
        });
        if (history.length > 3) history = history.slice(-3);
        chrome.storage.local.set({ fbDebugLast: history });
      });
    }
  } catch {
    // ignore
  }

  return dumpStr;
}

/**
 * Main coordinator function called when content script receives SCRAPE_FB_DETAIL.
 */
export async function scrapeFbDetailPage(nameHint?: string): Promise<FbDetailResult> {
  const hydrationStatus = await waitForFbHydration();
  if (hydrationStatus === 'blocked') {
    const blockReason = checkBlockStatus() || 'login';
    return { ok: false, reason: blockReason, panelFound: false };
  }

  const signals = collectFbDetailSignals(document, nameHint);
  const result = parseFbDetail(signals, nameHint);

  if (FB_DEBUG) {
    dumpFbRegion(document, result);
  }

  // When a Page yields no phone, email and website, log compact [LeadScraper][FB][PANEL] line
  if (!result.lead?.phone && !result.lead?.email && !result.lead?.website) {
    const secSummary = (signals.panelSections || [])
      .map((s) => `${s.title} (${s.rowCount} rows)`)
      .join(', ');
    console.log(
      `[LeadScraper][FB][PANEL] No contact fields found on ${window.location.href}. Sections: [${secSummary}]`
    );
  }

  return result;
}
