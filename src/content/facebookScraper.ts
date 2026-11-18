import type { Lead, KnownLeads, ExtractionLimit } from '@/types/lead';
import { generateLeadId } from '@/types/lead';
import {
  jitter,
  sleep,
  parseCardName,
  saveLead,
} from './domUtils';
import {
  extractInstagram,
  extractLinkedIn,
  extractWhatsApp,
  isInternalGoogleDomain,
  isSocialSharingOrExcluded,
} from '@/lib/url';
import type { FbDetailResult } from './facebookDetail';
import {
  validatePhone,
  validateEmail,
  validateWebsite,
  validateAddress,
  isGenericFbName,
} from './facebookDetail';

// Section 3: Save Pages that have no contact details (name + Facebook URL)
export const FB_SAVE_LEADS_WITHOUT_CONTACT = true;

export interface Candidate {
  pageUrl: string;
  pageKey: string;
  nameHint?: string;
  addressHint?: string;
  attempts?: number;
}

// ── Section 1: Reserved Segment Parsing & Exact Facebook URL Matching ───────

export const FB_RESERVED_FIRST_SEGMENTS = new Set([
  'search',
  'groups',
  'events',
  'event',
  'marketplace',
  'watch',
  'gaming',
  'photo',
  'photos',
  'hashtag',
  'share',
  'sharer',
  'sharer.php',
  'dialog',
  'login',
  'login.php',
  'recover',
  'help',
  'settings',
  'notifications',
  'messages',
  'stories',
  'story.php',
  'reel',
  'reels',
  'bookmarks',
  'fundraisers',
  'ads',
  'policies',
  'terms',
  'privacy',
  'legal',
  'careers',
  'checkpoint',
  'home',
  'home.php',
  'index',
  'about',
  'business',
  'permalink.php',
  'media',
  'video',
  'videos',
  'live',
  'friends',
  'memories',
  'saved',
  'offers',
  'jobs',
  'places',
  'public',
  'pg',
  'lite',
  'flx',
  'l.php',
  'plugins',
  'tr',
  'ajax',
  'api',
]);

export const FB_PAGE_TAB_SEGMENTS = new Set([
  'about',
  'posts',
  'photos',
  'videos',
  'reels',
  'reviews',
  'services',
  'community',
  'mentions',
  'followers',
  'following',
  'photos_by',
  'shop',
  'offers',
  'events',
  'groups',
  'map',
]);

export interface ParsedFbPage {
  key: string;
  canonical: string;
  kind: 'id' | 'slug';
}

export function parseFbPageUrl(raw: string): ParsedFbPage | null {
  if (!raw) return null;
  let u: URL;
  try {
    const t = raw.trim();
    u = new URL(
      t.startsWith('/')
        ? 'https://www.facebook.com' + t
        : t.startsWith('//')
        ? 'https:' + t
        : t
    );
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase();
  if (
    !(
      host === 'facebook.com' ||
      host.endsWith('.facebook.com') ||
      host === 'fb.com' ||
      host.endsWith('.fb.com')
    )
  ) {
    return null;
  }

  const segs = u.pathname
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);
  if (segs.length === 0) return null;
  const first = segs[0].toLowerCase();

  // profile.php?id=123
  if (first === 'profile.php') {
    const id = u.searchParams.get('id');
    return id && /^\d+$/.test(id)
      ? {
          kind: 'id',
          key: `id:${id}`,
          canonical: `https://www.facebook.com/profile.php?id=${id}`,
        }
      : null;
  }
  // /people/<name>/<id>
  if (first === 'people' && segs.length >= 2) {
    const last = segs[segs.length - 1];
    const m = last.match(/(\d{5,})$/);
    return {
      kind: m ? 'id' : 'slug',
      key: m ? `id:${m[1]}` : `slug:${last.toLowerCase()}`,
      canonical: `https://www.facebook.com/${segs.join('/')}`,
    };
  }
  // /pages/...
  if (first === 'pages' && segs.length >= 2) {
    const last = segs[segs.length - 1];
    const m = last.match(/(\d{5,})$/);
    return {
      kind: m ? 'id' : 'slug',
      key: m ? `id:${m[1]}` : `slug:${last.toLowerCase()}`,
      canonical: `https://www.facebook.com/${segs.join('/')}`,
    };
  }
  // /p/<Name>-<id>
  if (first === 'p' && segs.length >= 2) {
    const m = segs[1].match(/(\d{8,})$/);
    return {
      kind: m ? 'id' : 'slug',
      key: m ? `id:${m[1]}` : `slug:${segs[1].toLowerCase()}`,
      canonical: `https://www.facebook.com/p/${segs[1]}`,
    };
  }
  // /<vanity> or /<vanity>/<tab>
  if (
    !FB_RESERVED_FIRST_SEGMENTS.has(first) &&
    /^[A-Za-z0-9._-]{3,}$/.test(segs[0])
  ) {
    if (
      segs.length === 1 ||
      (segs.length === 2 && FB_PAGE_TAB_SEGMENTS.has(segs[1].toLowerCase()))
    ) {
      return {
        kind: 'slug',
        key: `slug:${first}`,
        canonical: `https://www.facebook.com/${segs[0]}`,
      };
    }
  }
  return null;
}

export function isPageLikeUrl(url: string): boolean {
  return parseFbPageUrl(url) !== null;
}

export function isFacebookSystemLink(url: string): boolean {
  if (!url || url === '#' || url.startsWith('javascript:')) return true;
  try {
    const t = url.trim();
    const u = new URL(
      t.startsWith('/')
        ? 'https://www.facebook.com' + t
        : t.startsWith('//')
        ? 'https:' + t
        : t
    );
    const host = u.hostname.toLowerCase();
    const isFb =
      host === 'facebook.com' ||
      host.endsWith('.facebook.com') ||
      host === 'fb.com' ||
      host.endsWith('.fb.com');
    if (!isFb) return false;
    return parseFbPageUrl(url) === null;
  } catch {
    return false;
  }
}

export function cleanFacebookPageUrl(rawUrl: string): string {
  return parseFbPageUrl(rawUrl)?.canonical ?? '';
}

export function prettifySlug(url: string): string {
  const p = parseFbPageUrl(url);
  if (!p) return '';
  if (p.kind === 'slug') {
    const slug = p.key.replace(/^slug:/, '');
    return slug
      .split(/[._-]+/)
      .filter(Boolean)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
      .join(' ');
  }
  return '';
}

// ── Unwrap Facebook Outbound Link (l.facebook.com/l.php?u=...) ───────────────
export function unwrapFacebookOutboundUrl(rawUrl: string): string {
  if (!rawUrl) return '';
  try {
    let target = rawUrl.trim();
    if (target.startsWith('//')) {
      target = 'https:' + target;
    }
    const parsed = new URL(target);
    const host = parsed.hostname.toLowerCase();
    if (
      (host.includes('facebook.com') || host.includes('fb.com')) &&
      (parsed.pathname === '/l.php' ||
        parsed.pathname.endsWith('/l.php') ||
        parsed.pathname.includes('/flx/warn'))
    ) {
      const u = parsed.searchParams.get('u');
      if (u) return decodeURIComponent(u);
    }
  } catch {
    // ignore
  }
  return rawUrl;
}

// ── Extract Data from a Facebook Search Result Card (Strict / Unit-testable) ─
export function extractFromFacebookCard(card: Element): Lead | null {
  if (!card) return null;

  // 1. Identify the Page Anchor
  const anchors = Array.from(
    card.querySelectorAll<HTMLAnchorElement>('a[href]')
  );
  const pageAnchor =
    anchors.find((a) => {
      const href = a.getAttribute('href') || a.href || '';
      if (!href || href === '#' || href.startsWith('javascript:')) return false;
      if (isFacebookSystemLink(href)) return false;
      return (
        (href.includes('facebook.com/') || href.startsWith('/')) &&
        !href.includes('/search/') &&
        (a.getAttribute('role') === 'link' ||
          a.querySelector('h2, h3, strong, span[dir="auto"]'))
      );
    }) ||
    anchors.find((a) => {
      const href = a.getAttribute('href') || a.href || '';
      return (
        (href.includes('facebook.com/') || href.startsWith('/')) &&
        !isFacebookSystemLink(href) &&
        !href.includes('/search/')
      );
    });

  if (!pageAnchor) return null;

  const rawPageHref = pageAnchor.getAttribute('href') || pageAnchor.href || '';
  const pageUrl = cleanFacebookPageUrl(rawPageHref);
  if (!pageUrl) return null;

  // 2. Extract Business / Page Name
  const headingEl =
    card.querySelector('h2, h3, [role="heading"]') ||
    pageAnchor.querySelector('h2, h3, strong, span[dir="auto"]') ||
    pageAnchor;

  let rawName = headingEl?.textContent?.trim() || '';
  if (!rawName) {
    rawName = pageAnchor.getAttribute('aria-label') || '';
  }
  const name = parseCardName(rawName);
  if (!name || name.length < 2) return null;

  // 3. Scan Anchors for strictly validated Phone, Email, Socials & Website
  let phone = '';
  let email = '';
  let website = '';
  let address = '';
  let whatsapp: string | undefined;
  let instagram: string | undefined;
  let linkedin: string | undefined;

  for (const a of anchors) {
    const href = a.getAttribute('href') || a.href || '';
    if (!href) continue;

    if (href.startsWith('tel:') && !phone) {
      const rawTel = href.replace(/^tel:/i, '').trim();
      const v = validatePhone(rawTel);
      if (v) phone = v;
    }

    if (href.startsWith('mailto:') && !email) {
      const rawMail = href.replace(/^mailto:/i, '').split('?')[0].trim();
      const v = validateEmail(rawMail);
      if (v) email = v;
    }

    const wa = extractWhatsApp(href);
    if (wa && !whatsapp) {
      whatsapp = wa;
      if (!phone) {
        const digits = wa.replace(/\D/g, '');
        if (digits.length >= 7) phone = digits;
      }
    }

    const ig = extractInstagram(href);
    if (ig && !instagram) instagram = ig;

    const li = extractLinkedIn(href);
    if (li && !linkedin) linkedin = li;

    const unwrapped = unwrapFacebookOutboundUrl(href);
    if (
      unwrapped &&
      /^https?:\/\//i.test(unwrapped) &&
      !isInternalGoogleDomain(unwrapped) &&
      !isSocialSharingOrExcluded(unwrapped)
    ) {
      const v = validateWebsite(unwrapped);
      if (v && !website) website = v;
    }
  }

  // 4. Extract Address & Snippets with strict validation
  const textElements = Array.from(
    card.querySelectorAll('span[dir="auto"], div[dir="auto"]')
  )
    .map((el) => el.textContent?.trim() || '')
    .filter(Boolean);

  if (textElements.length === 0 && card.textContent) {
    const rawLines = card.textContent.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    textElements.push(...rawLines);
  }

  for (const text of textElements) {
    if (text === name || text === rawName) continue;

    const segments = text.split(/[·•|]/).map((s) => s.trim()).filter(Boolean);
    for (const seg of segments) {
      const isLocation =
        /\b(?:dhaka|chittagong|sylhet|rajshahi|khulna|barisal|rangpur|mymensingh|comilla|mirpur|gulshan|banani|dhanmondi|uttara|mohammadpur|road|street|st|lane|ave|avenue|sector|block|bd|bangladesh)\b/i.test(
          seg
        ) || /(?:ঢাকা|মিরপুর|গুলশান|বনানী|ধানমন্ডি|উত্তরা|রোড|ব্লক|সেক্টর)/.test(seg);

      const isMeta =
        seg.includes('followers') ||
        seg.includes('likes') ||
        seg.includes('following') ||
        seg.toLowerCase().includes('closed') ||
        seg.toLowerCase().includes('open');

      if (isLocation && !isMeta && !address) {
        const v = validateAddress(seg);
        if (v) address = v;
      }

      // Check strictly validated phone or email in segments
      if (!phone && !isMeta) {
        const vPhone = validatePhone(seg, text);
        if (vPhone) phone = vPhone;
      }
      if (!email) {
        const vEmail = validateEmail(seg);
        if (vEmail) email = vEmail;
      }
    }
  }

  return {
    id: generateLeadId(),
    source: 'Facebook',
    name,
    phone,
    email,
    website,
    address: address || undefined,
    facebook: pageUrl,
    whatsapp: whatsapp || undefined,
    instagram: instagram || undefined,
    linkedin: linkedin || undefined,
  };
}

// ── Locate Facebook Result Cards in the DOM ──────────────────────────────────
export function findFacebookCards(root: ParentNode = document): Element[] {
  const cardSelectors = [
    'div[role="feed"] > div',
    'div[role="article"]',
    'div[data-pagelet*="Search"] > div',
    'div[data-pagelet*="Search"] div[role="feed"] > div',
    'div[data-visualcompletion="ignore-dynamic-rendering"]',
  ];

  for (const sel of cardSelectors) {
    const els = Array.from(root.querySelectorAll(sel));
    const valid = els.filter((el) => {
      const a = el.querySelector('a[href*="facebook.com/"], a[href^="/"]');
      return !!a && !isFacebookSystemLink(a.getAttribute('href') || '');
    });
    if (valid.length > 0) return valid;
  }

  const pageLinks = Array.from(
    root.querySelectorAll<HTMLAnchorElement>(
      'a[role="link"], a[href*="/pages/"]'
    )
  ).filter((a) => {
    const h = a.getAttribute('href') || '';
    return h && !isFacebookSystemLink(h) && !h.includes('/search/');
  });

  const cards: Element[] = [];
  const seen = new Set<Element>();

  for (const link of pageLinks) {
    let cur: Element | null = link;
    let cardWrapper: Element | null = null;
    for (let depth = 0; depth < 6 && cur; depth++) {
      if (
        cur.getAttribute('role') === 'article' ||
        cur.parentElement?.getAttribute('role') === 'feed'
      ) {
        cardWrapper = cur;
        break;
      }
      cur = cur.parentElement;
    }
    const finalCard =
      cardWrapper || link.closest('div[role="feed"] > div') || link.parentElement;
    if (finalCard && !seen.has(finalCard)) {
      seen.add(finalCard);
      cards.push(finalCard);
    }
  }

  return cards;
}

// ── Harvest Candidate URLs From Results Feed (Step 2: Key-based deduplication) ───
export function harvestCandidates(
  root: ParentNode = document,
  queue: Candidate[],
  seenKeys: Set<string>,
  knownPageKeys: Set<string>,
  metrics?: { skippedKnownKey?: number; skippedNotPageUrl?: number }
): number {
  const feed =
    root.querySelector('div[role="feed"]') ||
    root.querySelector('div[role="main"]') ||
    root;

  const cards = findFacebookCards(feed);
  let addedCount = 0;

  for (const card of cards) {
    const anchors = Array.from(card.querySelectorAll<HTMLAnchorElement>('a[href]'));
    let validAnchor: HTMLAnchorElement | null = null;
    let parsedPage: ParsedFbPage | null = null;

    for (const a of anchors) {
      if (a.hasAttribute('data-lead-processed')) continue;
      const rawHref = a.getAttribute('href') || a.href || '';
      if (!rawHref || rawHref === '#' || rawHref.startsWith('javascript:')) continue;
      const p = parseFbPageUrl(rawHref);
      if (p) {
        validAnchor = a;
        parsedPage = p;
        break;
      }
    }

    if (!validAnchor || !parsedPage) {
      if (metrics && anchors.length > 0) {
        metrics.skippedNotPageUrl = (metrics.skippedNotPageUrl || 0) + 1;
      }
      continue;
    }
    validAnchor.setAttribute('data-lead-processed', 'true');

    const pageKey = parsedPage.key;
    if (seenKeys.has(pageKey)) continue;
    seenKeys.add(pageKey);

    if (knownPageKeys.has(pageKey)) {
      if (metrics) {
        metrics.skippedKnownKey = (metrics.skippedKnownKey || 0) + 1;
      }
      continue;
    }

    // Name hint from card heading
    const headingEl =
      card.querySelector('h2, h3, [role="heading"]') ||
      validAnchor.querySelector('h2, h3, strong, span[dir="auto"]') ||
      validAnchor;
    const rawName =
      headingEl?.textContent?.trim() || validAnchor.getAttribute('aria-label') || '';
    const nameHint = parseCardName(rawName);

    // Address hint from card text
    let addressHint: string | undefined;
    const textEls = Array.from(
      card.querySelectorAll('span[dir="auto"], div[dir="auto"]')
    );
    for (const el of textEls) {
      const text = el.textContent?.trim() || '';
      const segments = text.split(/[·•|]/).map((s) => s.trim());
      for (const seg of segments) {
        const isLoc =
          /\b(?:dhaka|chittagong|sylhet|rajshahi|khulna|barisal|rangpur|mymensingh|comilla|mirpur|gulshan|banani|dhanmondi|uttara|mohammadpur|road|street|st|lane|ave|avenue|sector|block|bd|bangladesh)\b/i.test(
            seg
          ) || /(?:ঢাকা|মিরপুর|গুলশান|বনানী|ধানমন্ডি|উত্তরা|রোড|ব্লক|সেক্টর)/.test(seg);
        const isMeta =
          seg.includes('followers') ||
          seg.includes('likes') ||
          seg.includes('following') ||
          seg.toLowerCase().includes('open') ||
          seg.toLowerCase().includes('closed');
        if (isLoc && !isMeta) {
          addressHint = seg;
          break;
        }
      }
      if (addressHint) break;
    }

    queue.push({
      pageUrl: parsedPage.canonical,
      pageKey,
      nameHint: nameHint || undefined,
      addressHint,
      attempts: 0,
    });
    addedCount++;
  }

  // Fallback if cards were not detected: scan anchors directly
  if (cards.length === 0) {
    const anchors = Array.from(feed.querySelectorAll<HTMLAnchorElement>('a[href]'));
    for (const a of anchors) {
      if (a.hasAttribute('data-lead-processed')) continue;
      a.setAttribute('data-lead-processed', 'true');
      const rawHref = a.getAttribute('href') || a.href || '';
      if (!rawHref || rawHref === '#' || rawHref.startsWith('javascript:')) continue;
      const parsed = parseFbPageUrl(rawHref);
      if (!parsed) {
        if (metrics) {
          metrics.skippedNotPageUrl = (metrics.skippedNotPageUrl || 0) + 1;
        }
        continue;
      }

      if (seenKeys.has(parsed.key)) continue;
      seenKeys.add(parsed.key);

      if (knownPageKeys.has(parsed.key)) {
        if (metrics) {
          metrics.skippedKnownKey = (metrics.skippedKnownKey || 0) + 1;
        }
        continue;
      }

      const headingEl =
        a.querySelector('h2, h3, [role="heading"], strong, span[dir="auto"]') ||
        a.closest('div[role="article"], div[role="feed"] > div')?.querySelector('h2, h3, [role="heading"]') ||
        a;
      const rawName = headingEl?.textContent?.trim() || a.getAttribute('aria-label') || '';
      const nameHint = parseCardName(rawName);

      queue.push({
        pageUrl: parsed.canonical,
        pageKey: parsed.key,
        nameHint: nameHint || undefined,
        attempts: 0,
      });
      addedCount++;
    }
  }

  return addedCount;
}

// ── Check if Lead is Actionable ─────────────────────────────────────────────
export function isActionable(lead: Lead): boolean {
  return Boolean(
    lead.phone ||
    lead.email ||
    lead.whatsapp ||
    lead.website ||
    lead.instagram ||
    lead.linkedin
  );
}

// ── Build Merged Lead Object (Step 6.5 & 7.4) ───────────────────────────────
export function buildLead(c: Candidate, res: FbDetailResult): Lead {
  const detail = res.lead;
  const canonicalUrl = cleanFacebookPageUrl(c.pageUrl);

  const detailName =
    detail?.name && !isGenericFbName(detail.name) ? detail.name : '';
  const hint = c.nameHint && !isGenericFbName(c.nameHint) ? c.nameHint : '';
  const slugName = prettifySlug(c.pageUrl);
  const name = detailName || hint || slugName;

  const phone = detail?.phone || '';
  const email = detail?.email || '';
  const website = detail?.website || ''; // Preserves '' if no external website exists

  // detail?.address first; fallback to c.addressHint ONLY if panel was not found
  const address = detail?.address || (!res.panelFound ? c.addressHint : undefined);

  const whatsapp = detail?.whatsapp;
  const instagram = detail?.instagram;
  const linkedin = detail?.linkedin;

  return {
    id: generateLeadId(),
    source: 'Facebook',
    name,
    phone,
    email,
    website,
    address,
    facebook: canonicalUrl,
    whatsapp,
    instagram,
    linkedin,
  };
}

// ── Request Detail Scrape with Hard Timeout ─────────────────────────────────
function requestDetail(
  pageUrl: string,
  nameHint?: string
): Promise<FbDetailResult> {
  return new Promise((resolve) => {
    let completed = false;
    const timer = setTimeout(() => {
      if (!completed) {
        completed = true;
        resolve({ ok: false, reason: 'timeout' });
      }
    }, 60000);

    chrome.runtime.sendMessage(
      { action: 'FB_OPEN_AND_SCRAPE', url: pageUrl, nameHint },
      (res) => {
        if (!completed) {
          completed = true;
          clearTimeout(timer);
          if (chrome.runtime.lastError || !res) {
            resolve({
              ok: false,
              reason: chrome.runtime.lastError?.message || 'request_failed',
            });
          } else {
            resolve(res);
          }
        }
      }
    );
  });
}

// ── Main Facebook Orchestrator (Search Tab) ─────────────────────────────────
export async function scrapeFacebookPages(
  isActive: () => boolean,
  knownLeads?: KnownLeads,
  limit: ExtractionLimit = 0
) {
  console.log('[LeadScraper][FB] Starting Facebook orchestrator. Limit:', limit);

  const queue: Candidate[] = [];
  const seenKeys = new Set<string>();
  const knownPageKeys = new Set<string>();

  for (const entry of knownLeads?.websites ?? []) {
    const p = parseFbPageUrl(entry);
    if (p) knownPageKeys.add(p.key);
  }

  let discovered = 0;
  const metrics = { skippedKnownKey: 0, skippedNotPageUrl: 0 };
  let opened = 0;
  let savedWithContact = 0;
  let savedNoContact = 0;
  let merged = 0;
  let retried = 0;
  const failed: Record<string, number> = {};
  let blocked = 0;
  let consecutiveBlocks = 0;

  // Let initial search results render
  await sleep(2500);

  const feedContainer =
    document.querySelector('div[role="feed"]') ||
    document.querySelector('div[role="main"]') ||
    document.body;

  // Continuous harvesting via MutationObserver
  let debounceTimer: any = null;
  const observer = new MutationObserver(() => {
    if (!isActive()) return;
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      if (!isActive()) return;
      const count = harvestCandidates(feedContainer, queue, seenKeys, knownPageKeys, metrics);
      discovered += count;
    }, 300);
  });

  try {
    observer.observe(feedContainer, { childList: true, subtree: true });
  } catch (e) {
    console.warn('[LeadScraper][FB] MutationObserver observe failed:', e);
  }

  // Initial harvest
  const initCount = harvestCandidates(feedContainer, queue, seenKeys, knownPageKeys, metrics);
  discovered += initCount;

  let isEndOfFeed = false;
  let producerRunning = true;
  let consecutiveEmptyScrolls = 0;
  let lastScrollHeight = 0;

  // Step 4.2: Producer loop
  async function runProducer() {
    while (isActive() && !isEndOfFeed && producerRunning) {
      if (queue.length < 8) {
        const scrollDelta = Math.round(window.innerHeight * 0.8) || 600;
        window.scrollBy({ top: scrollDelta, behavior: 'smooth' });
        await jitter(2500, 3500);

        const currentHeight =
          document.documentElement.scrollHeight || document.body.scrollHeight;
        const prevSeenSize = seenKeys.size;
        const newlyHarvested = harvestCandidates(feedContainer, queue, seenKeys, knownPageKeys);
        discovered += newlyHarvested;

        const hasProgressBar = !!feedContainer.querySelector('[role="progressbar"]');
        const heightGrew = currentHeight > lastScrollHeight;
        const keysGrew = seenKeys.size > prevSeenSize;

        if (!keysGrew && !heightGrew && !hasProgressBar) {
          consecutiveEmptyScrolls++;
          if (consecutiveEmptyScrolls >= 8) {
            console.log(
              `[LeadScraper][FB] End of feed reached (8 consecutive empty scrolls). Discovered keys: ${seenKeys.size}`
            );
            isEndOfFeed = true;
            break;
          }
        } else {
          consecutiveEmptyScrolls = 0;
        }
        lastScrollHeight = currentHeight;
      } else {
        await sleep(1000);
      }
    }
  }

  const producerPromise = runProducer();

  try {
    while (isActive()) {
      if (queue.length === 0) {
        if (isEndOfFeed) {
          console.log('[LeadScraper][FB] Queue empty and end of feed reached. Done.');
          break;
        }
        await sleep(500);
        continue;
      }

      const candidate = queue.shift()!;
      if (!candidate.pageUrl) continue;

      opened++;
      console.log(
        `[LeadScraper][FB] Visiting Page detail (${opened}):`,
        candidate.pageUrl,
        candidate.nameHint ? `("${candidate.nameHint}")` : ''
      );

      const res = await requestDetail(candidate.pageUrl, candidate.nameHint);
      if (!isActive()) break;

      // Handle outcomes: Blocked, Transient, Valid
      const isBlocked =
        res?.reason === 'login' ||
        res?.reason === 'checkpoint' ||
        res?.reason === 'rate_limit';

      if (isBlocked) {
        blocked++;
        consecutiveBlocks++;
        if (consecutiveBlocks >= 2) {
          console.error(
            '[LeadScraper][FB] Consecutive blocks detected. Aborting run.'
          );
          chrome.runtime.sendMessage(
            {
              type: 'EXTRACTION_ERROR',
              message:
                'Facebook is limiting this session (login/checkpoint/rate limit). Wait a while, then retry with a lower limit.',
            },
            () => {
              if (chrome.runtime.lastError) {
                // ignore
              }
            }
          );
          return;
        }
        console.log('[LeadScraper][FB] Block signal received. Cooling down...');
        await jitter(30000, 60000);
        if ((candidate.attempts || 0) < 1) {
          queue.push({ ...candidate, attempts: (candidate.attempts || 0) + 1 });
        }
        continue;
      }

      consecutiveBlocks = 0;

      // Add pageId / canonical key to seenKeys
      if (candidate.pageUrl) {
        const parsed = parseFbPageUrl(candidate.pageUrl);
        if (parsed) seenKeys.add(parsed.key);
      }
      if (res?.pageId) {
        seenKeys.add(`id:${res.pageId}`);
      }

      // Check transient failure (retry up to 3 attempts total)
      const isTransient =
        !res?.ok &&
        (res?.reason === 'timeout' ||
          res?.reason === 'navigation_failed' ||
          res?.reason === 'no_content_script' ||
          res?.reason === 'name_not_found' ||
          (res?.reason === 'panel_not_found' && !res?.lead?.name));

      if (isTransient) {
        const attempts = (candidate.attempts || 0) + 1;
        if (attempts < 3) {
          retried++;
          console.log(
            `[LeadScraper][FB] Transient failure (${res?.reason || 'unknown'}) for ${candidate.pageUrl}. Retrying (attempt ${attempts + 1}/3)...`
          );
          await jitter(2000 * attempts, 4000 * attempts);
          queue.push({ ...candidate, attempts });
        } else {
          const reason = res?.reason || 'unknown';
          failed[reason] = (failed[reason] || 0) + 1;
          console.warn(
            `[LeadScraper][FB] Page failed after 3 attempts: ${candidate.pageUrl} (${reason})`
          );
        }
        continue;
      }

      const lead = buildLead(candidate, res);

      // Verify name is not generic
      if (!lead.name || isGenericFbName(lead.name)) {
        const attempts = (candidate.attempts || 0) + 1;
        if (attempts < 3) {
          retried++;
          await jitter(2000 * attempts, 4000 * attempts);
          queue.push({ ...candidate, attempts });
        } else {
          failed['name_not_found'] = (failed['name_not_found'] || 0) + 1;
          console.warn(
            `[LeadScraper][FB] Dropped lead with generic or missing name: ${candidate.pageUrl}`
          );
        }
        continue;
      }

      const hasContact = isActionable(lead);
      if (!hasContact && !FB_SAVE_LEADS_WITHOUT_CONTACT) {
        console.log(
          '[LeadScraper][FB] Skipped lead without contact details:',
          lead.name
        );
        continue;
      }

      let saveRes;
      try {
        saveRes = await saveLead(lead);
      } catch (saveErr: any) {
        console.error('[LeadScraper][FB] Fatal database save error:', saveErr?.message || saveErr);
        throw saveErr;
      }
      if (saveRes?.status === 'merged' || saveRes?.status === 'duplicate') {
        merged++;
        console.log(
          `[LeadScraper][FB] Merged lead: ${lead.name} ${saveRes.by ? `(by ${saveRes.by})` : ''}`
        );
      } else {
        if (hasContact) {
          savedWithContact++;
        } else {
          savedNoContact++;
        }
      }

      const totalSaved = savedWithContact + savedNoContact;
      console.log(
        `[LeadScraper][FB] Saved detail lead (${totalSaved}/${limit || 'All'}): ${lead.name}`
      );

      if (limit > 0 && totalSaved >= limit) {
        console.log(
          `[LeadScraper][FB] Target limit of ${limit} saved leads reached. Done.`
        );
        break;
      }

      // Humanized pacing
      await jitter(3500, 8000);
      if (totalSaved % 15 === 0 && totalSaved > 0) {
        console.log(
          '[LeadScraper][FB] Rest pause after 15 pages (20-40s)...'
        );
        await jitter(20000, 40000);
      }
    }
  } finally {
    producerRunning = false;
    observer.disconnect();
    if (debounceTimer) clearTimeout(debounceTimer);
    await producerPromise.catch(() => {});
  }

  const summary = {
    discovered,
    skippedKnownKey: metrics.skippedKnownKey,
    skippedNotPageUrl: metrics.skippedNotPageUrl,
    opened,
    savedWithContact,
    savedNoContact,
    merged,
    retried,
    failed,
    blocked,
  };

  console.log('[LeadScraper][FB] Final Run Summary:');
  console.table(summary);
  chrome.runtime.sendMessage({ type: 'FB_RUN_SUMMARY', summary }, () => {
    if (chrome.runtime.lastError) {
      // ignore
    }
  });
}
