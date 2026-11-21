import { Search, Loader2, CheckCircle2, AlertCircle, AlertTriangle } from 'lucide-react';
import type { Status, ExtractionLimit, PlatformType } from '@/types/lead';

interface SearchControlsProps {
  query: string;
  setQuery: (query: string) => void;
  isExtracting: boolean;
  status: Status;
  errorMsg: string;
  leadsCount: number;
  handleStart: (limitOverride?: ExtractionLimit, platformOverride?: PlatformType) => void;
  handleStop: () => void;
  limit?: ExtractionLimit;
  setLimit?: (limit: ExtractionLimit) => void;
  selectedPlatform?: PlatformType;
  setSelectedPlatform?: (platform: PlatformType) => void;
  backendConnected?: boolean | null;
}

const platformOptions: PlatformType[] = ['Google Maps', 'Facebook', 'LinkedIn', 'Instagram'];

const platformLabels: Record<PlatformType, string> = {
  'Google Maps': 'Maps',
  'Facebook': 'Facebook',
  'LinkedIn': 'LinkedIn',
  'Instagram': 'Instagram',
};

export function SearchControls({
  query,
  setQuery,
  isExtracting,
  status,
  errorMsg,
  leadsCount,
  handleStart,
  handleStop,
  limit = 50,
  setLimit,
  selectedPlatform = 'Google Maps',
  setSelectedPlatform,
  backendConnected,
}: SearchControlsProps) {
  const limitOptions: ExtractionLimit[] = [25, 50, 100, 0];

  const searchPlaceholder =
    selectedPlatform === 'Facebook'
      ? 'e.g. Pet shop Mirpur or restaurant Dhaka'
      : selectedPlatform === 'LinkedIn'
      ? 'e.g. Software company or IT agency'
      : selectedPlatform === 'Instagram'
      ? 'e.g. bakery or clothing boutique'
      : 'e.g. English medium school Dhaka';

  return (
    <div className="px-5 pt-3.5 flex flex-col gap-2.5">
      {/* Backend Offline Warning Banner */}
      {backendConnected === false && (
        <div className="flex items-start gap-2.5 text-xs text-amber-900 bg-amber-50/90 border border-amber-300 rounded-xl p-3 shadow-2xs animate-fadeIn">
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 mt-0.5" />
          <div className="flex flex-col gap-0.5 min-w-0">
            <span className="font-semibold text-amber-950 text-xs">Server Offline</span>
            <span className="text-[11px] text-amber-800 leading-tight">
              Unable to connect to the server. Please ensure the server is running to collect and save leads.
            </span>
          </div>
        </div>
      )}

      {/* Platform Selector */}
      <div className="flex items-center justify-between text-xs">
        <span className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
          Platform
        </span>
        <div className="flex items-center bg-secondary/70 border border-border rounded-xl p-1 text-[11px]">
          {platformOptions.map((p) => (
            <button
              key={p}
              type="button"
              disabled={isExtracting}
              onClick={() => setSelectedPlatform?.(p)}
              className={`px-2 py-0.5 rounded-lg font-medium transition-all duration-150 cursor-pointer ${
                selectedPlatform === p
                  ? 'bg-primary text-primary-foreground font-semibold shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              } disabled:opacity-40 disabled:cursor-not-allowed`}
              title={`Scrape ${p}`}
            >
              {platformLabels[p]}
            </button>
          ))}
        </div>
      </div>

      {/* Target limit safeguard selector */}
      <div className="flex items-center justify-between text-xs">
        <span className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
          Target Limit
        </span>
        <div className="flex items-center bg-secondary/70 border border-border rounded-xl p-1 text-[11px]">
          {limitOptions.map((opt) => (
            <button
              key={opt}
              type="button"
              disabled={isExtracting}
              onClick={() => setLimit?.(opt)}
              className={`px-2.5 py-0.5 rounded-lg font-medium transition-all duration-150 cursor-pointer ${
                limit === opt
                  ? 'bg-primary text-primary-foreground font-semibold shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              } disabled:opacity-40 disabled:cursor-not-allowed`}
            >
              {opt === 0 ? 'All' : opt}
            </button>
          ))}
        </div>
      </div>

      {/* Search Input matching dashboard input */}
      <div className="relative">
        <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
        <input
          type="text"
          placeholder={searchPlaceholder}
          className="w-full h-11 rounded-xl bg-card border border-border pl-10 pr-3.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 shadow-2xs transition-all duration-150"
          value={query}
          onChange={(e) => setQuery(e.target.value.toLowerCase())}
          onKeyDown={(e) => e.key === 'Enter' && !isExtracting && query.trim() && handleStart()}
          disabled={isExtracting}
        />
      </div>

      {/* Action buttons */}
      {!isExtracting ? (
        <button
          onClick={() => handleStart()}
          disabled={!query.trim() || backendConnected === false}
          className="w-full h-11 rounded-xl bg-primary text-primary-foreground font-semibold text-sm flex items-center justify-center gap-2 hover:bg-botanical-800 active:scale-[0.99] disabled:opacity-40 disabled:cursor-not-allowed shadow-paper transition-all duration-150 cursor-pointer"
          title={backendConnected === false ? 'Server is offline. Please ensure the server is running.' : 'Start Extraction'}
        >
          <Search className="h-4 w-4 stroke-[2.5]" />
          Start Extraction
        </button>
      ) : (
        <button
          onClick={handleStop}
          className="w-full h-11 rounded-xl bg-terracotta-50 border border-terracotta-200 text-terracotta-800 font-semibold text-sm flex items-center justify-center gap-2 hover:bg-terracotta-100 active:scale-[0.99] transition duration-150 shadow-xs cursor-pointer"
        >
          <Loader2 className="h-4 w-4 animate-spin text-terracotta" />
          Stop Extraction
        </button>
      )}

      {/* Status banners */}
      {status === 'done' && (
        <div className="flex items-center gap-2.5 text-xs text-botanical-800 bg-sage-50 border border-sage-300 rounded-xl px-3.5 py-2.5 font-medium shadow-2xs">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-botanical-700" />
          <span>Extraction complete — {leadsCount} lead{leadsCount !== 1 ? 's' : ''} found</span>
        </div>
      )}

      {status === 'error' && (
        <div className="flex items-start gap-2.5 text-xs text-terracotta-800 bg-terracotta-50 border border-terracotta-200 rounded-xl px-3.5 py-2.5 font-medium shadow-2xs">
          <AlertCircle className="h-4 w-4 shrink-0 text-terracotta mt-0.5" />
          <span className="break-words leading-tight">{errorMsg || 'An error occurred during extraction.'}</span>
        </div>
      )}

      {isExtracting && (
        <div className="flex items-center gap-2.5 text-xs text-botanical-800 bg-card border border-sage-300 rounded-xl px-3.5 py-2.5 font-medium shadow-2xs">
          <Loader2 className="h-4 w-4 animate-spin shrink-0 text-botanical-700" />
          <span>Navigating & Extracting… {leadsCount} lead{leadsCount !== 1 ? 's' : ''} collected</span>
        </div>
      )}
    </div>
  );
}
