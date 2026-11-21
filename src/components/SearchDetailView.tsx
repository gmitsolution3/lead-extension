import { useState, useMemo, useEffect } from 'react';
import { ArrowLeft, Search, X, ChevronDown, Play, Loader2, AlertCircle } from 'lucide-react';
import type { Lead, SearchGroup, PlatformType, ExtractionLimit, Status } from '@/types/lead';
import { LeadCard } from './LeadCard';

interface SearchDetailViewProps {
  group: SearchGroup;
  onBack: () => void;
  onSelectLead: (lead: Lead) => void;
  isExtracting?: boolean;
  isCurrentGroupExtracting?: boolean;
  activeExtractionQuery?: string;
  onStartScraping?: (query: string, platform?: PlatformType, limit?: ExtractionLimit) => void;
  onStopScraping?: () => void;
  selectedPlatform?: PlatformType;
  backendConnected?: boolean | null;
  status?: Status;
  errorMsg?: string;
}

export function SearchDetailView({
  group,
  onBack,
  onSelectLead,
  isExtracting = false,
  isCurrentGroupExtracting = false,
  activeExtractionQuery = '',
  onStartScraping,
  onStopScraping,
  selectedPlatform = 'Google Maps',
  backendConnected = true,
  status = 'idle',
  errorMsg = '',
}: SearchDetailViewProps) {
  const [filterText, setFilterText] = useState('');
  const [filterNoWebsiteOnly, setFilterNoWebsiteOnly] = useState(false);
  const [filterSource, setFilterSource] = useState<string>('ALL');

  useEffect(() => {
    setFilterSource('ALL');
    setFilterText('');
    setFilterNoWebsiteOnly(false);
  }, [group.id]);

  const targetPlatform = useMemo<PlatformType>(() => {
    if (selectedPlatform) return selectedPlatform;
    for (const l of group.leads) {
      if (l.source === 'Facebook') return 'Facebook';
      if (l.source === 'LinkedIn') return 'LinkedIn';
      if (l.source === 'Instagram') return 'Instagram';
      if (l.source === 'Google Maps') return 'Google Maps';
    }
    return 'Google Maps';
  }, [group.leads, selectedPlatform]);

  const handleContinue = () => {
    if (!onStartScraping || backendConnected === false) return;
    onStartScraping(group.query, targetPlatform);
  };

  const availableSources = useMemo(() => {
    const set = new Set<string>();
    group.leads.forEach((l) => {
      if (l.source) set.add(l.source);
    });
    return Array.from(set);
  }, [group.leads]);

  const sourceCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    group.leads.forEach((l) => {
      const src = l.source || 'Unknown';
      counts[src] = (counts[src] || 0) + 1;
    });
    return counts;
  }, [group.leads]);

  const noWebsiteCount = useMemo(
    () => group.leads.filter((l) => !l.website).length,
    [group.leads]
  );

  const filteredLeads = useMemo(() => {
    const term = filterText.toLowerCase().trim();
    return group.leads.filter((lead) => {
      // 1. Source filter
      if (filterSource !== 'ALL' && lead.source !== filterSource) {
        return false;
      }
      // 2. No website filter
      if (filterNoWebsiteOnly && lead.website) return false;
      // 3. Text search filter
      if (!term) return true;
      if (term === 'no website' || term === 'missing website') {
        return !lead.website;
      }
      return (
        (lead.name || '').toLowerCase().includes(term) ||
        (lead.phone || '').toLowerCase().includes(term) ||
        (lead.email || '').toLowerCase().includes(term) ||
        (lead.website || '').toLowerCase().includes(term) ||
        (lead.address || '').toLowerCase().includes(term)
      );
    });
  }, [group.leads, filterText, filterNoWebsiteOnly, filterSource]);

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-background text-foreground overflow-hidden">
      {/* 1. Navigation Header Bar */}
      <div className="px-5 py-3 border-b border-border bg-card/90 flex items-center justify-between gap-2 shrink-0 backdrop-blur-xs">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <button
            type="button"
            onClick={onBack}
            className="p-1.5 -ml-1 rounded-lg text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors shrink-0 cursor-pointer"
            title="Back to search history"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div className="font-semibold text-foreground text-sm truncate leading-tight" title={group.query}>
            {group.query || 'Direct Extraction'}
          </div>
          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-secondary text-secondary-foreground border border-border shrink-0">
            {group.leads.length} {group.leads.length === 1 ? 'lead' : 'leads'}
          </span>
        </div>

        {/* Action Controls: Stop or Continue Scraping */}
        <div className="flex items-center gap-1.5 shrink-0">
          {isCurrentGroupExtracting ? (
            <button
              type="button"
              onClick={onStopScraping}
              className="h-8 px-3 rounded-lg bg-terracotta-50 hover:bg-terracotta-100 border border-terracotta-200 text-terracotta-800 text-xs font-semibold flex items-center gap-1.5 transition-all shadow-2xs cursor-pointer animate-pulse"
              title="Stop scraping this search"
            >
              <Loader2 className="h-3.5 w-3.5 animate-spin text-terracotta" />
              <span>Stop</span>
            </button>
          ) : isExtracting ? (
            <button
              type="button"
              onClick={onStopScraping}
              className="h-8 px-2.5 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 text-xs font-semibold flex items-center gap-1.5 transition-all shadow-2xs cursor-pointer"
              title={`Another search is scraping ("${activeExtractionQuery}"). Click to stop.`}
            >
              <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-700" />
              <span>Stop Scraper</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleContinue}
              disabled={backendConnected === false}
              className="h-8 px-3 rounded-lg bg-primary hover:bg-botanical-800 text-primary-foreground text-xs font-semibold flex items-center gap-1.5 transition-all shadow-paper cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              title={backendConnected === false ? 'Server is offline' : `Continue scraping "${group.query}" on ${targetPlatform}`}
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              <span>Continue</span>
            </button>
          )}
        </div>
      </div>

      {/* Live Extraction In-Progress Banner */}
      {isCurrentGroupExtracting && (
        <div className="px-5 py-2 bg-sage-50 border-b border-sage-200 flex items-center justify-between text-xs text-botanical-800 animate-fadeIn shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="relative flex h-2 w-2 shrink-0">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-botanical-500 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-2 w-2 bg-botanical-700"></span>
            </span>
            <span className="font-medium truncate">
              Scraping in progress… <span className="font-semibold text-botanical-900">{group.leads.length} collected</span>
            </span>
          </div>
          <button
            type="button"
            onClick={onStopScraping}
            className="text-[11px] font-semibold text-terracotta hover:text-terracotta-900 bg-white/80 hover:bg-white border border-terracotta-200 px-2.5 py-0.5 rounded-md transition shrink-0 cursor-pointer"
          >
            Stop
          </button>
        </div>
      )}

      {/* Global Extraction Active for another query banner */}
      {isExtracting && !isCurrentGroupExtracting && (
        <div className="px-5 py-2 bg-amber-50 border-b border-amber-200 flex items-center justify-between text-xs text-amber-900 shrink-0">
          <div className="flex items-center gap-1.5 min-w-0">
            <Loader2 className="h-3 w-3 animate-spin text-amber-700 shrink-0" />
            <span className="truncate">
              Extracting <span className="font-semibold">"{activeExtractionQuery}"</span>
            </span>
          </div>
          <button
            type="button"
            onClick={onStopScraping}
            className="text-[11px] font-semibold text-amber-950 bg-white/80 hover:bg-white border border-amber-300 px-2.5 py-0.5 rounded-md transition shrink-0 cursor-pointer"
          >
            Stop
          </button>
        </div>
      )}

      {/* Error notification banner */}
      {status === 'error' && errorMsg && (
        <div className="px-5 py-2 bg-terracotta-50 border-b border-terracotta-200 flex items-center gap-2 text-xs text-terracotta-800 shrink-0">
          <AlertCircle className="h-3.5 w-3.5 text-terracotta shrink-0" />
          <span className="truncate leading-tight">{errorMsg}</span>
        </div>
      )}

      {/* 2. Local Filter Bar */}
      <div className="px-5 py-2.5 bg-background flex items-center gap-2 shrink-0 border-b border-border">
        <div className="relative flex-1">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
          <input
            type="text"
            placeholder="Filter leads by name, phone, address..."
            className="w-full h-8 rounded-lg bg-card border border-border pl-8 pr-7 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary/40 transition duration-150 shadow-2xs"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
          />
          {filterText && (
            <button
              type="button"
              onClick={() => setFilterText('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {/* Platform Source Filter */}
        {availableSources.length > 1 && (
          <div className="relative shrink-0">
            <select
              value={filterSource}
              onChange={(e) => setFilterSource(e.target.value)}
              className={`text-[11px] h-8 pl-2.5 pr-6 rounded-lg font-medium transition-all duration-150 cursor-pointer appearance-none focus:outline-none ${
                filterSource !== 'ALL'
                  ? 'bg-sage-100 border border-sage-300 text-botanical-800 shadow-2xs'
                  : 'bg-card border border-border text-foreground hover:border-primary/40'
              }`}
              title="Filter leads by platform source"
            >
              <option value="ALL" className="bg-card text-foreground">
                Source: All ({group.leads.length})
              </option>
              {availableSources.map((src) => {
                const count = sourceCounts[src] || 0;
                const displayName = src === 'Google Maps' ? 'Maps' : src;
                return (
                  <option key={src} value={src} className="bg-card text-foreground">
                    {displayName} ({count})
                  </option>
                );
              })}
            </select>
            <ChevronDown className="absolute right-2 top-1/2 -translate-y-1/2 h-3 w-3 text-muted-foreground pointer-events-none" />
          </div>
        )}

        {noWebsiteCount > 0 && (
          <button
            type="button"
            onClick={() => setFilterNoWebsiteOnly((prev) => !prev)}
            className={`text-[11px] h-8 px-2.5 rounded-lg transition-all duration-150 shrink-0 font-medium cursor-pointer ${
              filterNoWebsiteOnly
                ? 'bg-primary text-primary-foreground font-semibold shadow-xs'
                : 'bg-card border border-border text-muted-foreground hover:text-foreground'
            }`}
            title="Filter leads without websites"
          >
            No Website ({noWebsiteCount})
          </button>
        )}
      </div>

      {/* 3. Scrollable Leads List */}
      <div className="flex-1 min-h-0 overflow-y-auto px-5 py-3 flex flex-col gap-2.5 pr-4 pb-4">
        {group.leads.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-muted-foreground text-xs py-16 gap-1.5">
            <span className="font-medium text-foreground">No leads yet</span>
            <span className="text-[11px] text-muted-foreground">
              Extraction in progress or no places found.
            </span>
          </div>
        ) : filteredLeads.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-muted-foreground text-xs py-16 gap-1.5">
            <span className="font-medium text-foreground">No matches found</span>
            <span className="text-[11px] text-muted-foreground">
              Try adjusting your filter search query.
            </span>
          </div>
        ) : (
          filteredLeads.map((lead) => (
            <LeadCard
              key={lead.id}
              lead={lead}
              onClick={() => onSelectLead(lead)}
            />
          ))
        )}
      </div>
    </div>
  );
}
