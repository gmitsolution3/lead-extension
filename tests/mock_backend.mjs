// Mock Backend API Handler for Node testing environment
import axios from 'axios';
import { axiosInstance } from '../src/lib/axiosInstance.ts';

let backendGroups = [];

export function resetMockBackend() {
  backendGroups = [];
}

export function getMockBackendGroups() {
  return backendGroups;
}

async function processMockRequest(urlStr, method, body) {
  // GET /search-groups
  if (urlStr.includes('/search-groups') && method === 'GET') {
    return { success: true, data: JSON.parse(JSON.stringify(backendGroups)) };
  }

  // POST /leads/save or /leads
  if (urlStr.includes('/leads/save') || (urlStr.endsWith('/leads') && method === 'POST')) {
    const candidate = body;
    const activeQuery = (candidate.searchQuery || '').trim().toLowerCase() || 'direct extraction';
    let group = backendGroups.find((g) => g.query.trim().toLowerCase() === activeQuery.toLowerCase());
    if (!group) {
      group = {
        id: `group-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
        query: activeQuery,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        leads: [],
      };
      backendGroups.unshift(group);
    } else {
      group.updatedAt = Date.now();
    }

    // Duplicate check matching backend logic
    const normPhone = (candidate.phone || '').replace(/\D/g, '');
    const normName = (candidate.name || '').trim().toLowerCase();
    const dupIndex = group.leads.findIndex((l) => {
      if (candidate.id && (l.id === candidate.id || l.leadId === candidate.id)) return true;
      const exPhone = (l.phone || '').replace(/\D/g, '');
      if (normPhone.length >= 7 && exPhone.length >= 7 && normPhone === exPhone) return true;
      if ((l.name || '').trim().toLowerCase() === normName && normName.length > 0) return true;
      return false;
    });

    if (dupIndex !== -1) {
      const existing = group.leads[dupIndex];
      if (!existing.phone && candidate.phone) existing.phone = candidate.phone;
      if (!existing.email && candidate.email) existing.email = candidate.email;
      if (!existing.website && candidate.website) existing.website = candidate.website;
      if (!existing.address && candidate.address) existing.address = candidate.address;
      if (!existing.facebook && candidate.facebook) existing.facebook = candidate.facebook;
      if (!existing.instagram && candidate.instagram) existing.instagram = candidate.instagram;
      if (!existing.linkedin && candidate.linkedin) existing.linkedin = candidate.linkedin;
      if (!existing.whatsapp && candidate.whatsapp) existing.whatsapp = candidate.whatsapp;
      return { success: true, data: { status: 'merged', count: group.leads.length } };
    } else {
      const leadId = candidate.id || `lead-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
      group.leads.push({ ...candidate, id: leadId, leadId, groupId: group.id });
      return { success: true, data: { status: 'ok', count: group.leads.length } };
    }
  }

  // DELETE /leads/clear
  if (urlStr.includes('/leads/clear') && method === 'DELETE') {
    backendGroups = [];
    return { success: true, data: null };
  }

  // DELETE /leads/group/:groupId/lead/:leadId
  if (urlStr.includes('/leads/group/') && urlStr.includes('/lead/') && method === 'DELETE') {
    const parts = urlStr.split('/leads/group/')[1].split('/lead/');
    const groupId = decodeURIComponent(parts[0]);
    const leadId = decodeURIComponent(parts[1]);
    const grp = backendGroups.find((g) => g.id === groupId);
    if (grp) {
      grp.leads = grp.leads.filter((l) => l.id !== leadId && l.leadId !== leadId);
    }
    return { success: true, data: JSON.parse(JSON.stringify(backendGroups)) };
  }

  // DELETE /leads/group/:groupId
  if (urlStr.includes('/leads/group/') && method === 'DELETE') {
    const groupId = decodeURIComponent(urlStr.split('/leads/group/')[1]);
    backendGroups = backendGroups.filter((g) => g.id !== groupId);
    return { success: true, data: JSON.parse(JSON.stringify(backendGroups)) };
  }

  // GET /leads/known
  if (urlStr.includes('/leads/known')) {
    const q = new URL(urlStr, 'http://localhost:9000').searchParams.get('query') || '';
    const group = backendGroups.find((g) => g.query.trim().toLowerCase() === q.trim().toLowerCase());
    if (!group) {
      return { success: true, data: { phoneDigits: [], normalizedNames: [], websites: [] } };
    }
    const phoneDigits = Array.from(new Set(group.leads.map((l) => (l.phone || '').replace(/\D/g, '')).filter((d) => d.length >= 7)));
    const normalizedNames = Array.from(new Set(group.leads.map((l) => (l.name || '').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '')).filter(Boolean)));
    const websites = Array.from(new Set(group.leads.map((l) => (l.website || '').trim().toLowerCase()).filter((w) => w.length > 6)));
    return { success: true, data: { phoneDigits, normalizedNames, websites } };
  }

  // PATCH /leads/:leadId/remark
  if (urlStr.includes('/remark') && method === 'PATCH') {
    const parts = urlStr.split('/leads/')[1].split('/remark');
    const leadId = decodeURIComponent(parts[0]);
    for (const g of backendGroups) {
      const l = g.leads.find((lead) => lead.id === leadId || lead.leadId === leadId);
      if (l) l.remark = body.remark || '';
    }
    return { success: true, data: JSON.parse(JSON.stringify(backendGroups)) };
  }

  // POST /leads/import
  if (urlStr.includes('/leads/import') && method === 'POST') {
    const { leads = [], groupName = 'Imported Leads', groupId } = body;
    let grp = groupId ? backendGroups.find((g) => g.id === groupId) : null;
    if (!grp) {
      grp = {
        id: `group-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
        query: groupName,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        leads: [],
      };
      backendGroups.unshift(grp);
    }
    for (const raw of leads) {
      const leadId = raw.id || `lead-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
      grp.leads.push({ ...raw, id: leadId, leadId, groupId: grp.id });
    }
    return { success: true, data: { searchGroups: JSON.parse(JSON.stringify(backendGroups)), targetGroupId: grp.id } };
  }

  return { success: true, data: [] };
}

export function setupMockBackend() {
  const customAdapter = async (config) => {
    let urlStr = config.url || '';
    if (!urlStr.startsWith('http')) {
      urlStr = `${config.baseURL || 'http://localhost:9000/api/v1'}${urlStr.startsWith('/') ? '' : '/'}${urlStr}`;
    }
    const method = (config.method || 'GET').toUpperCase();
    let body = {};
    if (config.data) {
      body = typeof config.data === 'string' ? JSON.parse(config.data) : config.data;
    }

    const result = await processMockRequest(urlStr, method, body);
    return {
      data: result,
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
    };
  };

  axiosInstance.defaults.adapter = customAdapter;
  axios.defaults.adapter = customAdapter;

  globalThis.fetch = async (url, options = {}) => {
    const urlStr = String(url);
    const method = (options.method || 'GET').toUpperCase();
    const body = options.body ? (typeof options.body === 'string' ? JSON.parse(options.body) : options.body) : {};
    const result = await processMockRequest(urlStr, method, body);
    return {
      ok: true,
      json: async () => result,
      text: async () => JSON.stringify(result),
    };
  };
}
