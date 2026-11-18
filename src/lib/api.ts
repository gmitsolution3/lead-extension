import type { Lead, SearchGroup, KnownLeads } from '@/types/lead';

export const API_BASE_URL = 'http://localhost:9000/api/v1';

async function fetchJson<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...options?.headers,
    },
  });

  if (!res.ok) {
    const errorBody = await res.text().catch(() => '');
    throw new Error(`API error [${res.status}]: ${errorBody || res.statusText}`);
  }

  const json = await res.json();
  return json.data !== undefined ? json.data : json;
}

export async function apiGetSearchGroups(): Promise<SearchGroup[]> {
  return fetchJson<SearchGroup[]>(`${API_BASE_URL}/search-groups`);
}

export async function apiSaveLead(lead: Partial<Lead>): Promise<{
  status: 'ok' | 'merged' | 'duplicate' | 'ignored';
  count: number;
  by?: string;
}> {
  return fetchJson(`${API_BASE_URL}/leads/save`, {
    method: 'POST',
    body: JSON.stringify(lead),
  });
}

export async function apiUpdateLeadRemark(
  leadId: string,
  remark: string,
  groupId?: string
): Promise<SearchGroup[]> {
  return fetchJson<SearchGroup[]>(
    `${API_BASE_URL}/leads/${encodeURIComponent(leadId)}/remark`,
    {
      method: 'PATCH',
      body: JSON.stringify({ remark, groupId }),
    }
  );
}

export async function apiGetKnownLeads(query: string): Promise<KnownLeads> {
  const q = encodeURIComponent(query || '');
  return fetchJson<KnownLeads>(`${API_BASE_URL}/leads/known?query=${q}`);
}

export async function apiDeleteLead(
  groupId: string,
  leadId: string
): Promise<SearchGroup[]> {
  return fetchJson<SearchGroup[]>(
    `${API_BASE_URL}/leads/group/${encodeURIComponent(groupId)}/lead/${encodeURIComponent(leadId)}`,
    {
      method: 'DELETE',
    }
  );
}

export async function apiDeleteSearchGroup(
  groupId: string
): Promise<SearchGroup[]> {
  return fetchJson<SearchGroup[]>(
    `${API_BASE_URL}/leads/group/${encodeURIComponent(groupId)}`,
    {
      method: 'DELETE',
    }
  );
}

export async function apiClearAll(): Promise<void> {
  await fetchJson(`${API_BASE_URL}/leads/clear`, {
    method: 'DELETE',
  });
}

export async function apiImportLeads(
  leads: Partial<Lead>[],
  groupName?: string,
  groupId?: string
): Promise<{ searchGroups: SearchGroup[]; targetGroupId: string }> {
  return fetchJson(`${API_BASE_URL}/leads/import`, {
    method: 'POST',
    body: JSON.stringify({ leads, groupName, groupId }),
  });
}
