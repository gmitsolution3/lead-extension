import { Search, Loader2, CheckCircle2, AlertCircle } from 'lucide-react';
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
      {/* Platform Selector */}
      <div className="flex items-center justify-between text-xs">
        <span className="text-[11px] font-semibold text-zinc-400 uppercase tracking-wider">
          Platform
        </span>
        <div className="flex items-center bg-surface border border-zinc-800 rounded-lg p-0.5 text-[11px]">
          {platformOptions.map((p) => (
            <button
              key={p}
              type="button"
              disabled={isExtracting}
              onClick={() => setSelectedPlatform?.(p)}
              className={`px-2 py-0.5 rounded-md font-medium transition-all duration-150 ${
                selectedPlatform === p
                  ? 'bg-brand text-black font-bold shadow-xs'
                  : 'text-zinc-400 hover:text-zinc-200'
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
        <span className="text-[11px] font-semibold text-zinc-400 uppercase tracking-wider">
          Target Limit
        </span>
        <div className="flex items-center bg-surface border border-zinc-800 rounded-lg p-0.5 text-[11px]">
          {limitOptions.map((opt) => (
            <button
              key={opt}
              type="button"
              disabled={isExtracting}
              onClick={() => setLimit?.(opt)}
              className={`px-2.5 py-0.5 rounded-md font-medium transition-all duration-150 ${
                limit === opt
                  ? 'bg-brand text-black font-bold shadow-xs'
                  : 'text-zinc-400 hover:text-zinc-200'
              } disabled:opacity-40 disabled:cursor-not-allowed`}
            >
              {opt === 0 ? 'All' : opt}
            </button>
          ))}
        </div>
      </div>

      {/* Matte dark search field */}
      <div className="relative">
        <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-zinc-500" />
        <input
          type="text"
          placeholder={searchPlaceholder}
          className="w-full h-11 rounded-xl bg-surface-alt border border-zinc-800 pl-10 pr-3.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-brand focus:ring-1 focus:ring-brand/50 disabled:opacity-40 transition-all duration-150"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && !isExtracting && query.trim() && handleStart()}
          disabled={isExtracting}
        />
      </div>

      {/* Action buttons */}
      {!isExtracting ? (
        <button
          onClick={() => handleStart()}
          disabled={!query.trim()}
          className="w-full h-11 rounded-xl bg-brand text-black font-bold text-sm flex items-center justify-center gap-2 hover:bg-brand-hover active:scale-[0.99] disabled:opacity-35 disabled:cursor-not-allowed disabled:hover:bg-brand transition-all duration-150 shadow-md shadow-brand/10"
        >
          <Search className="h-4 w-4 stroke-[2.5]" />
          Start Extraction
        </button>
      ) : (
        <button
          onClick={handleStop}
          className="w-full h-11 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-300 font-semibold text-sm flex items-center justify-center gap-2 hover:bg-rose-500/25 active:scale-[0.99] transition duration-150"
        >
          <Loader2 className="h-4 w-4 animate-spin" />
          Stop Extraction
        </button>
      )}

      {/* Status banners */}
      {status === 'done' && (
        <div className="flex items-center gap-2.5 text-xs text-emerald-300 bg-surface border border-emerald-500/30 rounded-xl px-3.5 py-2.5 font-medium shadow-xs">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
          <span>Extraction complete — {leadsCount} lead{leadsCount !== 1 ? 's' : ''} found</span>
        </div>
      )}

      {status === 'error' && (
        <div className="flex items-center gap-2.5 text-xs text-rose-300 bg-rose-950/20 border border-rose-800/40 rounded-xl px-3.5 py-2.5 shadow-xs">
          <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
          <span className="truncate">{errorMsg || 'An error occurred during extraction.'}</span>
        </div>
      )}

      {isExtracting && (
        <div className="flex items-center gap-2.5 text-xs text-brand bg-surface border border-brand/25 rounded-xl px-3.5 py-2.5 font-medium shadow-xs">
          <Loader2 className="h-4 w-4 animate-spin shrink-0 text-brand" />
          <span>Navigating & Extracting… {leadsCount} lead{leadsCount !== 1 ? 's' : ''} collected</span>
        </div>
      )}
    </div>
  );
}
