import { useState, useMemo, useRef, useEffect } from 'react';
import { ArrowLeft, Trash2, Search, X, Download, Upload, ChevronDown } from 'lucide-react';
import type { Lead, SearchGroup } from '@/types/lead';
import { LeadCard } from './LeadCard';

interface SearchDetailViewProps {
  group: SearchGroup;
  onBack: () => void;
  onDeleteGroup: (groupId: string) => void;
  onDeleteLead: (groupId: string, leadId: string) => void;
  onExportCSV: (group: SearchGroup) => void;
  onExportXML: (group: SearchGroup) => void;
  onSelectLead: (lead: Lead) => void;
  onImportCSV?: (file: File, groupId: string) => void;
}

function formatRelativeTime(timestamp: number): string {
  if (!timestamp) return '';
  const d = new Date(timestamp);
  const now = new Date();
  const diffMs = now.getTime() - d.getTime();
  const diffMin = Math.floor(diffMs / 60000);
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function SearchDetailView({
  group,
  onBack,
  onDeleteGroup,
  onDeleteLead,
  onExportCSV,
  onExportXML,
  onSelectLead,
  onImportCSV,
}: SearchDetailViewProps) {
  const [filterText, setFilterText] = useState('');
  const [filterNoWebsiteOnly, setFilterNoWebsiteOnly] = useState(false);
  const [filterSource, setFilterSource] = useState<string>('ALL');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setFilterSource('ALL');
    setFilterText('');
    setFilterNoWebsiteOnly(false);
  }, [group.id]);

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

  const handleDeleteGroup = () => {
    const confirmed = window.confirm(
      `Delete search group "${group.query}" and its ${group.leads.length} lead${
        group.leads.length !== 1 ? 's' : ''
      }?`
    );
    if (confirmed) {
      onDeleteGroup(group.id);
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-background text-foreground overflow-hidden">
      {/* 1. Navigation Header Bar */}
      <div className="px-5 py-3.5 border-b border-border bg-card/90 flex items-center justify-between gap-2 shrink-0 backdrop-blur-xs">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <button
            type="button"
            onClick={onBack}
            className="p-1.5 -ml-1 rounded-lg text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors shrink-0 cursor-pointer"
            title="Back to search history"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div className="font-semibold text-foreground text-sm truncate leading-tight">
            {group.query || 'Direct Extraction'}
          </div>
          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-secondary text-secondary-foreground border border-border shrink-0">
            {group.leads.length} {group.leads.length === 1 ? 'lead' : 'leads'}
          </span>
          <span className="text-[10px] text-muted-foreground shrink-0 hidden sm:inline">
            {formatRelativeTime(group.createdAt)}
          </span>
        </div>

        <button
          type="button"
          onClick={handleDeleteGroup}
          className="p-1.5 rounded-lg text-muted-foreground hover:text-terracotta hover:bg-terracotta-50 transition-colors shrink-0 cursor-pointer"
          title="Delete this entire search session"
        >
          <Trash2 className="h-4 w-4" />
        </button>
      </div>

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
      <div className="flex-1 min-h-0 overflow-y-auto px-5 py-3 flex flex-col gap-2.5 pr-4">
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
              onDelete={(leadId) => onDeleteLead(group.id, leadId)}
            />
          ))
        )}
      </div>

      {/* 4. Fixed Export & Import Footer */}
      <div className="p-3 border-t border-border bg-card/90 flex items-center gap-2 shrink-0 backdrop-blur-xs">
        <input
          ref={fileInputRef}
          type="file"
          accept=".csv"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file && onImportCSV) {
              onImportCSV(file, group.id);
            }
            e.target.value = '';
          }}
        />
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="h-9 px-3 rounded-xl bg-secondary/80 hover:bg-secondary border border-border text-xs text-secondary-foreground font-medium flex items-center justify-center gap-1.5 transition-all duration-150 shadow-2xs shrink-0 cursor-pointer"
          title="Import external or backup CSV leads directly into this search group"
        >
          <Upload className="h-3.5 w-3.5 text-muted-foreground" />
          <span>Import CSV</span>
        </button>
        <button
          type="button"
          onClick={() => onExportCSV(group)}
          disabled={group.leads.length === 0}
          className="flex-1 h-9 rounded-xl bg-primary hover:bg-botanical-800 text-primary-foreground text-xs font-medium flex items-center justify-center gap-1.5 transition-all duration-150 disabled:opacity-30 disabled:cursor-not-allowed shadow-paper cursor-pointer"
        >
          <Download className="h-3.5 w-3.5 text-primary-foreground" />
          <span>Export CSV</span>
        </button>
        <button
          type="button"
          onClick={() => onExportXML(group)}
          disabled={group.leads.length === 0}
          className="flex-1 h-9 rounded-xl bg-secondary/80 hover:bg-secondary border border-border text-xs text-secondary-foreground font-medium flex items-center justify-center gap-1.5 transition-all duration-150 disabled:opacity-30 disabled:cursor-not-allowed shadow-2xs cursor-pointer"
        >
          <Download className="h-3.5 w-3.5 text-muted-foreground" />
          <span>Export XML</span>
        </button>
      </div>
    </div>
  );
}
