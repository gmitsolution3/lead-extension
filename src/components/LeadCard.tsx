import { Phone, Mail, Globe, MapPin, ChevronRight, Trash2, FileText } from 'lucide-react';
import type { Lead } from '@/types/lead';

interface LeadCardProps {
  lead: Lead;
  onClick?: () => void;
  onDelete?: (leadId: string) => void;
}

function FacebookIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor">
      <path d="M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function InstagramIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2" y="2" width="20" height="20" rx="5" ry="5" />
      <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z" />
      <line x1="17.5" y1="6.5" x2="17.51" y2="6.5" />
    </svg>
  );
}

function LinkedInIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M16 8a6 6 0 0 1 6 6v7h-4v-7a2 2 0 0 0-2-2 2 2 0 0 0-2 2v7h-4v-7a6 6 0 0 1 6-6z" />
      <rect x="2" y="9" width="4" height="12" />
      <circle cx="4" cy="4" r="2" />
    </svg>
  );
}

function WhatsAppIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
    </svg>
  );
}

export function LeadCard({ lead, onClick, onDelete }: LeadCardProps) {
  const noWebsite = !lead.website;

  return (
    <div
      onClick={onClick}
      className={`rounded-xl border p-3.5 text-sm flex flex-col gap-2 transition-all duration-150 cursor-pointer shadow-paper group hover:bg-paper-dark/60 hover:scale-[1.01] active:scale-[0.99] ${
        noWebsite
          ? 'bg-card border-terracotta/40 hover:border-terracotta/70'
          : 'bg-card border-border hover:border-primary/50'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="font-semibold text-foreground text-sm leading-tight group-hover:text-botanical-800 transition truncate">
          {lead.name}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {onDelete && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onDelete(lead.id);
              }}
              className="p-1 rounded-md text-muted-foreground hover:text-terracotta hover:bg-terracotta-50 transition-colors duration-150 cursor-pointer"
              title="Delete lead"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
          <div className="flex items-center gap-0.5 text-[10px] text-muted-foreground group-hover:text-primary font-medium transition">
            <span>View details</span>
            <ChevronRight className="h-3.5 w-3.5 transition-transform duration-150 group-hover:translate-x-0.5" />
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-1.5 pt-0.5">
        {lead.phone && (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Phone className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <span>{lead.phone}</span>
          </div>
        )}

        {lead.email && (
          <div className="flex items-center gap-2 text-xs text-botanical-800 truncate bg-sage-100 border border-sage-300 px-2.5 py-1 rounded-lg">
            <Mail className="h-3.5 w-3.5 shrink-0 text-botanical-700" />
            <span className="truncate font-medium">{lead.email}</span>
          </div>
        )}

        {lead.website ? (
          <div className="flex items-center gap-2 text-xs text-foreground/85 truncate">
            <Globe className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate">{lead.website.replace(/^https?:\/\//, '')}</span>
          </div>
        ) : (
          <div className="flex items-center gap-2 text-xs pt-0.5">
            <Globe className="h-3.5 w-3.5 shrink-0 text-terracotta" />
            <span className="text-terracotta-800 bg-terracotta-50 border border-terracotta-200 px-2 py-0.5 rounded-md text-[11px] font-semibold">
              No website — potential client
            </span>
          </div>
        )}

        {/* Multi-social indicators */}
        {(lead.facebook || lead.instagram || lead.linkedin || lead.whatsapp) && (
          <div className="flex items-center gap-1.5 pt-0.5">
            {lead.facebook && (
              <span
                className="flex items-center justify-center h-5 w-5 rounded-md bg-[#1877f2]/10 border border-[#1877f2]/30 text-[#1877f2]"
                title={`Facebook: ${lead.facebook}`}
              >
                <FacebookIcon className="h-3 w-3" />
              </span>
            )}
            {lead.instagram && (
              <span
                className="flex items-center justify-center h-5 w-5 rounded-md bg-[#e1306c]/10 border border-[#e1306c]/30 text-[#e1306c]"
                title={`Instagram: ${lead.instagram}`}
              >
                <InstagramIcon className="h-3 w-3" />
              </span>
            )}
            {lead.linkedin && (
              <span
                className="flex items-center justify-center h-5 w-5 rounded-md bg-[#0a66c2]/10 border border-[#0a66c2]/30 text-[#0a66c2]"
                title={`LinkedIn: ${lead.linkedin}`}
              >
                <LinkedInIcon className="h-3 w-3" />
              </span>
            )}
            {lead.whatsapp && (
              <span
                className="flex items-center justify-center h-5 w-5 rounded-md bg-[#25D366]/10 border border-[#25D366]/30 text-[#25D366]"
                title={`WhatsApp: ${lead.whatsapp}`}
              >
                <WhatsAppIcon className="h-3 w-3" />
              </span>
            )}
          </div>
        )}

        {lead.address && (
          <div className="flex items-center gap-2 text-xs text-muted-foreground truncate">
            <MapPin className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate">{lead.address}</span>
          </div>
        )}

        {lead.remark && (
          <div className="flex items-center gap-1.5 text-xs text-botanical-800 bg-secondary/80 border border-border px-2.5 py-1 rounded-lg">
            <FileText className="h-3.5 w-3.5 shrink-0 text-botanical-700" />
            <span className="truncate font-normal">
              <span className="font-semibold text-botanical-900">Remark:</span> {lead.remark}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
