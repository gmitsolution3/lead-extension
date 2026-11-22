import type { Lead } from '@/types/lead';
import { exportCsv, exportXml } from '@/lib/exporters';
import {
  getSearchGroups,
  getLeads,
  clearLeads,
  deleteLead,
  deleteSearchGroup,
  updateLeadRemark,
  getExtractionStatus,
  setExtractionStatus,
  enqueueSaveLead,
  getKnownLeadsForQuery,
  importLeads,
  migrateGenericLeadNames,
} from './storage';
import { navigateTabAndScrape, sendStartScrapingWithRetry } from './navigation';
import { openAndScrapeFacebookPage, closeActiveDetailTab } from './facebookDetailTab';
import { isGenericFbName } from '@/content/facebookDetail';
import { prettifySlug } from '@/content/facebookScraper';

// Run one-time generic name migration on startup
migrateGenericLeadNames(isGenericFbName, prettifySlug).catch((e) => {
  console.warn('[LeadScraper] Startup generic name migration notice:', e);
});

export type { Lead, SearchGroup, KnownLeads, ExtractionStatus, ExtractionLimit, PlatformType } from '@/types/lead';

// ── Tab Lifecycle Cleanups ───────────────────────────────────────────────────
chrome.tabs.onRemoved.addListener(async (tabId) => {
  const status = await getExtractionStatus();
  if (status.isExtracting && status.activeTabId === tabId) {
    await setExtractionStatus({ isExtracting: false, activeTabId: null });
    await closeActiveDetailTab();
  }
});

// ── Message Hub ──────────────────────────────────────────────────────────────
chrome.runtime.onMessage.addListener((req: any, _sender, sendResponse: any) => {

  // ── GET_EXTRACTION_STATUS ──────────────────────────────────────────────────
  if (req.type === 'GET_EXTRACTION_STATUS') {
    getExtractionStatus()
      .then((status) => sendResponse(status))
      .catch((err) => sendResponse({ isExtracting: false, error: err?.message || String(err) }));
    return true;
  }

  // ── START_SEARCH: navigate tab if needed then trigger scraper ──────────────
  if (req.type === 'START_SEARCH' || req.type === 'START_SEARCH_FROM_DASHBOARD') {
    const { query: rawQuery, tabId, limit, platform = 'Google Maps', openNewTab } = req;
    const query = (rawQuery || '').trim().toLowerCase();
    
    let targetUrl = '';
    const cleanQ = encodeURIComponent(query);

    switch (platform) {
      case 'Facebook':
        targetUrl = `https://www.facebook.com/search/pages/?q=${cleanQ}`;
        break;
      case 'LinkedIn':
        targetUrl = `https://www.linkedin.com/search/results/companies/?keywords=${cleanQ}`;
        break;
      case 'Instagram':
        targetUrl = `https://www.instagram.com/explore/tags/${cleanQ.replace(/%20|\+/g, '')}/`;
        break;
      case 'Google Maps':
      default:
        targetUrl = `https://www.google.com/maps/search/${cleanQ}/`;
        break;
    }

    const handleNavigation = async (validTabId: number) => {
      await setExtractionStatus({
        isExtracting: true,
        activeQuery: query,
        activeTabId: validTabId,
        limit: limit ?? 0,
        platform,
      });

      const knownLeads = await getKnownLeadsForQuery(query);

      chrome.tabs.get(validTabId, (tab) => {
        if (chrome.runtime.lastError || !tab) {
          console.error('[BG] tab get error:', chrome.runtime.lastError?.message);
          setExtractionStatus({ isExtracting: false });
          return;
        }

        const isSameSearch = Boolean(
          tab.url && (
            tab.url === targetUrl ||
            (platform === 'Google Maps' && tab.url.includes('/maps/search/' + cleanQ)) ||
            (platform === 'Facebook' && tab.url.includes('/search/pages/?q=' + cleanQ)) ||
            (platform === 'LinkedIn' && tab.url.includes('/search/results/companies/?keywords=' + cleanQ)) ||
            (platform === 'Instagram' && tab.url.includes('/explore/tags/' + cleanQ.replace(/%20|\+/g, '')))
          )
        );

        if (isSameSearch) {
          sendStartScrapingWithRetry(validTabId, query, knownLeads, limit, platform);
        } else {
          navigateTabAndScrape(validTabId, targetUrl, query, knownLeads, limit, platform);
        }
      });
    };

    if (openNewTab || req.type === 'START_SEARCH_FROM_DASHBOARD') {
      // When triggered from the web dashboard, open a fresh dedicated browser tab
      chrome.tabs.create({ url: targetUrl, active: true }, (newTab) => {
        if (newTab?.id) {
          handleNavigation(newTab.id);
        }
      });
    } else if (tabId) {
      handleNavigation(tabId);
    } else {
      chrome.tabs.query({ active: true, lastFocusedWindow: true }, (tabs) => {
        if (tabs[0]?.id) handleNavigation(tabs[0].id);
      });
    }

    sendResponse({ status: 'navigating', platform, query });
    return false;
  }

  // ── STOP: forward stop to content script ─────────────────────────────────
  if (req.type === 'STOP_SEARCH') {
    getExtractionStatus()
      .then((cur) => {
        const targetTabId = req.tabId || cur.activeTabId;
        setExtractionStatus({ isExtracting: false, activeTabId: null });
        closeActiveDetailTab();
        if (targetTabId) {
          chrome.tabs.sendMessage(targetTabId, { action: 'STOP_EXTRACTION' }, () => {
            if (chrome.runtime.lastError) {
              /* ignore */
            }
          });
        }
      })
      .catch(() => {
        setExtractionStatus({ isExtracting: false, activeTabId: null });
        closeActiveDetailTab();
        if (req.tabId) {
          chrome.tabs.sendMessage(req.tabId, { action: 'STOP_EXTRACTION' }, () => {
            if (chrome.runtime.lastError) {
              /* ignore */
            }
          });
        }
      });
    sendResponse({ status: 'stopping' });
    return false;
  }

  // ── FB_OPEN_AND_SCRAPE: open detail tab in background and scrape ────────
  if (req.type === 'FB_OPEN_AND_SCRAPE' || req.action === 'FB_OPEN_AND_SCRAPE') {
    openAndScrapeFacebookPage(req.url, req.nameHint)
      .then((res) => {
        sendResponse(res);
      })
      .catch((err) => {
        sendResponse({ status: 'error', error: err?.message || String(err) });
      });
    return true;
  }

  // ── SAVE_LEAD (Serialized Queue & Deduplication) ──────────────────────────
  if (req.type === 'SAVE_LEAD') {
    enqueueSaveLead(req.payload as Lead)
      .then((res) => {
        sendResponse(res);
      })
      .catch((err) => {
        sendResponse({ status: 'error', error: err?.message || String(err) });
      });
    return true;
  }

  // ── GET_SEARCH_GROUPS ──────────────────────────────────────────────────────
  if (req.type === 'GET_SEARCH_GROUPS') {
    getSearchGroups()
      .then((searchGroups) => sendResponse({ status: 'ok', searchGroups }))
      .catch((err) => {
        sendResponse({
          status: 'error',
          searchGroups: [],
          error: err?.message || String(err),
        });
      });
    return true;
  }

  // ── DELETE_LEAD ────────────────────────────────────────────────────────────
  if (req.type === 'DELETE_LEAD') {
    deleteLead(req.groupId, req.leadId)
      .then((searchGroups) => {
        sendResponse({ status: 'ok', searchGroups });
      })
      .catch((err) => {
        sendResponse({ status: 'error', error: err?.message || String(err) });
      });
    return true;
  }

  // ── UPDATE_LEAD_REMARK ─────────────────────────────────────────────────────
  if (req.type === 'UPDATE_LEAD_REMARK') {
    updateLeadRemark(req.groupId, req.leadId, req.remark)
      .then((searchGroups) => {
        sendResponse({ status: 'ok', searchGroups });
      })
      .catch((err) => {
        sendResponse({ status: 'error', error: err?.message || String(err) });
      });
    return true;
  }

  // ── DELETE_SEARCH_GROUP ────────────────────────────────────────────────────
  if (req.type === 'DELETE_SEARCH_GROUP') {
    deleteSearchGroup(req.groupId)
      .then((searchGroups) => {
        sendResponse({ status: 'ok', searchGroups });
      })
      .catch((err) => {
        sendResponse({ status: 'error', error: err?.message || String(err) });
      });
    return true;
  }

  // ── GET_LEADS (Compatibility) ──────────────────────────────────────────────
  if (req.type === 'GET_LEADS') {
    getLeads()
      .then((leads) => sendResponse({ status: 'ok', leads }))
      .catch((err) => {
        sendResponse({ status: 'error', leads: [], error: err?.message || String(err) });
      });
    return true;
  }

  // ── CLEAR_LEADS ───────────────────────────────────────────────────────────
  if (req.type === 'CLEAR_LEADS') {
    clearLeads()
      .then(() => {
        sendResponse({ status: 'ok' });
      })
      .catch((err) => {
        sendResponse({ status: 'error', error: err?.message || String(err) });
      });
    return true;
  }

  // ── IMPORT_LEADS ───────────────────────────────────────────────────────────
  if (req.type === 'IMPORT_LEADS') {
    importLeads(req.leads || [], req.groupName, req.groupId)
      .then((res) => {
        sendResponse({ status: 'ok', searchGroups: res.searchGroups, targetGroupId: res.targetGroupId });
      })
      .catch((err) => {
        sendResponse({ status: 'error', error: err?.message || String(err) });
      });
    return true;
  }

  // ── Forward DONE / ERROR to popup and update state ───────────────────────
  if (req.type === 'EXTRACTION_DONE' || req.type === 'EXTRACTION_ERROR') {
    setExtractionStatus({ isExtracting: false });
    closeActiveDetailTab();
    chrome.runtime.sendMessage(req, () => {
      if (chrome.runtime.lastError) {
        /* ignore popup closed cleanly */
      }
    });
    return false;
  }

  // ── EXPORT GROUP CSV ──────────────────────────────────────────────────────
  if (req.type === 'EXPORT_GROUP_CSV') {
    const success = exportCsv(req.leads || [], req.queryName, () => sendResponse({ status: 'ok' }));
    if (!success) {
      sendResponse({ status: 'error' });
    }
    return true;
  }

  // ── EXPORT GROUP XML ──────────────────────────────────────────────────────
  if (req.type === 'EXPORT_GROUP_XML') {
    const success = exportXml(req.leads || [], req.queryName, () => sendResponse({ status: 'ok' }));
    if (!success) {
      sendResponse({ status: 'error' });
    }
    return true;
  }

  // ── EXPORT CSV (All leads) ────────────────────────────────────────────────
  if (req.type === 'EXPORT_CSV') {
    (async () => {
      try {
        const leads = await getLeads();
        const success = exportCsv(leads, 'all', () => sendResponse({ status: 'ok' }));
        if (!success) {
          sendResponse({ status: 'error' });
        }
      } catch (err: any) {
        sendResponse({ status: 'error', error: err?.message || String(err) });
      }
    })();
    return true;
  }

  // ── EXPORT XML (All leads) ────────────────────────────────────────────────
  if (req.type === 'EXPORT_XML') {
    (async () => {
      try {
        const leads = await getLeads();
        const success = exportXml(leads, 'all', () => sendResponse({ status: 'ok' }));
        if (!success) {
          sendResponse({ status: 'error' });
        }
      } catch (err: any) {
        sendResponse({ status: 'error', error: err?.message || String(err) });
      }
    })();
    return true;
  }
});
