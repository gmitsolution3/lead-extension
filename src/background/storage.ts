import type { Lead, SearchGroup, KnownLeads, ExtractionStatus } from '@/types/lead';
import { DEFAULT_EXTRACTION_STATUS, generateLeadId } from '@/types/lead';
import { isAnySocialProfile, normalizeUrl } from '@/lib/url';
import { enrichLeadEmail } from './enrichment';
import {
  apiGetSearchGroups,
  apiSaveLead,
  apiUpdateLeadRemark,
  apiGetKnownLeads,
  apiDeleteLead,
  apiDeleteSearchGroup,
  apiClearAll,
  apiImportLeads,
} from '@/lib/api';

export let saveQueue: Promise<any> = Promise.resolve();

export function enqueueTask<T>(task: () => Promise<T>): Promise<T> {
  const nextPromise = saveQueue.then(task, task);
  saveQueue = nextPromise.catch(() => ({} as any));
  return nextPromise;
}

function broadcastUpdates(groups: SearchGroup[]) {
  if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) return;
  chrome.runtime.sendMessage({ type: 'SEARCH_GROUPS_UPDATED', searchGroups: groups }, () => {
    if (chrome.runtime.lastError) {
      /* ignore */
    }
  });
  chrome.runtime.sendMessage({ type: 'LEADS_UPDATED', leads: groups.flatMap((g) => g.leads) }, () => {
    if (chrome.runtime.lastError) {
      /* ignore */
    }
  });
}

// ── Ephemeral Runtime Extraction Status (Scraper Tab State) ─────────────────
export const getExtractionStatus = (): Promise<ExtractionStatus> =>
  new Promise((r) => {
    if (typeof chrome === 'undefined' || !chrome.storage?.local) {
      r(DEFAULT_EXTRACTION_STATUS);
      return;
    }
    chrome.storage.local.get(['extractionStatus'], (d) =>
      r((d.extractionStatus as ExtractionStatus) || DEFAULT_EXTRACTION_STATUS)
    );
  });

export const setExtractionStatus = async (
  partial: Partial<ExtractionStatus>
): Promise<ExtractionStatus> => {
  const current = await getExtractionStatus();
  const next: ExtractionStatus = { ...current, ...partial };
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    await new Promise<void>((r) =>
      chrome.storage.local.set({ extractionStatus: next }, () => r())
    );
  }
  return next;
};

// ── SearchGroups & Leads API Integration (Backend Database Storage) ─────────
export const getSearchGroups = async (): Promise<SearchGroup[]> => {
  try {
    const groups = await apiGetSearchGroups();
    if (Array.isArray(groups)) {
      return groups;
    }
    return [];
  } catch (err) {
    console.error('[LeadScraper] Backend Database API error in getSearchGroups:', err);
    throw err;
  }
};

export function extractPhoneDigits(phone: string): string {
  return (phone || '').replace(/\D/g, '');
}

export function findDuplicateInfo(
  candidate: Lead,
  existingLeads: Lead[]
): { index: number; by?: string } {
  const normName = (candidate.name || '').trim().toLowerCase();
  const candDigits = extractPhoneDigits(candidate.phone || '');
  const normWeb = (candidate.website || '').trim().toLowerCase();
  const normAddr = (candidate.address || '').trim().toLowerCase();
  const cleanCandWeb = normalizeUrl(candidate.website || '');
  const cleanCandFb = normalizeUrl(candidate.facebook || '');
  const cleanCandIg = normalizeUrl(candidate.instagram || '');
  const cleanCandLi = normalizeUrl(candidate.linkedin || '');
  const cleanCandWa =
    extractPhoneDigits(candidate.whatsapp || '') ||
    normalizeUrl(candidate.whatsapp || '');

  for (let i = 0; i < existingLeads.length; i++) {
    const l = existingLeads[i];

    // ID match
    if (candidate.id && (l.id === candidate.id || (l as any).leadId === candidate.id)) {
      return { index: i, by: 'id' };
    }

    // Phone match
    const exDigits = extractPhoneDigits(l.phone || '');
    if (candDigits.length >= 7 && exDigits.length >= 7) {
      if (candDigits === exDigits) return { index: i, by: 'phone' };
      if (
        candDigits.length >= 10 &&
        exDigits.length >= 10 &&
        candDigits.slice(-10) === exDigits.slice(-10)
      ) {
        return { index: i, by: 'phone' };
      }
    }

    // Social matches
    const cleanExFb = normalizeUrl(l.facebook || '');
    if (
      cleanCandFb.length > 12 &&
      cleanExFb.length > 12 &&
      cleanCandFb === cleanExFb
    ) {
      return { index: i, by: 'facebook' };
    }

    const cleanExIg = normalizeUrl(l.instagram || '');
    if (
      cleanCandIg.length > 12 &&
      cleanExIg.length > 12 &&
      cleanCandIg === cleanExIg
    ) {
      return { index: i, by: 'instagram' };
    }

    const cleanExLi = normalizeUrl(l.linkedin || '');
    if (
      cleanCandLi.length > 12 &&
      cleanExLi.length > 12 &&
      cleanCandLi === cleanExLi
    ) {
      return { index: i, by: 'linkedin' };
    }

    const cleanExWa =
      extractPhoneDigits(l.whatsapp || '') || normalizeUrl(l.whatsapp || '');
    if (
      cleanCandWa.length >= 7 &&
      cleanExWa.length >= 7 &&
      cleanCandWa === cleanExWa
    ) {
      return { index: i, by: 'whatsapp' };
    }

    const exNormName = (l.name || '').trim().toLowerCase();
    const sameName = normName === exNormName && normName.length > 0;

    if (sameName) {
      const exNormWeb = (l.website || '').trim().toLowerCase();
      if (
        normWeb.length > 10 &&
        exNormWeb.length > 10 &&
        normWeb === exNormWeb
      ) {
        return { index: i, by: 'website' };
      }
      const cleanExWeb = normalizeUrl(l.website || '');
      if (
        cleanCandWeb.length > 6 &&
        cleanExWeb.length > 6 &&
        cleanCandWeb === cleanExWeb
      ) {
        return { index: i, by: 'website' };
      }

      if (
        cleanCandFb.length > 12 &&
        cleanExFb.length > 12 &&
        cleanCandFb === cleanExFb
      ) {
        return { index: i, by: 'facebook' };
      }

      if (
        cleanCandIg.length > 12 &&
        cleanExIg.length > 12 &&
        cleanCandIg === cleanExIg
      ) {
        return { index: i, by: 'instagram' };
      }

      if (
        cleanCandLi.length > 12 &&
        cleanExLi.length > 12 &&
        cleanCandLi === cleanExLi
      ) {
        return { index: i, by: 'linkedin' };
      }

      if (
        cleanCandWa.length >= 7 &&
        cleanExWa.length >= 7 &&
        cleanCandWa === cleanExWa
      ) {
        return { index: i, by: 'whatsapp' };
      }

      const exNormAddr = (l.address || '').trim().toLowerCase();
      if (
        normAddr.length > 15 &&
        exNormAddr.length > 15 &&
        normAddr === exNormAddr
      ) {
        return { index: i, by: 'address' };
      }
    }
  }

  return { index: -1 };
}

export function findDuplicateIndex(candidate: Lead, existingLeads: Lead[]): number {
  return findDuplicateInfo(candidate, existingLeads).index;
}

export const saveSearchGroups = async (searchGroups: SearchGroup[]): Promise<void> => {
  broadcastUpdates(searchGroups);
};

export const getLeads = async (): Promise<Lead[]> => {
  const groups = await getSearchGroups();
  return groups.flatMap((g) => g.leads);
};

export const saveLeads = async (leads: Lead[]): Promise<void> => {
  if (!leads || leads.length === 0) return;
  for (const lead of leads) {
    await enqueueSaveLead(lead);
  }
};

export const clearSearchGroups = (): Promise<void> => {
  return enqueueTask(async () => {
    try {
      await apiClearAll();
      broadcastUpdates([]);
    } catch (err) {
      console.error('[LeadScraper] Backend Database clear API failed:', err);
      throw err;
    }
  });
};

export const clearLeads = clearSearchGroups;

export async function getKnownLeadsForQuery(query: string): Promise<KnownLeads> {
  try {
    const known = await apiGetKnownLeads(query || '');
    if (known && Array.isArray(known.phoneDigits)) {
      return known;
    }
  } catch (err) {
    console.warn('[LeadScraper] Backend API getKnownLeads error:', err);
  }
  return { phoneDigits: [], normalizedNames: [], websites: [] };
}

export function updateLeadRemark(
  groupId: string,
  leadId: string,
  remark: string
): Promise<SearchGroup[]> {
  return enqueueTask(async () => {
    try {
      const updatedGroups = await apiUpdateLeadRemark(leadId, remark, groupId);
      if (Array.isArray(updatedGroups)) {
        broadcastUpdates(updatedGroups);
        return updatedGroups;
      }
    } catch (err) {
      console.error('[LeadScraper] Backend Database updateLeadRemark failed:', err);
      throw err;
    }
    const current = await getSearchGroups();
    return current;
  });
}

export function deleteLead(groupId: string, leadId: string): Promise<SearchGroup[]> {
  return enqueueTask(async () => {
    try {
      const updatedGroups = await apiDeleteLead(groupId, leadId);
      if (Array.isArray(updatedGroups)) {
        broadcastUpdates(updatedGroups);
        return updatedGroups;
      }
    } catch (err) {
      console.error('[LeadScraper] Backend Database deleteLead API failed:', err);
      throw err;
    }
    const current = await getSearchGroups();
    return current;
  });
}

export function deleteSearchGroup(groupId: string): Promise<SearchGroup[]> {
  return enqueueTask(async () => {
    try {
      const updatedGroups = await apiDeleteSearchGroup(groupId);
      if (Array.isArray(updatedGroups)) {
        broadcastUpdates(updatedGroups);
        return updatedGroups;
      }
    } catch (err) {
      console.error('[LeadScraper] Backend Database deleteSearchGroup API failed:', err);
      throw err;
    }
    const current = await getSearchGroups();
    return current;
  });
}

export function enqueueSaveLead(newLead: Lead): Promise<{ status: string; count: number; by?: string }> {
  const task = async () => {
    if (!newLead || !newLead.name) {
      try {
        const current = await getSearchGroups();
        const total = current.reduce((acc, g) => acc + g.leads.length, 0);
        return { status: 'ignored', count: total };
      } catch {
        return { status: 'ignored', count: 0 };
      }
    }

    // 1. Assign ID if missing
    if (!newLead.id) {
      newLead.id = generateLeadId();
    }

    // 2. Determine active query from extraction status (normalized to lowercase)
    const status = await getExtractionStatus();
    const activeQuery =
      (status.activeQuery || newLead.searchQuery || '').trim().toLowerCase() ||
      'direct extraction';
    newLead.searchQuery = activeQuery;

    // 3. Save directly to Backend Database via API (No LocalStorage saving)
    try {
      const res = await apiSaveLead(newLead);
      const groups = await apiGetSearchGroups();
      broadcastUpdates(groups);

      if (newLead.website && !isAnySocialProfile(newLead.website) && !newLead.email) {
        enrichLeadEmail(newLead).catch(() => {});
      }

      return res;
    } catch (err: any) {
      console.error('[LeadScraper] Server save API failed:', err);
      if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
        chrome.runtime.sendMessage({
          type: 'EXTRACTION_ERROR',
          message: err.message || 'Unable to save lead: Server is currently offline.',
        }, () => {
          if (chrome.runtime.lastError) {
            /* ignore */
          }
        });
      }
      throw err;
    }
  };

  return enqueueTask(task);
}

export function importLeads(
  rawLeads: Partial<Lead>[],
  targetGroupName?: string,
  targetGroupId?: string
): Promise<{ searchGroups: SearchGroup[]; targetGroupId: string }> {
  return enqueueTask(async () => {
    try {
      const res = await apiImportLeads(rawLeads, targetGroupName, targetGroupId);
      if (res && Array.isArray(res.searchGroups)) {
        broadcastUpdates(res.searchGroups);
        return res;
      }
      const current = await getSearchGroups();
      return { searchGroups: current, targetGroupId: targetGroupId || '' };
    } catch (err) {
      console.error('[LeadScraper] Backend Database importLeads API failed:', err);
      throw err;
    }
  });
}

export async function migrateGenericLeadNames(
  _isGenericFn: (title: string, hint?: string) => boolean,
  _slugFn: (slugOrUrl: string) => string
): Promise<number> {
  // Database backend handles lead names cleanly on save and deduplication
  return 0;
}
