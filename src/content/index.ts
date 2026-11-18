import type { KnownLeads, ExtractionLimit, PlatformType } from '@/types/lead';
import { scrapeGoogleMaps } from './mapsScraper';
import { scrapeFacebookPages } from './facebookScraper';
import { scrapeGenericPage } from './genericScraper';
import { scrapeFbDetailPage } from './facebookDetail';

try {
  let isExtracting = false;
  console.log('[LeadScraper] Content script loaded on:', window.location.href);

  // ── Main orchestrator ──────────────────────────────────────────────────────
  async function startScrapeProcess(
    knownLeads?: KnownLeads,
    limit?: ExtractionLimit,
    platform?: PlatformType
  ) {
    const host = window.location.hostname.toLowerCase();
    const path = window.location.pathname.toLowerCase();

    if (platform === 'Facebook' || host.includes('facebook.com')) {
      await scrapeFacebookPages(() => isExtracting, knownLeads, limit || 0);
    } else if (
      platform === 'Google Maps' ||
      (host.includes('google.com') && path.includes('/maps'))
    ) {
      await scrapeGoogleMaps(() => isExtracting, knownLeads, limit || 0);
    } else {
      await scrapeGenericPage();
    }
  }

  // ── Message listener ───────────────────────────────────────────────────────
  chrome.runtime.onMessage.addListener((req: any, _sender, sendResponse: any) => {
    try {
      if (req.action === 'PING') {
        sendResponse({ alive: true, url: window.location.href });
        return true;
      }
      if (req.action === 'SCRAPE_FB_DETAIL') {
        scrapeFbDetailPage(req.nameHint)
          .then((res) => sendResponse(res))
          .catch((err) =>
            sendResponse({ ok: false, reason: String(err?.message || err) })
          );
        return true;
      }
      if (req.action === 'START_SCRAPING') {
        if (isExtracting) {
          sendResponse({ status: 'already_running' });
          return true;
        }
        isExtracting = true;
        let hadError = false;
        startScrapeProcess(req.knownLeads, req.limit, req.platform)
          .catch((err) => {
            hadError = true;
            console.error('[LeadScraper] Error:', err);
            chrome.runtime.sendMessage(
              { type: 'EXTRACTION_ERROR', message: String(err?.message || err) },
              () => {
                if (chrome.runtime.lastError) {
                  /* ignore */
                }
              }
            );
          })
          .finally(() => {
            isExtracting = false;
            if (!hadError) {
              chrome.runtime.sendMessage({ type: 'EXTRACTION_DONE' }, () => {
                if (chrome.runtime.lastError) {
                  /* ignore */
                }
              });
            }
          });
        sendResponse({ status: 'started' });
        return true;
      }
      if (req.action === 'STOP_EXTRACTION') {
        isExtracting = false;
        sendResponse({ status: 'stopped' });
        return true;
      }
    } catch (e) {
      console.warn('[LeadScraper] Listener error:', e);
    }
  });
} catch (globalErr) {
  console.warn('[LeadScraper] Init error:', globalErr);
}
