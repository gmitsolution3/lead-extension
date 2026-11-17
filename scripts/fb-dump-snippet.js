/**
 * Standalone Facebook Page DOM Dumper Snippet
 *
 * Instructions:
 * Open DevTools on any Facebook Page (on its main profile view)
 * Paste this entire script into the Console and press Enter.
 * It will locate the left-hand Details/Contact info panel, classify each row,
 * print a formatted table, and copy the summary to your clipboard.
 */
(() => {
  function maskPhone(phone) {
    if (!phone) return '';
    const digits = phone.replace(/\D/g, '');
    if (digits.length <= 4) return 'xxxx';
    return phone.slice(0, -4) + 'xxxx';
  }

  function maskEmail(email) {
    if (!email) return '';
    const parts = email.split('@');
    if (parts.length < 2) return '***';
    return '***@' + parts[1];
  }

  function extractIconSig(src) {
    if (!src) return '';
    try {
      let decoded = '';
      if (src.includes(';base64,')) {
        decoded = atob(src.split(';base64,')[1]);
      } else {
        decoded = decodeURIComponent(src);
      }
      const match = decoded.match(/<path[^>]*\bd=["']([^"']+)["']/i) || decoded.match(/\bd=["']([^"']+)["']/i);
      if (match && match[1]) {
        return match[1].slice(0, 24);
      }
    } catch {
      // ignore
    }
    return '';
  }

  const main = document.querySelector('[role="main"]') || document.body;
  const lists = Array.from(main.querySelectorAll('[role="list"][aria-labelledby]')).filter(
    (l) => !l.closest('[role="article"], [role="feed"], [role="banner"], [role="navigation"]')
  );

  const sections = [];
  for (const list of lists) {
    const labelledBy = list.getAttribute('aria-labelledby');
    const headingEl = labelledBy ? document.getElementById(labelledBy) : null;
    if (!headingEl) continue;
    if (list.parentElement && list.parentElement.closest('[role="list"][aria-labelledby]')) continue;

    const title = (headingEl.textContent || '').trim().replace(/\s+/g, ' ');
    if (/^(?:highlights|photos|posts|reels|featured|personal details)\b/i.test(title)) continue;

    const allItems = Array.from(list.querySelectorAll('[role="listitem"]'));
    const directItems = allItems.filter((li) => {
      let cur = li.parentElement;
      while (cur && cur !== list) {
        if (cur.getAttribute('role') === 'list') return false;
        cur = cur.parentElement;
      }
      return true;
    });

    const rows = [];
    for (const li of directItems) {
      const rowContainer = li.closest('[role="list"] > div') || li.parentElement || li;
      const img = rowContainer.querySelector('img[aria-hidden="true"], img[src^="data:image/svg+xml"]') || li.querySelector('img');
      const iconSig = img ? extractIconSig(img.getAttribute('src') || img.src || '') : '';

      const clone = li.cloneNode(true);
      clone.querySelectorAll('object').forEach((o) => o.remove());
      const text = (clone.textContent || '').replace(/\s+/g, ' ').trim();

      const a = li.querySelector('a[href]');
      const href = a ? a.getAttribute('href') : '';
      const isButtonOnly = !href && !!li.querySelector('[role="button"]');

      if (!text && !href) continue;

      let hrefHost = '';
      if (href) {
        try {
          hrefHost = new URL(href.startsWith('//') ? 'https:' + href : href).hostname;
        } catch {
          hrefHost = href.slice(0, 30);
        }
      }

      // Simple classification
      let classifiedAs = 'unclassified';
      if (href.startsWith('mailto:') || /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(text)) {
        classifiedAs = 'email';
      } else if (hrefHost.includes('instagram.com')) {
        classifiedAs = 'instagram';
      } else if (hrefHost.includes('linkedin.com')) {
        classifiedAs = 'linkedin';
      } else if (hrefHost.includes('wa.me') || hrefHost.includes('whatsapp.com')) {
        classifiedAs = 'whatsapp';
      } else if (hrefHost.includes('bing.com') || hrefHost.includes('google.com/maps')) {
        classifiedAs = 'address';
      } else if (href && !hrefHost.includes('facebook.com') && !hrefHost.includes('fb.com')) {
        classifiedAs = 'website';
      } else if (isButtonOnly) {
        classifiedAs = 'messenger (ignored)';
      } else if (
        /\b\d+%\s*recommend|not yet rated|\(\s*\d+\s*reviews?\s*\)|\bstars?\b/i.test(text)
      ) {
        classifiedAs = 'rating (ignored)';
      } else if (/^[£$€৳¥]{1,4}$/.test(text)) {
        classifiedAs = 'price (ignored)';
      } else if (/^(?:always open|open now|closed now|closed|opens?|closes?)/i.test(text)) {
        classifiedAs = 'hours (ignored)';
      } else if (iconSig.startsWith('M15.372 13.247c.27.1')) {
        classifiedAs = 'whatsapp';
      } else if (/^[+]?[\d\s().-]{7,25}$/.test(text)) {
        classifiedAs = 'phone';
      } else if (iconSig.startsWith('M9.324 3.196a3 3 0 0 0-1.648')) {
        classifiedAs = 'region';
      }

      rows.push({
        section: title,
        'row text': text,
        'href host': hrefHost || '(none)',
        iconSig: iconSig || '(none)',
        'classified as': classifiedAs,
      });
    }

    if (rows.length > 0) {
      sections.push(...rows);
    }
  }

  console.log(`[LeadScraper][FB][DUMP] URL: ${window.location.href}`);
  console.log('--- Headings & Metadata Diagnostics ---');
  const h1Data = [...document.querySelectorAll('h1')].map((h) => ({
    text: h.textContent.trim().slice(0, 60),
    inMain: !!main?.contains(h),
    ancestorRole: h.closest('[role]')?.getAttribute('role'),
    buttonText: h.querySelector('div[role=button]')?.textContent.trim().slice(0, 60),
    visible: h.checkVisibility ? h.checkVisibility() : true,
  }));
  console.table(h1Data);
  console.log(
    'document.title:',
    document.title,
    '| og:title:',
    document.querySelector('meta[property="og:title"]')?.getAttribute('content')
  );

  console.log(`\nFound ${sections.length} panel rows across sections:`);
  console.table(sections);

  const fullDump = {
    url: window.location.href,
    title: document.title,
    ogTitle: document.querySelector('meta[property="og:title"]')?.getAttribute('content'),
    headings: h1Data,
    panelRows: sections,
  };

  if (typeof copy === 'function') {
    copy(JSON.stringify(fullDump, null, 2));
    console.log('[LeadScraper] Full diagnostic dump copied to clipboard as JSON!');
  }
})();
