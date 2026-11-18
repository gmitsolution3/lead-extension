import { Target } from 'lucide-react';

interface HeaderProps {
  platform: string;
  platformColor: string;
}

export function Header({ platform, platformColor }: HeaderProps) {
  const isGoogleMaps = platform === 'Google Maps';

  return (
    <div className="px-5 pt-4 pb-3.5 border-b border-border bg-card/90 backdrop-blur-xs">
      <div className="flex items-center justify-between">
        {/* Left: Crisp branding with botanical icon badge and title */}
        <div className="flex items-center gap-2.5">
          <div className="h-8 w-8 rounded-xl bg-botanical-50 border border-botanical-200/80 flex items-center justify-center text-botanical shadow-2xs">
            <Target className="h-4 w-4 text-botanical-700" />
          </div>
          <div>
            <h1 className="text-base font-semibold tracking-tight text-foreground leading-tight">
              Lead Scraper
            </h1>
          </div>
        </div>

        {/* Right: Modern rounded pill badge matching dashboard theme */}
        {isGoogleMaps ? (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-sage-100 text-botanical-800 border border-sage-300 shadow-2xs">
            <span className="relative flex h-1.5 w-1.5">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-botanical-500 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-botanical-700"></span>
            </span>
            {platform}
          </span>
        ) : (
          <span
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-semibold shadow-2xs"
            style={{
              backgroundColor: platformColor + '14',
              color: platformColor,
              border: `1px solid ${platformColor}35`,
            }}
          >
            <span
              className="inline-flex rounded-full h-1.5 w-1.5"
              style={{ backgroundColor: platformColor }}
            />
            {platform}
          </span>
        )}
      </div>

      <p className="text-xs text-muted-foreground mt-2 font-normal leading-relaxed">
        {platform === 'Google Maps'
          ? 'Scrapes all results from the active Google Maps search'
          : platform === 'Facebook'
          ? 'Scrapes Facebook pages and contact details from search'
          : platform === 'LinkedIn'
          ? 'Scrapes company profiles and insights from search'
          : platform === 'Instagram'
          ? 'Scrapes profile leads and tags from search'
          : 'Ready to extract leads from search results'}
      </p>
    </div>
  );
}
