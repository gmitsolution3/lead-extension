import type { Lead, KnownLeads, ExtractionLimit } from '@/types/lead';
import { generateLeadId } from '@/types/lead';
import {
  jitter,
  sleep,
  normalizeName,
  namesMatch,
  parseCardName,
  saveLead,
} from './domUtils';
import {
  extractInstagram,
  extractLinkedIn,
  extractWhatsApp,
  isInternalGoogleDomain,
  isSocialSharingOrExcluded,
  normalizeUrl,
} from '@/lib/url';
import type { FbDetailResult } from './facebookDetail';
import {
  validatePhone,
  validateEmail,
  validateWebsite,
  validateAddress,
  FB_ENABLE_ABOUT_FALLBACK,
} from './facebookDetail';

// Set to true if you wish to save Facebook Pages that have no phone, email, website, or social profiles
export const FB_SAVE_LEADS_WITHOUT_CONTACT = false;

export interface Candidate {
  pageUrl: string;
  nameHint?: string;
  addressHint?: string;
}

// ── Clean Facebook Page URL ─────────────────────────────────────────────────
export function cleanFacebookPageUrl(rawUrl: string): string {
  if (!rawUrl) return '';
  try {
    let target = rawUrl.trim();
    if (target.startsWith('/')) {
      target = 'https://www.facebook.com' + target;
    }
    const parsed = new URL(target);
    const host = parsed.hostname.toLowerCase();
    if (!host.includes('facebook.com') && !host.includes('fb.com')) {
      return '';
    }

    // Keep ?id= for profile.php
    if (parsed.pathname === '/profile.php') {
      const id = parsed.searchParams.get('id');
      return id
        ? `https://www.facebook.com/profile.php?id=${id}`
        : 'https://www.facebook.com/profile.php';
    }

    // Strip tracking parameters
    return `https://www.facebook.com${parsed.pathname}`.replace(/\/+$/, '');
  } catch {
    return rawUrl;
  }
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

// Filter out internal Facebook system / utility links
export function isFacebookSystemLink(url: string): boolean {
  if (!url) return true;
  const lower = url.toLowerCase();
  const excludedPaths = [
    '/sharer',
    '/dialog',
    '/login',
    '/recover',
    '/help',
    '/hashtag',
    '/policies',
    '/settings',
    '/photo',
    '/photos',
    '/watch',
    '/groups',
    '/ads',
    '/terms',
    '/privacy',
    '/messages',
    '/notifications',
    '/bookmarks',
    '/gaming',
    '/marketplace',
    '/events',
    '/fundraisers',
  ];
  return excludedPaths.some((p) => lower.includes(p));
}

// Check if a URL points to a Facebook Page profile / vanity
export function isPageLikeUrl(url: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (!host.includes('facebook.com') && !host.includes('fb.com')) return false;

    const path = parsed.pathname.toLowerCase().replace(/\/+$/, '');
    if (!path || path === '' || path === '/') return false;

    if (path === '/profile.php') {
      return Boolean(parsed.searchParams.get('id'));
    }

    if (isFacebookSystemLink(path)) return false;

    const excluded = [
      '/search',
      '/groups',
      '/events',
      '/marketplace',
      '/watch',
      '/gaming',
      '/photo',
      '/photos',
      '/hashtag',
      '/share',
      '/dialog',
      '/login',
      '/help',
      '/settings',
      '/notifications',
      '/messages',
      '/stories',
      '/reels',
      '/reel',
    ];
    if (excluded.some((p) => path.startsWith(p))) return false;

    if (
      path.startsWith('/people/') ||
      path.startsWith('/pages/') ||
      path.startsWith('/p/')
    ) {
      return true;
    }

    const segments = path.split('/').filter(Boolean);
    if (segments.length === 1) {
      const slug = segments[0];
      if (['home', 'index', 'about', 'privacy', 'terms', 'help'].includes(slug)) {
        return false;
      }
      return true;
    }

    return false;
  } catch {
    return false;
  }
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

// ── Harvest Candidate URLs From Results Feed ────────────────────────────────
export function harvestCandidates(
  root: ParentNode = document,
  queue: Candidate[],
  seen: Set<string>,
  knownPages: Set<string>,
  knownNames: Set<string>
): number {
  const feed =
    root.querySelector('div[role="feed"]') ||
    root.querySelector('div[role="main"]') ||
    root;

  const anchors = Array.from(feed.querySelectorAll<HTMLAnchorElement>('a[href]'));
  let addedCount = 0;

  for (const a of anchors) {
    if (a.hasAttribute('data-lead-processed')) continue;
    a.setAttribute('data-lead-processed', 'true');

    const rawHref = a.getAttribute('href') || a.href || '';
    if (!rawHref || rawHref === '#' || rawHref.startsWith('javascript:')) continue;
    if (isFacebookSystemLink(rawHref)) continue;

    const cleaned = cleanFacebookPageUrl(rawHref);
    if (!cleaned || !isPageLikeUrl(cleaned)) continue;

    const normUrl = normalizeUrl(cleaned);
    if (seen.has(normUrl)) continue;
    seen.add(normUrl);

    // Skip already saved pages before opening
    if (knownPages.has(normUrl)) {
      continue;
    }

    // Extract name hint
    const headingEl =
      a.querySelector('h2, h3, [role="heading"], strong, span[dir="auto"]') ||
      a.closest('div[role="article"], div[role="feed"] > div')?.querySelector(
        'h2, h3, [role="heading"]'
      ) ||
      a;
    const rawName =
      headingEl?.textContent?.trim() || a.getAttribute('aria-label') || '';
    const nameHint = parseCardName(rawName);

    // Skip if name is already known and we don't need to re-open
    if (
      nameHint &&
      knownNames.size > 0 &&
      Array.from(knownNames).some((kn) => namesMatch(kn, nameHint))
    ) {
      continue;
    }

    // Extract address hint from surrounding card
    let addressHint: string | undefined;
    const cardEl =
      a.closest('div[role="article"], div[role="feed"] > div') || a.parentElement;
    if (cardEl) {
      const textEls = Array.from(
        cardEl.querySelectorAll('span[dir="auto"], div[dir="auto"]')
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
            seg.includes('following');
          if (isLoc && !isMeta) {
            addressHint = seg;
            break;
          }
        }
        if (addressHint) break;
      }
    }

    queue.push({
      pageUrl: cleaned,
      nameHint: nameHint || undefined,
      addressHint,
    });
    addedCount++;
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

// ── Build Merged Lead Object ────────────────────────────────────────────────
export function buildLead(c: Candidate, res: FbDetailResult): Lead {
  const detail = res.lead;
  const canonicalUrl = cleanFacebookPageUrl(c.pageUrl);

  const name =
    (detail?.name && detail.name !== 'Facebook Business Page'
      ? detail.name
      : '') ||
    c.nameHint ||
    'Facebook Page';
  const phone = detail?.phone || '';
  const email = detail?.email || '';
  const website = detail?.website || ''; // Preserves '' if no external website exists
  const address = detail?.address || c.addressHint || undefined;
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
function requestDetail(pageUrl: string): Promise<FbDetailResult> {
  return new Promise((resolve) => {
    let completed = false;
    const timer = setTimeout(() => {
      if (!completed) {
        completed = true;
        resolve({ ok: false, reason: 'timeout' });
      }
    }, 60000);

    chrome.runtime.sendMessage(
      { action: 'FB_OPEN_AND_SCRAPE', url: pageUrl },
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
  const seen = new Set<string>();
  const knownPages = new Set<string>(
    (knownLeads?.websites ?? []).map(normalizeUrl)
  );
  const knownNames = new Set<string>(
    (knownLeads?.normalizedNames ?? []).map(normalizeName)
  );
  const knownPhones = new Set<string>(
    (knownLeads?.phoneDigits ?? []).map((d) => d.replace(/\D/g, ''))
  );

  let saved = 0;
  let failed = 0;
  let skippedNoContact = 0;
  let consecutiveBlocks = 0;
  let stalls = 0;
  let lastScrollHeight = 0;

  // Let initial search results render
  await sleep(2500);

  while (isActive()) {
    harvestCandidates(document, queue, seen, knownPages, knownNames);

    if (queue.length === 0) {
      window.scrollBy({ top: 600, behavior: 'smooth' });
      await jitter(1500, 2500);

      const newHeight =
        document.documentElement.scrollHeight || document.body.scrollHeight;
      if (newHeight === lastScrollHeight) {
        stalls++;
        if (stalls >= 5) {
          console.log('[LeadScraper][FB] End of feed reached (5 stalls). Stopping.');
          break;
        }
      } else {
        stalls = 0;
      }
      lastScrollHeight = newHeight;
      continue;
    }

    const candidate = queue.shift()!;
    if (!candidate.pageUrl) continue;

    console.log('[LeadScraper][FB] Visiting Page detail:', candidate.pageUrl);
    const res = await requestDetail(candidate.pageUrl);
    if (!isActive()) break;

    if (!res?.ok || (!res?.panelFound && !FB_ENABLE_ABOUT_FALLBACK)) {
      failed++;
      console.warn(
        `[LeadScraper][FB] Failed to read ${candidate.pageUrl}: ${res?.reason || 'panel_not_found'}`
      );
      if (
        res?.reason === 'login' ||
        res?.reason === 'checkpoint' ||
        res?.reason === 'rate_limit'
      ) {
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
                /* ignore */
              }
            }
          );
          return;
        }
        console.log('[LeadScraper][FB] Block signal received. Cooling down...');
        await jitter(30000, 60000);
      }
      continue; // Never save unverified leads
    }

    consecutiveBlocks = 0;
    const lead = buildLead(candidate, res);

    if (!isActionable(lead) && !FB_SAVE_LEADS_WITHOUT_CONTACT) {
      skippedNoContact++;
      console.log(
        '[LeadScraper][FB] Skipped lead without contact details:',
        lead.name
      );
      continue;
    }

    // In-session deduplication against known leads
    const phoneDigits = (lead.phone || '').replace(/\D/g, '');
    if (phoneDigits.length >= 7 && knownPhones.has(phoneDigits)) {
      console.log(
        '[LeadScraper][FB] Skipping duplicate phone in session:',
        lead.name
      );
      continue;
    }

    if (phoneDigits.length >= 7) knownPhones.add(phoneDigits);
    if (lead.name) knownNames.add(normalizeName(lead.name));
    if (lead.facebook) knownPages.add(normalizeUrl(lead.facebook));

    saveLead(lead);
    saved++;
    console.log(
      `[LeadScraper][FB] Saved detail lead (${saved}/${limit || 'All'}):`,
      lead.name
    );

    if (limit > 0 && saved >= limit) {
      console.log(
        `[LeadScraper][FB] Target limit of ${limit} saved leads reached. Done.`
      );
      break;
    }

    // Humanized pacing
    await jitter(3500, 8000);
    if (saved % 15 === 0) {
      console.log(
        '[LeadScraper][FB] Rest pause after 15 pages (20-40s)...'
      );
      await jitter(20000, 40000);
    }
  }

  console.log(
    `[LeadScraper][FB] extraction finished summary: saved=${saved}, failed=${failed}, skippedNoContact=${skippedNoContact}, blocked=${consecutiveBlocks}`
  );
}
