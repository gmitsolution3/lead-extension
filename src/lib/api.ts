import { axiosInstance, API_BASE_URL } from './axiosInstance';
import type { Lead, SearchGroup, KnownLeads } from '@/types/lead';

export { API_BASE_URL, axiosInstance };

async function request<T>(
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  url: string,
  data?: any
): Promise<T> {
  try {
    const res = await axiosInstance.request({
      method,
      url,
      data,
    });

    if (res.data && res.data.data !== undefined) {
      return res.data.data as T;
    }
    return res.data as T;
  } catch (err: any) {
    const message =
      err.response?.data?.message ||
      err.response?.data?.error ||
      'Unable to connect to the server. Please ensure the service is running.';
    console.error(`[API Error] ${method} ${url}:`, message);
    throw new Error(message);
  }
}

export async function apiGetSearchGroups(): Promise<SearchGroup[]> {
  const data = await request<SearchGroup[]>('GET', '/search-groups');
  return Array.isArray(data) ? data : [];
}

export async function apiSaveLead(lead: Partial<Lead>): Promise<{
  status: 'ok' | 'merged' | 'duplicate' | 'ignored';
  count: number;
  by?: string;
}> {
  return request('POST', '/leads/save', lead);
}

export async function apiUpdateLeadRemark(
  leadId: string,
  remark: string,
  groupId?: string
): Promise<SearchGroup[]> {
  return request<SearchGroup[]>('PATCH', `/leads/${encodeURIComponent(leadId)}/remark`, {
    remark,
    groupId,
  });
}

export async function apiGetKnownLeads(query: string): Promise<KnownLeads> {
  const q = encodeURIComponent(query || '');
  return request<KnownLeads>('GET', `/leads/known?query=${q}`);
}

export async function apiDeleteLead(
  groupId: string,
  leadId: string
): Promise<SearchGroup[]> {
  return request<SearchGroup[]>(
    'DELETE',
    `/leads/group/${encodeURIComponent(groupId)}/lead/${encodeURIComponent(leadId)}`
  );
}

export async function apiDeleteSearchGroup(
  groupId: string
): Promise<SearchGroup[]> {
  return request<SearchGroup[]>('DELETE', `/leads/group/${encodeURIComponent(groupId)}`);
}

export async function apiClearAll(): Promise<void> {
  await request('DELETE', '/leads/clear');
}

export async function apiImportLeads(
  leads: Partial<Lead>[],
  groupName?: string,
  groupId?: string
): Promise<{ searchGroups: SearchGroup[]; targetGroupId: string }> {
  return request('POST', '/leads/import', { leads, groupName, groupId });
}
