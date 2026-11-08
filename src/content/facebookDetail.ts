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
  extractInstagram,
  extractLinkedIn,
  extractWhatsApp,
  isAnySocialProfile,
  isSocialSharingOrExcluded,
} from '@/lib/url';

export const FB_DEBUG = true;

// Constant: Keep false to only scrape the main Page URL (no About tab navigation)
export const FB_ENABLE_ABOUT_FALLBACK = false;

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
}

export interface PanelSection {
  title: string;
  list: HTMLElement;
  rows: PanelRow[];
}

export interface FbDetailSignals {
  url: string;
  title: string;
  category?: string;
  metas: Record<string, string>;
  anchors: { href: string; text: string; ariaLabel?: string }[];
  rows: { value: string; label: string; href?: string }[];
  panelSections?: { title: string; rowCount: number }[];
  panelRows?: PanelRow[];
  panelFound?: boolean;
  jsonBlobs: unknown[];
  aboutHref?: string;
  blocked?: 'login' | 'checkpoint' | 'rate_limit' | 'unavailable';
  scopedText?: string;
}

export interface FbDetailResult {
  ok: boolean;
  panelFound?: boolean;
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
    | string;
}

// ── Boosters / Patterns for Content Validation ──────────────────────────────

const COUNTER_WORDS_REGEX =
  /\b(?:followers?|likes?|following|talking about|people|reviews?|joined|stars?|rating|posts?)\b/i;
const COUNTER_WORDS_BN_REGEX = /(?:অনুসারী|লাইক|রিভিউ|যুক্ত|রেটিং)/;

// Section 5.4: Items that must NEVER be treated as phone or address
export const RATING_ROW_REGEX =
  /\b\d+%\s*recommend|not yet rated|\(\s*\d+\s*reviews?\s*\)|\bstars?\b/i;
export const PRICE_ROW_REGEX = /^[£$€৳¥]{1,4}$/;
export const HOURS_ROW_REGEX =
  /^(?:always open|open now|closed now|closed|opens? (?:at|soon)|closes?)/i;
export const HOURS_TIME_REGEX = /\b\d{1,2}[:.]\d{2}\s?(?:am|pm)?\b/i;
export const PROFILE_STYLE_REGEX =
  /^(?:lives in\b|from\b|works at\b|studied\b)/i;
export const DATE_ROW_REGEX = /^\d{4}\b|\b(?:19|20)\d{2}\s+(?:0[1-9]|1[0-2])\d{2}\b/;

// ── Pure URL Variants Generator ─────────────────────────────────────────────

/**
 * Generates candidate URLs for scraping a Facebook Page.
 * Returns the main URL first at index 0.
 */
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
    const host = parsed.hostname.toLowerCase();
    if (!host.includes('facebook.com') && !host.includes('fb.com')) {
      return [pageUrl];
    }

    const baseHost = 'https://www.facebook.com';

    // Handle profile.php?id=...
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

  // Reject ratings, prices, hours, profile lines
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

  // Reject ratings, prices, hours, profile lines
  if (
    RATING_ROW_REGEX.test(trimmed) ||
    PRICE_ROW_REGEX.test(trimmed) ||
    HOURS_ROW_REGEX.test(trimmed) ||
    HOURS_TIME_REGEX.test(trimmed) ||
    PROFILE_STYLE_REGEX.test(trimmed)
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

  // Reject 4-4-4 date-like patterns, e.g. "2024 1112"
  if (/\b(?:19|20)\d{2}\s+(?:0[1-9]|1[0-2])\d{2}\b/.test(trimmed)) {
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
    if (host === 'l.facebook.com' || host === 'lm.facebook.com') {
      return null;
    }

    // Reject internal Facebook, social domains, and maps
    const excludedHosts = [
      'facebook.com',
      'fb.com',
      'fb.me',
      'messenger.com',
      'm.me',
      'instagram.com',
      'whatsapp.com',
      'wa.me',
      'linkedin.com',
      'twitter.com',
      'x.com',
      'youtube.com',
      'youtu.be',
      'tiktok.com',
      'pinterest.com',
      't.me',
      'telegram.me',
      'google.com',
      'goo.gl',
      'maps.google.com',
      'bing.com',
      'maps.bing.com',
      'msn.com',
      'play.google.com',
      'apple.com',
      'apps.apple.com',
    ];

    if (
      excludedHosts.some(
        (ex) => host === ex || host.endsWith('.' + ex)
      )
    ) {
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

export function validateAddress(raw: string, category = ''): string | null {
  if (!raw) return null;
  const trimmed = raw
    .replace(/^address:?\s*/i, '')
    .replace(/^ঠিকানা:?\s*/i, '')
    .replace(/^located in:?\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (trimmed.length < 6 || trimmed.length > 250) return null;

  // Reject if it matches rating, price, hours, or profile-style lines
  if (
    RATING_ROW_REGEX.test(trimmed) ||
    PRICE_ROW_REGEX.test(trimmed) ||
    HOURS_ROW_REGEX.test(trimmed) ||
    PROFILE_STYLE_REGEX.test(trimmed) ||
    DATE_ROW_REGEX.test(trimmed)
  ) {
    return null;
  }

  if (!/\p{L}/u.test(trimmed)) {
    return null;
  }

  // Reject if it matches rating, price, hours, or profile-style lines
  if (
    RATING_ROW_REGEX.test(trimmed) ||
    PRICE_ROW_REGEX.test(trimmed) ||
    HOURS_ROW_REGEX.test(trimmed) ||
    PROFILE_STYLE_REGEX.test(trimmed)
  ) {
    return null;
  }

  // Reject if it equals category
  if (category && trimmed.toLowerCase() === category.toLowerCase()) return null;

  // Reject if contains counters
  if (COUNTER_WORDS_REGEX.test(trimmed) || COUNTER_WORDS_BN_REGEX.test(trimmed)) {
    return null;
  }

  // Reject if it's a phone or email or URL
  if (validatePhone(trimmed) || validateEmail(trimmed) || validateWebsite(trimmed)) {
    return null;
  }

  return trimmed;
}

export function cleanPageName(raw: string): string {
  if (!raw) return '';
  let cleaned = raw.trim();

  cleaned = cleaned
    .replace(/\s*[|•–—-]\s*Facebook$/i, '')
    .replace(/\s*[|•–—-]\s*Home$/i, '')
    .replace(/\s*[|•–—-]\s*About$/i, '')
    .replace(/\s*[|•–—-]\s*হোম$/i, '')
    .trim();

  return cleaned;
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

    // Parse lat/lng and nameFallback if Bing Maps link
    let lat: number | undefined;
    let lng: number | undefined;
    let nameFallback: string | undefined;

    if (rawHref && (rawHref.includes('bing.com') || rawHref.includes('google.'))) {
      try {
        const u = new URL(
          rawHref.startsWith('//') ? 'https:' + rawHref : rawHref
        );
        const where1 = u.searchParams.get('where1');
        if (where1) {
          const [latStr, lngStr] = where1.split(',').map((s) => s.trim());
          if (latStr && lngStr) {
            const pLat = parseFloat(latStr);
            const pLng = parseFloat(lngStr);
            if (!isNaN(pLat) && !isNaN(pLng)) {
              lat = pLat;
              lng = pLng;
            }
          }
        }
        const nameParam = u.searchParams.get('name');
        if (nameParam) {
          nameFallback = nameParam;
        }
      } catch {
        // ignore
      }
    }

    if (!text && !rawHref) continue;

    rows.push({
      sectionTitle,
      text,
      href: rawHref,
      isButtonOnly,
      iconSig,
      lat,
      lng,
      nameFallback,
    });
  }

  return rows;
}

export function findPanelSections(
  root: Document | HTMLElement = document
): PanelSection[] {
  const main =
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
          result.paths.push(`${path}.${fieldType}`);
        }
      } else if (fieldType === 'EMAIL' && !result.email) {
        const val = String(obj.text || obj.value || obj.email || obj.uri || '');
        const valid = validateEmail(val);
        if (valid) {
          result.email = valid;
          result.paths.push(`${path}.${fieldType}`);
        }
      } else if (fieldType === 'WEBSITE' && !result.website) {
        const val = String(obj.text || obj.value || obj.uri || obj.url || '');
        const valid = validateWebsite(val);
        if (valid) {
          result.website = valid;
          result.paths.push(`${path}.${fieldType}`);
        }
      } else if (fieldType === 'ADDRESS' && !result.address) {
        const val = String(obj.text || obj.value || obj.address || '');
        const valid = validateAddress(val);
        if (valid) {
          result.address = valid;
          result.paths.push(`${path}.${fieldType}`);
        }
      }
    }

    if (obj.delegate_page && typeof obj.delegate_page === 'object') {
      const dp = obj.delegate_page as Record<string, unknown>;
      if (dp.id && !result.pageId) result.pageId = String(dp.id);
      if (dp.category_name && !result.category) {
        result.category = String(dp.category_name);
      }
    }
    if (obj.page_id && !result.pageId) result.pageId = String(obj.page_id);
    if (obj.category_name && !result.category) {
      result.category = String(obj.category_name);
    }

    for (const [key, value] of Object.entries(obj)) {
      if (!value) continue;
      if (typeof value === 'string') {
        const lkey = key.toLowerCase();
        if (
          !result.phone &&
          (lkey === 'phone' ||
            lkey === 'mobile_phone' ||
            lkey === 'phone_number' ||
            lkey === 'telephone')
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
export function parseFbDetail(signals: FbDetailSignals): FbDetailResult {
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

  // Name extraction (from h1 inside [role=main], or og:title)
  if (signals.title) {
    name = cleanPageName(signals.title);
  }
  if (!name && signals.metas?.['og:title']) {
    name = cleanPageName(signals.metas['og:title']);
  }
  if (!name && signals.metas?.title) {
    name = cleanPageName(signals.metas.title);
  }

  if (signals.metas?.['al:android:url']) {
    const m = signals.metas['al:android:url'].match(/id=(\d+)/);
    if (m) pageId = m[1];
  }

  const panelRows = signals.panelRows || [];
  const panelFound = Boolean(signals.panelFound || panelRows.length > 0);

  // ── Strategy P: Left-hand Panel Parser (Primary) ──────────────────────────
  if (panelFound) {
    const candidatePhoneRows: PanelRow[] = [];

    for (let i = 0; i < panelRows.length; i++) {
      const row = panelRows[i];
      const text = row.text || '';
      const href = row.href || '';
      const lowerHref = href.toLowerCase();

      // Rule 1: Email
      if (
        !email &&
        (href.startsWith('mailto:') ||
          validateEmail(href) ||
          validateEmail(text))
      ) {
        const rawMail = href.startsWith('mailto:')
          ? href.replace(/^mailto:/i, '').split('?')[0].trim()
          : text;
        const v = validateEmail(rawMail);
        if (v) {
          email = v;
          strategiesUsed.email = 'Strategy P (Panel Email)';
          continue;
        }
      }

      // Rule 2: Instagram
      if (!instagram && href && lowerHref.includes('instagram.com')) {
        const ig = extractInstagram(href);
        if (ig) {
          instagram = cleanSocialUrl(ig);
          strategiesUsed.instagram = 'Strategy P (Panel Instagram)';
          continue;
        }
      }

      // Rule 3: LinkedIn
      if (!linkedin && href && lowerHref.includes('linkedin.com')) {
        const li = extractLinkedIn(href);
        if (li) {
          linkedin = cleanSocialUrl(li);
          strategiesUsed.linkedin = 'Strategy P (Panel LinkedIn)';
          continue;
        }
      }

      // Rule 4: WhatsApp link
      if (!whatsapp && href && (lowerHref.includes('wa.me') || lowerHref.includes('whatsapp.com'))) {
        const wa = extractWhatsApp(href);
        if (wa) {
          whatsapp = wa;
          strategiesUsed.whatsapp = 'Strategy P (Panel WhatsApp Link)';
          continue;
        }
      }

      // Rule 5: Address (Bing Maps / Google Maps link)
      if (
        !address &&
        href &&
        (lowerHref.includes('bing.com/maps') ||
          lowerHref.includes('maps.bing.com') ||
          (lowerHref.includes('bing.com') && lowerHref.includes('/maps')) ||
          lowerHref.includes('maps.google') ||
          lowerHref.includes('google.com/maps'))
      ) {
        const candidateAddr = text || row.nameFallback || '';
        const v = validateAddress(candidateAddr, category);
        if (v) {
          address = v;
          if (row.lat !== undefined && row.lng !== undefined) {
            lat = row.lat;
            lng = row.lng;
          }
          strategiesUsed.address = 'Strategy P (Panel Maps Link)';
          continue;
        }
      }

      // Rule 6: External Business Website
      if (!website && href) {
        const v = validateWebsite(href);
        if (v) {
          website = v;
          strategiesUsed.website = 'Strategy P (Panel Links Website)';
          continue;
        }
      }

      // Rule 8: Messenger button row with no href
      if (row.isButtonOnly) {
        continue;
      }

      // Rule 7: Phone or WhatsApp plain text candidate
      const isRatingOrPriceOrHours =
        RATING_ROW_REGEX.test(text) ||
        PRICE_ROW_REGEX.test(text) ||
        HOURS_ROW_REGEX.test(text) ||
        HOURS_TIME_REGEX.test(text) ||
        PROFILE_STYLE_REGEX.test(text);

      if (!isRatingOrPriceOrHours) {
        const vPhone = validatePhone(text);
        if (vPhone) {
          candidatePhoneRows.push(row);
          continue;
        }
      }

      // Rule 9: Region row (map-region iconSig M9.324 or plain text following an address row)
      if (
        !region &&
        !isRatingOrPriceOrHours &&
        text.length >= 4 &&
        text.length <= 100
      ) {
        const isMapIcon =
          row.iconSig?.startsWith('M9.324 3.196a3 3 0 0 0-1.648') ||
          row.iconSig?.startsWith('M12 5.499a4 4 0 1 0 0 8');
        const prevRowWasAddress = i > 0 && strategiesUsed.address !== undefined;

        if (isMapIcon || prevRowWasAddress) {
          region = text;
        }
      }
    }

    // Process candidate phone rows (Section 5.5 rules)
    for (const pr of candidatePhoneRows) {
      const v = validatePhone(pr.text);
      if (!v) continue;

      const isWaIcon = pr.iconSig?.startsWith('M15.372 13.247c.27.1');
      const isPhoneIcon = pr.iconSig?.startsWith('M3.12 1.465a2.5 2.5');

      if (isWaIcon && !whatsapp) {
        whatsapp = formatWhatsAppLink(v);
        strategiesUsed.whatsapp = 'Strategy P (WhatsApp Icon)';
        continue;
      }

      if (isPhoneIcon && !phone) {
        phone = v;
        strategiesUsed.phone = 'Strategy P (Phone Icon)';
        continue;
      }

      // If no icon disambiguation available
      if (!phone) {
        phone = v;
        strategiesUsed.phone = 'Strategy P (First Phone)';
      } else if (!whatsapp) {
        const normExisting = normalizeBDDigits(phone);
        const normCurrent = normalizeBDDigits(v);
        if (normExisting === normCurrent) {
          // Same number: keep single phone and format whatsapp link
          whatsapp = formatWhatsAppLink(v);
          strategiesUsed.whatsapp = 'Strategy P (Same-number WhatsApp)';
        } else {
          whatsapp = formatWhatsAppLink(v);
          strategiesUsed.whatsapp = 'Strategy P (Second Number WhatsApp)';
        }
      }
    }

    // If address was missing but a region row was found, fallback to region
    if (!address && region) {
      address = region;
      addressConfidence = 'region_only';
      strategiesUsed.address = 'Strategy P (Region Fallback)';
    }

    // Optional phoneE164 format
    if (phone) {
      const d = phone.replace(/\D/g, '');
      if (d.startsWith('880')) {
        phoneE164 = '+' + d;
      } else if (d.startsWith('01') && d.length === 11) {
        phoneE164 = '+880' + d.slice(1);
      } else if (d.length >= 10) {
        phoneE164 = '+' + d;
      }
    }
  }

  // ── Strategy C: Embedded JSON (Fallback for still-empty fields) ───────────
  if (signals.jsonBlobs && signals.jsonBlobs.length > 0) {
    const jsonRes = extractFromJsonBlobs(signals.jsonBlobs);
    if (!phone && jsonRes.phone) {
      phone = jsonRes.phone;
      strategiesUsed.phone = 'Strategy C (JSON)';
    }
    if (!email && jsonRes.email) {
      email = jsonRes.email;
      strategiesUsed.email = 'Strategy C (JSON)';
    }
    if (!website && jsonRes.website) {
      website = jsonRes.website;
      strategiesUsed.website = 'Strategy C (JSON)';
    }
    if (!address && jsonRes.address) {
      address = jsonRes.address;
      strategiesUsed.address = 'Strategy C (JSON)';
    }
    if (!pageId && jsonRes.pageId) pageId = jsonRes.pageId;
    if (!category && jsonRes.category) category = jsonRes.category;
  }

  // If panel was NOT found, and no JSON data exists, return panel_not_found
  if (!panelFound && !phone && !email && !website && !address) {
    return {
      ok: false,
      panelFound: false,
      reason: 'panel_not_found',
      aboutHref: signals.aboutHref,
    };
  }

  return {
    ok: true,
    panelFound,
    lead: {
      name: name || 'Facebook Business Page',
      phone,
      email,
      website,
      address: address || undefined,
      whatsapp: whatsapp || undefined,
      instagram: instagram || undefined,
      linkedin: linkedin || undefined,
      region,
      lat,
      lng,
      phoneE164,
    },
    pageId,
    category,
    aboutHref: signals.aboutHref,
    debug: {
      strategiesUsed,
      panelSections: signals.panelSections,
      panelRowsCount: panelRows.length,
      addressConfidence,
      region,
      lat,
      lng,
      phoneE164,
    },
  };
}

// ── DOM Helpers & Collector ─────────────────────────────────────────────────

export function isElementVisible(el: Element): boolean {
  if (typeof (el as any).checkVisibility === 'function') {
    return (el as any).checkVisibility({ checkVisibilityCSS: true });
  }
  return typeof (el as any).getClientRects === 'function'
    ? el.getClientRects().length > 0
    : true;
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
 */
export async function waitForFbHydration(
  timeoutMs = 20000,
  checkActive: () => boolean = () => true
): Promise<'ready' | 'blocked' | 'panel_not_found'> {
  const start = Date.now();
  let lastSig = '';
  let stableSince = 0;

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
    }

    await new Promise((r) => setTimeout(r, 500));
  }

  const finalSections = findPanelSections(document);
  if (finalSections.length > 0 && finalSections.some((s) => s.rows.length > 0)) {
    return 'ready';
  }

  return 'panel_not_found';
}

/**
 * Collects plain signal data from the Facebook DOM.
 */
export function collectFbDetailSignals(
  root: Document = document
): FbDetailSignals {
  const blocked = checkBlockStatus(root) || undefined;
  const url = typeof window !== 'undefined' ? window.location.href : '';

  // Title / Name extraction
  let title = '';
  const main = root.querySelector<HTMLElement>('[role="main"]');
  if (main) {
    const h1 = main.querySelector('h1');
    if (h1 && isElementVisible(h1)) {
      title = h1.textContent?.trim() || '';
    }
    if (!title) {
      title = main.getAttribute('aria-label')?.trim() || '';
    }
  }
  if (!title) {
    title = root.title || '';
  }

  // Category extraction from profile header line: e.g. "Electronics shop · ££"
  let category: string | undefined;
  if (main) {
    const h1 = main.querySelector('h1');
    const headerParent = h1?.parentElement?.parentElement || main;
    const headerElements = Array.from(
      headerParent.querySelectorAll('span, div')
    ).filter((el) => !el.querySelector?.('h1'));

    for (const el of headerElements) {
      let line = (el.textContent || '').trim();
      if (title && line.startsWith(title)) {
        line = line.slice(title.length).trim();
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

  // Panel sections & rows extraction (Strategy P)
  const sections = findPanelSections(root);
  const panelSections = sections.map((s) => ({
    title: s.title,
    rowCount: s.rows.length,
  }));
  const panelRows = sections.flatMap((s) => s.rows);
  const panelFound = sections.length > 0 && panelRows.length > 0;

  // Embedded JSON Scripts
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

  return {
    url,
    title,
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

/**
 * Compact debug dumper that walks only the panel sections and logs rows,
 * href hosts, iconSigs, and classification decisions.
 */
export function dumpFbRegion(
  root: Document = document,
  parsedResult?: FbDetailResult
): string {
  const lines: string[] = [];
  const currentUrl = typeof window !== 'undefined' ? window.location.href : '';
  lines.push(
    `[LeadScraper][FB][DUMP] url: ${currentUrl} at ${new Date().toISOString()}`
  );

  const sections = findPanelSections(root);
  lines.push(`Panel Sections Found: ${sections.length}`);

  for (const sec of sections) {
    lines.push(`\n[Section] ${sec.title} (${sec.rows.length} rows):`);
    for (const r of sec.rows) {
      let maskedText = r.text;
      if (validatePhone(r.text)) maskedText = maskPhone(r.text);
      if (validateEmail(r.text)) maskedText = maskEmail(r.text);

      let hrefHost = '';
      if (r.href) {
        try {
          hrefHost = new URL(
            r.href.startsWith('//') ? 'https:' + r.href : r.href
          ).hostname;
        } catch {
          hrefHost = r.href.slice(0, 30);
        }
      }

      lines.push(
        `  • text: "${maskedText.slice(0, 50)}" | host: ${hrefHost || 'none'} | iconSig: ${
          r.iconSig || 'none'
        }`
      );
    }
  }

  if (parsedResult) {
    lines.push('\n--- Lead Extraction Summary ---');
    lines.push(`ok: ${parsedResult.ok}, panelFound: ${parsedResult.panelFound}`);
    if (parsedResult.lead) {
      lines.push(
        `name: ${parsedResult.lead.name}, phone: ${maskPhone(
          parsedResult.lead.phone
        )}, email: ${maskEmail(parsedResult.lead.email)}, website: ${
          parsedResult.lead.website
        }, address: ${parsedResult.lead.address || ''}, whatsapp: ${
          parsedResult.lead.whatsapp || ''
        }, instagram: ${parsedResult.lead.instagram || ''}`
      );
    }
    if (parsedResult.debug?.strategiesUsed) {
      lines.push(
        `strategies: ${JSON.stringify(parsedResult.debug.strategiesUsed)}`
      );
    }
  }

  const dumpStr = lines.join('\n');
  console.log(dumpStr);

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
export async function scrapeFbDetailPage(): Promise<FbDetailResult> {
  const hydrationStatus = await waitForFbHydration();
  if (hydrationStatus === 'blocked') {
    const blockReason = checkBlockStatus() || 'login';
    return { ok: false, reason: blockReason, panelFound: false };
  }
  if (hydrationStatus === 'panel_not_found') {
    return { ok: false, reason: 'panel_not_found', panelFound: false };
  }

  const signals = collectFbDetailSignals();
  const result = parseFbDetail(signals);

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
