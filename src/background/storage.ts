import type { Lead, SearchGroup, KnownLeads, ExtractionStatus } from '@/types/lead';
import { DEFAULT_EXTRACTION_STATUS, generateLeadId } from '@/types/lead';
import {
  normalizeUrl,
  extractFacebook,
  extractInstagram,
  extractLinkedIn,
  extractWhatsApp,
  isAnySocialProfile,
} from '@/lib/url';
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

// ── Local Storage Helpers (Fallback & Cache) ─────────────────────────────────
export const getSearchGroupsLocally = (): Promise<SearchGroup[]> =>
  new Promise((resolve) => {
    if (typeof chrome === 'undefined' || !chrome.storage?.local) {
      resolve([]);
      return;
    }
    chrome.storage.local.get(['searchGroups', 'leads'], async (d) => {
      let groups = (d.searchGroups as SearchGroup[]) || [];
      if (!Array.isArray(groups)) groups = [];

      // Automatic Migration from legacy flat leads
      if (groups.length === 0 && d.leads && Array.isArray(d.leads) && d.leads.length > 0) {
        const legacyLeads = d.leads as any[];
        const migratedGroup: SearchGroup = {
          id: 'legacy-default',
          query: 'Previous Leads',
          createdAt: Date.now(),
          updatedAt: Date.now(),
          leads: legacyLeads.map((l, i) => ({
            ...l,
            id: l.id || `legacy-${i}-${Date.now()}`,
          })),
        };
        groups = [migratedGroup];
        await saveSearchGroupsLocally(groups);
      }
      resolve(groups);
    });
  });

export const saveSearchGroupsLocally = (searchGroups: SearchGroup[]): Promise<void> =>
  new Promise((r) => {
    if (typeof chrome === 'undefined' || !chrome.storage?.local) {
      r();
      return;
    }
    chrome.storage.local.set({ searchGroups }, r);
  });

export const clearSearchGroupsLocally = (): Promise<void> =>
  new Promise<void>((r) => {
    if (typeof chrome === 'undefined' || !chrome.storage?.local) {
      r();
      return;
    }
    chrome.storage.local.remove(['searchGroups', 'leads'], r);
  });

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

// ── SearchGroups & Leads API Integration ─────────────────────────────────────
export const getSearchGroups = async (): Promise<SearchGroup[]> => {
  try {
    const groups = await apiGetSearchGroups();
    if (Array.isArray(groups)) {
      await saveSearchGroupsLocally(groups);
      return groups;
    }
  } catch (err) {
    console.warn('[LeadScraper] Database API unavailable, using local cache:', err);
  }
  return getSearchGroupsLocally();
};

export const saveSearchGroups = (searchGroups: SearchGroup[]): Promise<void> =>
  saveSearchGroupsLocally(searchGroups);

export const getLeads = async (): Promise<Lead[]> => {
  const groups = await getSearchGroups();
  return groups.flatMap((g) => g.leads);
};

export const saveLeads = async (leads: Lead[]): Promise<void> => {
  const groups = await getSearchGroups();
  if (groups.length > 0) {
    groups[0].leads = leads;
    groups[0].updatedAt = Date.now();
    await saveSearchGroups(groups);
  } else {
    await saveSearchGroups([
      {
        id: 'default',
        query: 'Direct Extraction',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        leads: leads.map((l) => ({ ...l, id: l.id || generateLeadId() })),
      },
    ]);
  }
};

export const clearSearchGroups = (): Promise<void> => {
  return enqueueTask(async () => {
    try {
      await apiClearAll();
    } catch (err) {
      console.warn('[LeadScraper] Database clear API failed, clearing local:', err);
    }
    await clearSearchGroupsLocally();
    broadcastUpdates([]);
  });
};

export const clearLeads = clearSearchGroups;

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

export function extractPhoneDigits(phone: string): string {
  return (phone || '').replace(/\D/g, '');
}

export async function getKnownLeadsForQuery(query: string): Promise<KnownLeads> {
  try {
    const known = await apiGetKnownLeads(query || '');
    if (known && Array.isArray(known.phoneDigits)) {
      return known;
    }
  } catch {
    // fallback to local computation if database API is offline
  }

  const groups = await getSearchGroupsLocally();
  const existingGroup = groups.find(
    (g) => g.query.trim().toLowerCase() === (query || '').trim().toLowerCase()
  );
  if (!existingGroup) {
    return { phoneDigits: [], normalizedNames: [], websites: [] };
  }
  const phoneDigits = Array.from(
    new Set(
      existingGroup.leads
        .map((l) => extractPhoneDigits(l.phone || ''))
        .filter((d) => d.length >= 7)
    )
  );
  const normalizedNames = Array.from(
    new Set(
      existingGroup.leads
        .map((l) => (l.name || '').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ''))
        .filter((n) => n.length > 0)
    )
  );
  const websites = Array.from(
    new Set(
      existingGroup.leads
        .flatMap((l) => [
          normalizeUrl(l.website || ''),
          normalizeUrl(l.facebook || ''),
          normalizeUrl(l.instagram || ''),
          normalizeUrl(l.linkedin || ''),
          normalizeUrl(l.whatsapp || ''),
        ])
        .filter((w) => w.length > 6)
    )
  );
  return { phoneDigits, normalizedNames, websites };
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

    // a) Phone match: digits length >= 7 and identical (or matching 10-digit national number)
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

    // b) Facebook match: both have non-empty Facebook URLs (length > 12) and are identical
    const cleanExFb = normalizeUrl(l.facebook || '');
    if (cleanCandFb.length > 12 && cleanExFb.length > 12 && cleanCandFb === cleanExFb) {
      return { index: i, by: 'facebook' };
    }

    // c) Instagram match: both have non-empty Instagram URLs (length > 12) and are identical
    const cleanExIg = normalizeUrl(l.instagram || '');
    if (cleanCandIg.length > 12 && cleanExIg.length > 12 && cleanCandIg === cleanExIg) {
      return { index: i, by: 'instagram' };
    }

    // d) LinkedIn match: both have non-empty LinkedIn URLs (length > 12) and are identical
    const cleanExLi = normalizeUrl(l.linkedin || '');
    if (cleanCandLi.length > 12 && cleanExLi.length > 12 && cleanCandLi === cleanExLi) {
      return { index: i, by: 'linkedin' };
    }

    // e) WhatsApp match: both have non-empty WhatsApp digits (>= 7) or identical URLs
    const cleanExWa =
      extractPhoneDigits(l.whatsapp || '') ||
      normalizeUrl(l.whatsapp || '');
    if (cleanCandWa.length >= 7 && cleanExWa.length >= 7 && cleanCandWa === cleanExWa) {
      return { index: i, by: 'whatsapp' };
    }

    const exNormName = (l.name || '').trim().toLowerCase();
    const sameName = normName === exNormName && normName.length > 0;

    if (sameName) {
      const exNormWeb = (l.website || '').trim().toLowerCase();
      if (normWeb.length > 10 && exNormWeb.length > 10 && normWeb === exNormWeb) {
        return { index: i, by: 'website' };
      }
      const cleanExWeb = normalizeUrl(l.website || '');
      if (cleanCandWeb.length > 6 && cleanExWeb.length > 6 && cleanCandWeb === cleanExWeb) {
        return { index: i, by: 'website' };
      }

      if (cleanCandFb.length > 12 && cleanExFb.length > 12 && cleanCandFb === cleanExFb) {
        return { index: i, by: 'facebook' };
      }

      if (cleanCandIg.length > 12 && cleanExIg.length > 12 && cleanCandIg === cleanExIg) {
        return { index: i, by: 'instagram' };
      }

      if (cleanCandLi.length > 12 && cleanExLi.length > 12 && cleanCandLi === cleanExLi) {
        return { index: i, by: 'linkedin' };
      }

      if (cleanCandWa.length >= 7 && cleanExWa.length >= 7 && cleanCandWa === cleanExWa) {
        return { index: i, by: 'whatsapp' };
      }

      const exNormAddr = (l.address || '').trim().toLowerCase();
      if (normAddr.length > 15 && exNormAddr.length > 15 && normAddr === exNormAddr) {
        return { index: i, by: 'address' };
      }
    }
  }

  return { index: -1 };
}

export function findDuplicateIndex(candidate: Lead, existingLeads: Lead[]): number {
  return findDuplicateInfo(candidate, existingLeads).index;
}

export function isDuplicateLead(candidate: Lead, existingLeads: Lead[]): boolean {
  return findDuplicateIndex(candidate, existingLeads) !== -1;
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
        await saveSearchGroupsLocally(updatedGroups);
        broadcastUpdates(updatedGroups);
        return updatedGroups;
      }
    } catch (err) {
      console.warn('[LeadScraper] Database updateLeadRemark API failed, falling back to local:', err);
    }

    const groups = await getSearchGroupsLocally();
    const targetGroup = groups.find((g) => g.id === groupId);
    if (targetGroup) {
      const targetLead = targetGroup.leads.find((l) => l.id === leadId);
      if (targetLead) {
        targetLead.remark = remark;
        targetGroup.updatedAt = Date.now();
        await saveSearchGroupsLocally(groups);
        broadcastUpdates(groups);
      }
    }
    return groups;
  });
}

export function deleteLead(groupId: string, leadId: string): Promise<SearchGroup[]> {
  return enqueueTask(async () => {
    try {
      const updatedGroups = await apiDeleteLead(groupId, leadId);
      if (Array.isArray(updatedGroups)) {
        await saveSearchGroupsLocally(updatedGroups);
        broadcastUpdates(updatedGroups);
        return updatedGroups;
      }
    } catch (err) {
      console.warn('[LeadScraper] Database deleteLead API failed, falling back to local:', err);
    }

    const groups = await getSearchGroupsLocally();
    const targetGroup = groups.find((g) => g.id === groupId);
    if (targetGroup) {
      targetGroup.leads = targetGroup.leads.filter((l) => l.id !== leadId);
      targetGroup.updatedAt = Date.now();
      await saveSearchGroupsLocally(groups);
      broadcastUpdates(groups);
    }
    return groups;
  });
}

export function deleteSearchGroup(groupId: string): Promise<SearchGroup[]> {
  return enqueueTask(async () => {
    try {
      const updatedGroups = await apiDeleteSearchGroup(groupId);
      if (Array.isArray(updatedGroups)) {
        await saveSearchGroupsLocally(updatedGroups);
        broadcastUpdates(updatedGroups);
        return updatedGroups;
      }
    } catch (err) {
      console.warn('[LeadScraper] Database deleteSearchGroup API failed, falling back to local:', err);
    }

    let groups = await getSearchGroupsLocally();
    groups = groups.filter((g) => g.id !== groupId);
    await saveSearchGroupsLocally(groups);
    broadcastUpdates(groups);
    return groups;
  });
}

export function enqueueSaveLead(newLead: Lead): Promise<{ status: string; count: number; by?: string }> {
  const task = async () => {
    if (!newLead || !newLead.name) {
      const current = await getSearchGroups();
      const total = current.reduce((acc, g) => acc + g.leads.length, 0);
      return { status: 'ignored', count: total };
    }

    // 1. Assign ID if missing
    if (!newLead.id) {
      newLead.id = generateLeadId();
    }

    // 2. Determine active query
    const status = await getExtractionStatus();
    const activeQuery = (status.activeQuery || newLead.searchQuery || '').trim() || 'Direct Extraction';
    newLead.searchQuery = activeQuery;

    // 3. Primary: Save to Database via API
    try {
      const res = await apiSaveLead(newLead);
      const groups = await apiGetSearchGroups();
      await saveSearchGroupsLocally(groups);
      broadcastUpdates(groups);

      if (newLead.website && !isAnySocialProfile(newLead.website) && !newLead.email) {
        enrichLeadEmail(newLead).catch(() => {});
      }

      return res;
    } catch (err) {
      console.warn('[LeadScraper] Database save API unavailable, using local fallback:', err);
    }

    // 4. Fallback to Local Storage Deduplication & Merging
    const groups = await getSearchGroupsLocally();
    let group = groups.find((g) => g.query.trim().toLowerCase() === activeQuery.toLowerCase());

    if (!group) {
      group = {
        id: `group-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
        query: activeQuery,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        leads: [],
      };
      groups.unshift(group);
    } else {
      group.updatedAt = Date.now();
    }

    const dupInfo = findDuplicateInfo(newLead, group.leads);
    const dupIndex = dupInfo.index;

    if (dupIndex !== -1) {
      const existing = group.leads[dupIndex];
      let changed = false;
      let websiteNewlyFilled = false;

      if (!existing.phone && newLead.phone) {
        existing.phone = newLead.phone;
        changed = true;
      }
      if (!existing.email && newLead.email) {
        existing.email = newLead.email;
        changed = true;
      }
      if (!existing.website && newLead.website) {
        if (extractFacebook(newLead.website)) {
          if (!existing.facebook) {
            existing.facebook = newLead.website;
            changed = true;
          }
        } else if (extractInstagram(newLead.website)) {
          if (!existing.instagram) {
            existing.instagram = newLead.website;
            changed = true;
          }
        } else if (extractLinkedIn(newLead.website)) {
          if (!existing.linkedin) {
            existing.linkedin = newLead.website;
            changed = true;
          }
        } else if (extractWhatsApp(newLead.website)) {
          if (!existing.whatsapp) {
            existing.whatsapp = newLead.website;
            changed = true;
          }
        } else {
          existing.website = newLead.website;
          changed = true;
          websiteNewlyFilled = true;
        }
      }
      if (!existing.address && newLead.address) {
        existing.address = newLead.address;
        changed = true;
      }
      if (!existing.facebook && newLead.facebook) {
        existing.facebook = newLead.facebook;
        changed = true;
      }
      if (!existing.instagram && newLead.instagram) {
        existing.instagram = newLead.instagram;
        changed = true;
      }
      if (!existing.linkedin && newLead.linkedin) {
        existing.linkedin = newLead.linkedin;
        changed = true;
      }
      if (!existing.whatsapp && newLead.whatsapp) {
        existing.whatsapp = newLead.whatsapp;
        changed = true;
      }

      if (changed) {
        group.updatedAt = Date.now();
        await saveSearchGroupsLocally(groups);
        broadcastUpdates(groups);

        if (websiteNewlyFilled && !existing.email) {
          enrichLeadEmail(existing).catch(() => {});
        }

        return { status: 'merged', count: group.leads.length, by: dupInfo.by };
      }

      return { status: 'duplicate', count: group.leads.length, by: dupInfo.by };
    }

    group.leads.push(newLead);
    group.updatedAt = Date.now();
    await saveSearchGroupsLocally(groups);
    broadcastUpdates(groups);

    if (newLead.website && !isAnySocialProfile(newLead.website) && !newLead.email) {
      enrichLeadEmail(newLead).catch(() => {});
    }

    return { status: 'ok', count: group.leads.length };
  };

  return enqueueTask(task);
}

export function importLeads(
  leads: Partial<Lead>[],
  groupName?: string,
  groupId?: string
): Promise<{ searchGroups: SearchGroup[]; targetGroupId: string }> {
  return enqueueTask(async () => {
    try {
      const res = await apiImportLeads(leads, groupName, groupId);
      if (res && Array.isArray(res.searchGroups)) {
        await saveSearchGroupsLocally(res.searchGroups);
        broadcastUpdates(res.searchGroups);
        return res;
      }
    } catch (err) {
      console.warn('[LeadScraper] Database importLeads API failed, using local fallback:', err);
    }

    const groups = await getSearchGroupsLocally();
    let targetGroup: SearchGroup | undefined;

    if (groupId) {
      targetGroup = groups.find((g) => g.id === groupId);
    }

    if (!targetGroup) {
      const activeName = (groupName || 'Imported Leads').trim() || 'Imported Leads';
      targetGroup = {
        id: `group-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
        query: activeName,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        leads: [],
      };
      groups.unshift(targetGroup);
    } else {
      targetGroup.updatedAt = Date.now();
    }

    for (const raw of leads) {
      if (!raw || !raw.name) continue;
      const leadItem: Lead = {
        id: raw.id || generateLeadId(),
        source: raw.source || 'CSV Import',
        name: raw.name.trim(),
        phone: raw.phone || '',
        email: raw.email || '',
        website: raw.website || '',
        address: raw.address || '',
        facebook: raw.facebook,
        instagram: raw.instagram,
        linkedin: raw.linkedin,
        whatsapp: raw.whatsapp,
        searchQuery: targetGroup.query,
      };

      const dupIndex = findDuplicateIndex(leadItem, targetGroup.leads);
      if (dupIndex !== -1) {
        const existing = targetGroup.leads[dupIndex];
        if (!existing.phone && leadItem.phone) existing.phone = leadItem.phone;
        if (!existing.email && leadItem.email) existing.email = leadItem.email;
        if (!existing.website && leadItem.website) existing.website = leadItem.website;
        if (!existing.address && leadItem.address) existing.address = leadItem.address;
        if (!existing.facebook && leadItem.facebook) existing.facebook = leadItem.facebook;
        if (!existing.instagram && leadItem.instagram) existing.instagram = leadItem.instagram;
        if (!existing.linkedin && leadItem.linkedin) existing.linkedin = leadItem.linkedin;
        if (!existing.whatsapp && leadItem.whatsapp) existing.whatsapp = leadItem.whatsapp;
      } else {
        targetGroup.leads.push(leadItem);
      }
    }

    targetGroup.updatedAt = Date.now();
    await saveSearchGroupsLocally(groups);
    broadcastUpdates(groups);

    return { searchGroups: groups, targetGroupId: targetGroup.id };
  });
}

export async function migrateGenericLeadNames(
  isGenericFn: (name: string) => boolean,
  slugFn: (url: string) => string
): Promise<number> {
  const groups = await getSearchGroups();
  let updatedCount = 0;
  for (const group of groups) {
    for (const lead of group.leads) {
      if (lead.source === 'Facebook' || lead.facebook) {
        if (isGenericFn(lead.name)) {
          const pretty = slugFn(lead.facebook || '');
          lead.name = pretty || 'Facebook Page';
          (lead as unknown as Record<string, unknown>).needsRecheck = true;
          updatedCount++;
        }
      }
    }
  }
  if (updatedCount > 0) {
    await saveSearchGroups(groups);
    console.log(`[LeadScraper] Migrated ${updatedCount} leads with generic names.`);
  }
  return updatedCount;
}
