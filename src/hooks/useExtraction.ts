import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import type { SearchGroup, Status, ExtractionStatusResponse, ExtractionLimit, PlatformType } from '@/types/lead';
import { sendMessageWithRetry } from '@/lib/messaging';
import { parseLeadsFromCsv } from '@/lib/exporters';

export type ActiveView =
  | { name: 'HOME' }
  | { name: 'GROUP_DETAIL'; groupId: string };

// Detect which platform is open in the active tab
export function detectPlatform(url: string): PlatformType {
  const lower = (url || '').toLowerCase();
  if (lower.includes('google.com/maps')) return 'Google Maps';
  if (lower.includes('facebook.com')) return 'Facebook';
  if (lower.includes('linkedin.com')) return 'LinkedIn';
  if (lower.includes('instagram.com')) return 'Instagram';
  return 'Google Maps';
}

export function useExtraction() {
  const [status, setStatus] = useState<Status>('idle');
  const [errorMsg, setErrorMsg] = useState('');
  const [backendConnected, setBackendConnected] = useState<boolean | null>(null);
  const [backendError, setBackendError] = useState<string>('');
  const [query, setQuery] = useState('');
  const [activeExtractionQuery, setActiveExtractionQuery] = useState<string>('');
  const [searchGroups, setSearchGroups] = useState<SearchGroup[]>([]);
  const [currentView, setCurrentView] = useState<ActiveView>({ name: 'HOME' });
  const [platform, setPlatform] = useState<PlatformType>('Google Maps');
  const [selectedPlatform, setSelectedPlatform] = useState<PlatformType>('Google Maps');
  const [tabId, setTabId] = useState<number | null>(null);

  const [limit, setLimit] = useState<ExtractionLimit>(() => {
    try {
      const s = localStorage.getItem('lead_scraper_limit');
      if (s !== null) {
        const val = Number(s);
        if ([25, 50, 100, 0].includes(val)) return val as ExtractionLimit;
      }
    } catch {
      /* ignore */
    }
    return 50;
  });

  const updateLimit = useCallback((newLimit: ExtractionLimit) => {
    setLimit(newLimit);
    try {
      localStorage.setItem('lead_scraper_limit', String(newLimit));
    } catch {
      /* ignore */
    }
  }, []);

  const pendingGroupQueryRef = useRef<string>('');

  // ── Fetch active browser tab info ──────────────────────────────────────────
  useEffect(() => {
    try {
      chrome.tabs.query({ active: true, lastFocusedWindow: true }, (tabs) => {
        if (chrome.runtime.lastError) return;
        const tab = tabs[0];
        if (tab?.url) {
          const detected = detectPlatform(tab.url);
          setPlatform(detected);
          setSelectedPlatform(detected);
        }
        if (tab?.id) setTabId(tab.id);
      });
    } catch {
      /* ignore tab query errors */
    }
  }, []);

  // ── Restore State on Popup Open ───────────────────────────────────────────
  useEffect(() => {
    sendMessageWithRetry({ type: 'GET_EXTRACTION_STATUS' }, (res: ExtractionStatusResponse) => {
      if (res?.isExtracting) {
        setStatus('extracting');
        if (res.activeQuery) {
          const cleanActive = res.activeQuery.trim().toLowerCase();
          setQuery(cleanActive);
          setActiveExtractionQuery(cleanActive);
          pendingGroupQueryRef.current = cleanActive;
        }
        if (res.activeTabId) {
          setTabId(res.activeTabId);
        }
        if (res.platform) {
          setSelectedPlatform(res.platform);
        }
      }
    });
  }, []);

  // ── Helper to update search groups & handle view sync ─────────────────────
  const updateGroups = useCallback((groups: SearchGroup[]) => {
    setSearchGroups(groups);

    // Auto-navigate to newly started search group
    if (pendingGroupQueryRef.current) {
      const match = groups.find(
        (g) => g.query.trim().toLowerCase() === pendingGroupQueryRef.current.toLowerCase()
      );
      if (match) {
        setCurrentView({ name: 'GROUP_DETAIL', groupId: match.id });
        pendingGroupQueryRef.current = '';
      }
    }

    // Deletion safety: if viewed group no longer exists, return to Home
    setCurrentView((prev) => {
      if (prev.name === 'GROUP_DETAIL') {
        const stillExists = groups.some((g) => g.id === prev.groupId);
        if (!stillExists) {
          return { name: 'HOME' };
        }
      }
      return prev;
    });
  }, []);

  // ── Load stored search groups ─────────────────────────────────────────────
  const refreshSearchGroups = useCallback(() => {
    sendMessageWithRetry({ type: 'GET_SEARCH_GROUPS' }, (res) => {
      if (res?.status === 'error' || res?.error) {
        setBackendConnected(false);
        setBackendError(res.error || 'Unable to connect to the server.');
        console.warn('[LeadScraper] Server disconnected:', res.error);
      } else if (res?.searchGroups) {
        setBackendConnected(true);
        setBackendError('');
        updateGroups(res.searchGroups);
      }
    });
  }, [updateGroups]);

  useEffect(() => {
    refreshSearchGroups();
  }, [refreshSearchGroups]);

  // ── Poll while extracting to reflect real-time lead counts ────────────────
  useEffect(() => {
    if (status !== 'extracting') return;
    const id = setInterval(refreshSearchGroups, 1500);
    return () => clearInterval(id);
  }, [status, refreshSearchGroups]);

  // ── Listen for messages from background/content ───────────────────────────
  useEffect(() => {
    const handler = (msg: any) => {
      if (msg.type === 'EXTRACTION_DONE') {
        setStatus('done');
        setActiveExtractionQuery('');
        refreshSearchGroups();
      }
      if (msg.type === 'EXTRACTION_ERROR') {
        setStatus('error');
        setActiveExtractionQuery('');
        setErrorMsg(msg.message || 'Something went wrong.');
      }
      if (msg.type === 'SEARCH_GROUPS_UPDATED') {
        if (msg.searchGroups) {
          updateGroups(msg.searchGroups);
        } else {
          refreshSearchGroups();
        }
      }
      if (msg.type === 'LEADS_UPDATED') {
        refreshSearchGroups();
      }
    };
    chrome.runtime.onMessage.addListener(handler);
    return () => chrome.runtime.onMessage.removeListener(handler);
  }, [refreshSearchGroups, updateGroups]);

  // ── Navigation Handlers ───────────────────────────────────────────────────
  const openGroup = useCallback((groupId: string) => {
    setCurrentView({ name: 'GROUP_DETAIL', groupId });
  }, []);

  const goBack = useCallback(() => {
    setCurrentView({ name: 'HOME' });
  }, []);

  // ── Start extraction (Auto-route to Search Detail View) ───────────────────
  const handleStart = (
    limitOverride?: ExtractionLimit,
    platformOverride?: PlatformType,
    queryOverride?: string
  ) => {
    if (backendConnected === false) {
      setStatus('error');
      setErrorMsg('Server is offline. Please ensure the server is running to collect and save leads.');
      return;
    }
    const rawTarget = queryOverride !== undefined ? queryOverride : query;
    if (!rawTarget || !rawTarget.trim()) return;
    const trimmed = rawTarget.trim().toLowerCase();
    const effectiveLimit = limitOverride !== undefined ? limitOverride : limit;
    const effectivePlatform = platformOverride || selectedPlatform;

    setStatus('extracting');
    setActiveExtractionQuery(trimmed);
    setErrorMsg('');
    pendingGroupQueryRef.current = trimmed;
    setQuery(trimmed);

    // If matching group already exists, immediately switch view
    const existing = searchGroups.find(
      (g) => g.query.trim().toLowerCase() === trimmed
    );
    if (existing) {
      setCurrentView({ name: 'GROUP_DETAIL', groupId: existing.id });
      pendingGroupQueryRef.current = '';
    }

    const sendStartCmd = (targetTabId: number) => {
      sendMessageWithRetry(
        {
          type: 'START_SEARCH',
          query: trimmed,
          tabId: targetTabId,
          limit: effectiveLimit,
          platform: effectivePlatform,
        },
        (res) => {
          if (!res) {
            setStatus('error');
            setActiveExtractionQuery('');
            setErrorMsg('Could not connect to background service. Please reload the extension.');
          } else if (res?.status === 'error') {
            setStatus('error');
            setActiveExtractionQuery('');
            setErrorMsg(res.message || 'Invalid tab.');
          }
        }
      );
    };

    try {
      chrome.tabs.query({ active: true, lastFocusedWindow: true }, (tabs) => {
        const id = tabs[0]?.id || tabId;
        if (id) {
          setTabId(id);
          sendStartCmd(id);
        } else {
          setStatus('error');
          setActiveExtractionQuery('');
          setErrorMsg('No active tab found.');
        }
      });
    } catch {
      if (tabId) {
        sendStartCmd(tabId);
      } else {
        setStatus('error');
        setActiveExtractionQuery('');
        setErrorMsg('No active tab found.');
      }
    }
  };

  // ── Stop extraction ───────────────────────────────────────────────────────
  const handleStop = () => {
    setStatus('idle');
    setActiveExtractionQuery('');
    sendMessageWithRetry({ type: 'STOP_SEARCH', tabId });
  };

  // ── Import leads from CSV ────────────────────────────────────────────────
  const handleImportCSV = async (file: File, targetGroupId?: string): Promise<boolean> => {
    try {
      const text = await file.text();
      const parsed = parseLeadsFromCsv(text);
      if (parsed.length === 0) {
        alert('No valid leads found in CSV. Please verify column headers (Name is required).');
        return false;
      }

      const defaultGroupName = file.name.replace(/\.[^/.]+$/, '').trim() || 'Imported Leads';
      let chosenGroupName = defaultGroupName;

      if (!targetGroupId) {
        const inputName = window.prompt('Enter Search Group name for imported leads:', defaultGroupName);
        if (inputName === null) {
          return false; // User cancelled
        }
        chosenGroupName = inputName.trim() || defaultGroupName;
      }

      return new Promise<boolean>((resolve) => {
        sendMessageWithRetry(
          {
            type: 'IMPORT_LEADS',
            leads: parsed,
            groupName: chosenGroupName,
            groupId: targetGroupId,
          },
          (res) => {
            if (res?.status === 'error' || res?.error) {
              alert('Failed to import leads: ' + (res.error || 'Backend API error'));
              resolve(false);
              return;
            }
            if (res?.searchGroups) {
              updateGroups(res.searchGroups);
              if (res.targetGroupId) {
                setCurrentView({ name: 'GROUP_DETAIL', groupId: res.targetGroupId });
              }
            } else {
              refreshSearchGroups();
            }
            resolve(true);
          }
        );
      });
    } catch (err: any) {
      console.error('Failed to import CSV:', err);
      alert('Failed to parse CSV file: ' + (err?.message || err));
      return false;
    }
  };

  // ── Update lead remark ───────────────────────────────────────────────────
  const handleUpdateRemark = (groupId: string, leadId: string, remark: string) => {
    sendMessageWithRetry({ type: 'UPDATE_LEAD_REMARK', groupId, leadId, remark }, (res) => {
      if (res?.status === 'error' || res?.error) {
        console.error('Failed to update remark:', res?.error);
      } else if (res?.searchGroups) {
        updateGroups(res.searchGroups);
      } else {
        refreshSearchGroups();
      }
    });
  };

  // ── Delete single lead from group ────────────────────────────────────────
  const handleDeleteLead = (groupId: string, leadId: string) => {
    sendMessageWithRetry({ type: 'DELETE_LEAD', groupId, leadId }, (res) => {
      if (res?.status === 'error' || res?.error) {
        console.error('Failed to delete lead:', res?.error);
      } else if (res?.searchGroups) {
        updateGroups(res.searchGroups);
      } else {
        refreshSearchGroups();
      }
    });
  };

  // ── Delete search group (with immediate back routing) ─────────────────────
  const handleDeleteSearchGroup = (groupId: string) => {
    if (currentView.name === 'GROUP_DETAIL' && currentView.groupId === groupId) {
      goBack();
    }
    sendMessageWithRetry({ type: 'DELETE_SEARCH_GROUP', groupId }, (res) => {
      if (res?.status === 'error' || res?.error) {
        console.error('Failed to delete search group:', res?.error);
      } else if (res?.searchGroups) {
        updateGroups(res.searchGroups);
      } else {
        refreshSearchGroups();
      }
    });
  };

  // ── Export group leads ───────────────────────────────────────────────────
  const handleExportGroupCSV = (group: SearchGroup) => {
    sendMessageWithRetry({
      type: 'EXPORT_GROUP_CSV',
      leads: group.leads,
      queryName: group.query,
    });
  };

  const handleExportGroupXML = (group: SearchGroup) => {
    sendMessageWithRetry({
      type: 'EXPORT_GROUP_XML',
      leads: group.leads,
      queryName: group.query,
    });
  };

  const isExtracting = status === 'extracting';
  const platformColor =
    selectedPlatform === 'Google Maps'
      ? '#34a853'
      : selectedPlatform === 'Facebook'
      ? '#1877f2'
      : selectedPlatform === 'LinkedIn'
      ? '#0a66c2'
      : selectedPlatform === 'Instagram'
      ? '#e1306c'
      : '#6b7280';

  const totalLeadsCount = useMemo(
    () => searchGroups.reduce((acc, g) => acc + g.leads.length, 0),
    [searchGroups]
  );

  const activeGroupLeadsCount = useMemo(() => {
    if (!query.trim()) return totalLeadsCount;
    const match = searchGroups.find(
      (g) => g.query.trim().toLowerCase() === query.trim().toLowerCase()
    );
    return match ? match.leads.length : 0;
  }, [searchGroups, query, totalLeadsCount]);

  return {
    status,
    errorMsg,
    query,
    setQuery,
    searchGroups,
    currentView,
    openGroup,
    goBack,
    platform: selectedPlatform,
    detectedPlatform: platform,
    platformColor,
    selectedPlatform,
    setSelectedPlatform,
    tabId,
    isExtracting,
    activeExtractionQuery,
    totalLeadsCount,
    activeGroupLeadsCount,
    handleStart,
    handleStop,
    limit,
    setLimit: updateLimit,
    handleImportCSV,
    handleDeleteLead,
    handleUpdateRemark,
    handleDeleteSearchGroup,
    handleExportGroupCSV,
    handleExportGroupXML,
    refreshSearchGroups,
    backendConnected,
    backendError,
  };
}
