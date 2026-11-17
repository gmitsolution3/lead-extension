import type { FbDetailResult } from '@/content/facebookDetail';
import { buildFbDetailUrls } from '@/content/facebookDetail';

export let activeDetailTabId: number | null = null;

// Constant: Never navigate to About tab unless explicitly enabled for retry fallback
export const FB_ENABLE_ABOUT_FALLBACK = false;

// Constant: Keep false to avoid stealing window focus during inactive tab retry
export const FB_ACTIVATE_TAB_ON_RETRY = false;

/**
 * Closes the currently active Facebook detail tab if one is open.
 */
export async function closeActiveDetailTab(): Promise<void> {
  if (activeDetailTabId !== null) {
    const idToClose = activeDetailTabId;
    activeDetailTabId = null;
    try {
      await chrome.tabs.remove(idToClose);
    } catch {
      // Tab may already have been closed
    }
  }
}

/**
 * Waits for a tab to finish loading with a timeout.
 */
function waitForTabComplete(tabId: number, timeoutMs = 20000): Promise<boolean> {
  return new Promise((resolve) => {
    let resolved = false;

    const onUpdated = (id: number, info: { status?: string }) => {
      if (id !== tabId || info.status !== 'complete') return;
      cleanup();
      resolve(true);
    };

    const timeoutTimer = setTimeout(() => {
      cleanup();
      resolve(false);
    }, timeoutMs);

    function cleanup() {
      if (resolved) return;
      resolved = true;
      clearTimeout(timeoutTimer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
    }

    chrome.tabs.onUpdated.addListener(onUpdated);
  });
}

/**
 * Pings the content script until it responds or timeout is exceeded.
 */
function pingContentScript(tabId: number, maxAttempts = 20): Promise<boolean> {
  return new Promise((resolve) => {
    let attempts = 0;
    const interval = setInterval(() => {
      attempts++;
      chrome.tabs.sendMessage(tabId, { action: 'PING' }, (res) => {
        const err = chrome.runtime.lastError;
        if (!err && res?.alive) {
          clearInterval(interval);
          resolve(true);
        } else if (attempts >= maxAttempts) {
          clearInterval(interval);
          resolve(false);
        }
      });
    }, 500);
  });
}

/**
 * Sends SCRAPE_FB_DETAIL to the tab content script.
 */
function sendScrapeMessage(tabId: number, nameHint?: string): Promise<FbDetailResult> {
  return new Promise((resolve) => {
    chrome.tabs.sendMessage(tabId, { action: 'SCRAPE_FB_DETAIL', nameHint }, (response) => {
      if (chrome.runtime.lastError || !response) {
        resolve({
          ok: false,
          panelFound: false,
          reason: chrome.runtime.lastError?.message || 'scrape_failed',
        });
      } else {
        resolve(response as FbDetailResult);
      }
    });
  });
}

/**
 * Opens a Facebook Page's main profile URL only (inactive tab), waits for
 * the left-hand panel hydration, extracts contact details in a single stage,
 * retries once on reload if the panel was missing, and closes the tab.
 */
export async function openAndScrapeFacebookPage(
  pageUrl: string,
  nameHint?: string
): Promise<FbDetailResult> {
  await closeActiveDetailTab();

  let tabId: number | null = null;

  try {
    // 1. Create inactive background tab
    const tab = await chrome.tabs.create({ url: pageUrl, active: false });
    if (!tab.id) {
      return { ok: false, panelFound: false, reason: 'tab_creation_failed' };
    }
    tabId = tab.id;
    activeDetailTabId = tab.id;

    // 2. Wait for initial page load
    const loaded = await waitForTabComplete(tabId, 20000);
    if (!loaded) {
      return { ok: false, panelFound: false, reason: 'navigation_failed' };
    }

    // 3. Ping content script
    const alive = await pingContentScript(tabId, 20);
    if (!alive) {
      return { ok: false, panelFound: false, reason: 'no_content_script' };
    }

    // 4. Scrape the main Page's left-hand panel
    let res = await sendScrapeMessage(tabId, nameHint);

    // 5. Retry once if panel was not found and session is not blocked
    const isBlocked =
      res?.reason === 'login' ||
      res?.reason === 'checkpoint' ||
      res?.reason === 'rate_limit' ||
      res?.reason === 'unavailable';

    if ((!res?.ok || !res?.panelFound || res?.reason === 'panel_not_found') && !isBlocked) {
      console.log('[LeadScraper][FB] Panel not ready on first attempt. Retrying once via reload...');
      if (FB_ACTIVATE_TAB_ON_RETRY) {
        await chrome.tabs.update(tabId, { active: true });
      }

      await chrome.tabs.reload(tabId);
      const reloadLoaded = await waitForTabComplete(tabId, 20000);
      if (reloadLoaded) {
        const reloadAlive = await pingContentScript(tabId, 20);
        if (reloadAlive) {
          res = await sendScrapeMessage(tabId, nameHint);
        }
      }

      if (FB_ACTIVATE_TAB_ON_RETRY) {
        await chrome.tabs.update(tabId, { active: false });
      }
    }

    // 6. Optional About fallback only if explicitly enabled and panel was still not found
    if ((!res?.ok || !res?.panelFound) && FB_ENABLE_ABOUT_FALLBACK && !isBlocked) {
      const candidates = buildFbDetailUrls(pageUrl);
      const aboutUrl = candidates[1]; // /about
      if (aboutUrl && aboutUrl !== pageUrl) {
        try {
          await chrome.tabs.update(tabId, { url: aboutUrl });
          if (await waitForTabComplete(tabId, 20000)) {
            if (await pingContentScript(tabId, 15)) {
              res = await sendScrapeMessage(tabId, nameHint);
            }
          }
        } catch (e) {
          console.warn('[LeadScraper][FB] About fallback navigation failed:', e);
        }
      }
    }

    return res || { ok: false, panelFound: false, reason: 'panel_not_found' };
  } catch (err: any) {
    return { ok: false, panelFound: false, reason: String(err?.message || err) };
  } finally {
    if (tabId !== null) {
      try {
        await chrome.tabs.remove(tabId);
      } catch {
        // Tab might have already closed
      }
      if (activeDetailTabId === tabId) {
        activeDetailTabId = null;
      }
    }
  }
}
