import type { Lead, KnownLeads, ExtractionLimit } from '@/types/lead';
import { generateLeadId } from '@/types/lead';
import {
  jitter,
  sleep,
  PHONE_REGEX,
  EMAIL_REGEX,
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
} from '@/lib/url';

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
      return id ? `https://www.facebook.com/profile.php?id=${id}` : 'https://www.facebook.com/profile.php';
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
      (parsed.pathname === '/l.php' || parsed.pathname.endsWith('/l.php') || parsed.pathname.includes('/flx/warn'))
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
function isFacebookSystemLink(url: string): boolean {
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

// ── Extract Data from a Facebook Search Result Card ──────────────────────────
export function extractFromFacebookCard(card: Element): Lead | null {
  if (!card) return null;

  // 1. Identify the Page Anchor
  const anchors = Array.from(card.querySelectorAll<HTMLAnchorElement>('a[href]'));
  const pageAnchor = anchors.find((a) => {
    const href = a.getAttribute('href') || a.href || '';
    if (!href || href === '#' || href.startsWith('javascript:')) return false;
    if (isFacebookSystemLink(href)) return false;
    // Prefer anchors pointing to page paths
    return (
      (href.includes('facebook.com/') || href.startsWith('/')) &&
      !href.includes('/search/') &&
      (a.getAttribute('role') === 'link' || a.querySelector('h2, h3, strong, span[dir="auto"]'))
    );
  }) || anchors.find((a) => {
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

  // 3. Scan Text, Snippets, Category, Phone, Email & Address
  const cardText = card.textContent || '';
  let phone = '';
  let email = '';
  let website = '';
  let address = '';
  let whatsapp: string | undefined;
  let instagram: string | undefined;
  let linkedin: string | undefined;

  // Phone regex on full card text
  const phoneMatches = cardText.match(PHONE_REGEX);
  if (phoneMatches) {
    const valid = phoneMatches.find((p) => {
      const d = p.replace(/\D/g, '');
      return d.length >= 7 && d.length <= 15;
    });
    if (valid) phone = valid.trim();
  }

  // Email regex on card text
  const emailMatches = cardText.match(EMAIL_REGEX);
  if (emailMatches) {
    email = emailMatches[0].trim();
  }

  // 4. Inspect Anchors for Tel, Mailto, WhatsApp, Socials & External Website
  for (const a of anchors) {
    const href = a.getAttribute('href') || a.href || '';
    if (!href) continue;

    // Tel
    if (href.startsWith('tel:') && !phone) {
      phone = href.replace(/^tel:/i, '').trim();
    }

    // Mailto
    if (href.startsWith('mailto:') && !email) {
      email = href.replace(/^mailto:/i, '').split('?')[0].trim();
    }

    // WhatsApp
    const wa = extractWhatsApp(href);
    if (wa && !whatsapp) {
      whatsapp = wa;
      if (!phone) {
        const digits = wa.replace(/\D/g, '');
        if (digits.length >= 7) phone = digits;
      }
    }

    // Instagram
    const ig = extractInstagram(href);
    if (ig && !instagram) {
      instagram = ig;
    }

    // LinkedIn
    const li = extractLinkedIn(href);
    if (li && !linkedin) {
      linkedin = li;
    }

    // External Website
    const unwrapped = unwrapFacebookOutboundUrl(href);
    if (
      unwrapped &&
      /^https?:\/\//i.test(unwrapped) &&
      !isInternalGoogleDomain(unwrapped) &&
      !isSocialSharingOrExcluded(unwrapped)
    ) {
      const lower = unwrapped.toLowerCase();
      const isFbOrMeta =
        lower.includes('facebook.com') ||
        lower.includes('fb.com') ||
        lower.includes('meta.com') ||
        lower.includes('instagram.com') ||
        lower.includes('whatsapp.com');

      if (!isFbOrMeta && !website) {
        website = unwrapped;
      }
    }
  }

  // 5. Extract Address & Category from metadata / snippets
  const textElements = Array.from(card.querySelectorAll('span[dir="auto"], div[dir="auto"]'))
    .map((el) => el.textContent?.trim() || '')
    .filter(Boolean);

  for (const text of textElements) {
    if (text === name || text === rawName) continue;

    // Check for delimiter-separated segments: e.g. "Pet store · Mirpur, Dhaka · 01784000999"
    const segments = text.split(/[·•|]/).map((s) => s.trim()).filter(Boolean);
    for (const seg of segments) {
      // Look for address indicators (Dhaka, Road, Street, Ave, Sector, Block, Bangladesh, etc.)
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
        address = seg;
      }
    }
  }

  return {
    id: generateLeadId(),
    source: 'Facebook',
    name,
    phone,
    email,
    website, // Preserves '' if no external website exists (crucial prospect invariant)
    address: address || undefined,
    facebook: pageUrl,
    whatsapp: whatsapp || undefined,
    instagram: instagram || undefined,
    linkedin: linkedin || undefined,
  };
}

// ── Locate Facebook Result Cards in the DOM ──────────────────────────────────
export function findFacebookCards(root: ParentNode = document): Element[] {
  // Try targeted feed / article / search pagelet containers
  const cardSelectors = [
    'div[role="feed"] > div',
    'div[role="article"]',
    'div[data-pagelet*="Search"] > div',
    'div[data-pagelet*="Search"] div[role="feed"] > div',
    'div[data-visualcompletion="ignore-dynamic-rendering"]',
  ];

  for (const sel of cardSelectors) {
    const els = Array.from(root.querySelectorAll(sel));
    // Filter to elements that contain at least one anchor with facebook link
    const valid = els.filter((el) => {
      const a = el.querySelector('a[href*="facebook.com/"], a[href^="/"]');
      return !!a && !isFacebookSystemLink(a.getAttribute('href') || '');
    });
    if (valid.length > 0) return valid;
  }

  // Fallback: Find cards by walking up from candidate page links
  const pageLinks = Array.from(
    root.querySelectorAll<HTMLAnchorElement>('a[role="link"], a[href*="/pages/"]')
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
    const finalCard = cardWrapper || link.closest('div[role="feed"] > div') || link.parentElement;
    if (finalCard && !seen.has(finalCard)) {
      seen.add(finalCard);
      cards.push(finalCard);
    }
  }

  return cards;
}

// ── Main Facebook Scraper Engine ─────────────────────────────────────────────
export async function scrapeFacebookPages(
  isActive: () => boolean,
  knownLeads?: KnownLeads,
  limit: ExtractionLimit = 0
) {
  console.log('[LeadScraper][FB] Starting Facebook Pages extraction. Limit:', limit);

  const knownPhoneDigitsSet = new Set<string>(
    (knownLeads?.phoneDigits || []).map((d) => d.replace(/\D/g, ''))
  );
  const knownNamesSet = new Set<string>((knownLeads?.normalizedNames || []).map(normalizeName));

  let newlyCollectedCount = 0;
  let consecutiveStalls = 0;
  let lastScrollHeight = 0;

  // Wait for initial content to populate
  await sleep(2500);

  while (isActive()) {
    const cards = findFacebookCards();
    let processedInThisBatch = 0;

    for (const card of cards) {
      if (!isActive()) break;

      // Check if limit already satisfied
      if (limit > 0 && newlyCollectedCount >= limit) {
        console.log(`[LeadScraper][FB] Target limit of ${limit} reached. Stopping.`);
        return;
      }

      if (card.hasAttribute('data-lead-processed')) {
        continue;
      }
      card.setAttribute('data-lead-processed', 'true');

      const lead = extractFromFacebookCard(card);
      if (!lead || !lead.name) continue;

      // Fast-skipping known leads
      const normName = normalizeName(lead.name);
      const phoneDigits = (lead.phone || '').replace(/\D/g, '');

      const isNameKnown = Array.from(knownNamesSet).some((k) => namesMatch(k, lead.name));
      const isPhoneKnown = phoneDigits.length >= 7 && knownPhoneDigitsSet.has(phoneDigits);

      if (isNameKnown || isPhoneKnown) {
        console.log('[LeadScraper][FB] Skipping already-saved lead:', lead.name);
        continue;
      }

      // Track newly seen
      if (normName) knownNamesSet.add(normName);
      if (phoneDigits.length >= 7) knownPhoneDigitsSet.add(phoneDigits);

      // Save lead through unified background queue
      saveLead(lead);
      newlyCollectedCount++;
      processedInThisBatch++;

      // Brief humanized pause between card saves
      await jitter(100, 300);
    }

    if (limit > 0 && newlyCollectedCount >= limit) {
      console.log(`[LeadScraper][FB] Target limit of ${limit} leads reached. Done.`);
      return;
    }

    // Scroll down to trigger Facebook infinite scroll
    window.scrollBy({ top: 600, behavior: 'smooth' });

    await jitter(1500, 2500);

    const newHeight = document.documentElement.scrollHeight || document.body.scrollHeight;
    if (newHeight === lastScrollHeight && processedInThisBatch === 0) {
      consecutiveStalls++;
      if (consecutiveStalls >= 5) {
        console.log('[LeadScraper][FB] End of feed reached (5 stalls). Done.');
        break;
      }
    } else {
      consecutiveStalls = 0;
    }

    lastScrollHeight = newHeight;
  }

  console.log('[LeadScraper][FB] Extraction finished. Total collected:', newlyCollectedCount);
}
