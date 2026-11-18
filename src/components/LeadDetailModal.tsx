import { useState, useRef, useEffect } from 'react';
import { Dialog } from '@base-ui/react';
import { X, Phone, Mail, Globe, MapPin, Copy, Check, ExternalLink, Sparkles, MessageSquare, FileText } from 'lucide-react';
import type { Lead } from '@/types/lead';
import { WhatsAppPitchModal } from './WhatsAppPitchModal';

interface LeadDetailModalProps {
  lead: Lead | null;
  isOpen: boolean;
  onClose: () => void;
  onUpdateRemark?: (leadId: string, remark: string) => void;
}

interface CopyFieldRowProps {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string | undefined | null;
  isUrl?: boolean;
}

function FacebookIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z" />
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

function CopyFieldRow({ icon: Icon, label, value, isUrl }: CopyFieldRowProps) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
    };
  }, []);

  if (!value || value.trim() === '') {
    return null;
  }

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
      timerRef.current = setTimeout(() => {
        setCopied(false);
      }, 1800);
    } catch (err) {
      console.error('Failed to copy text: ', err);
    }
  };

  const handleOpenUrl = (e: React.MouseEvent) => {
    e.stopPropagation();
    let targetUrl = value.trim();
    if (!/^https?:\/\//i.test(targetUrl)) {
      targetUrl = `https://${targetUrl}`;
    }
    if (typeof chrome !== 'undefined' && chrome.tabs?.create) {
      chrome.tabs.create({ url: targetUrl });
    } else {
      window.open(targetUrl, '_blank', 'noopener,noreferrer');
    }
  };

  return (
    <div
      onClick={handleCopy}
      className="bg-card border border-border rounded-xl p-3 flex items-center justify-between group cursor-pointer hover:border-primary/50 hover:bg-paper-dark/60 transition duration-150 gap-3 shadow-2xs"
      title="Click to copy"
    >
      <div className="flex items-center gap-2.5 min-w-0 flex-1">
        <div className="h-8 w-8 rounded-lg bg-secondary border border-border flex items-center justify-center shrink-0 text-muted-foreground group-hover:text-primary group-hover:border-primary/40 transition">
          <Icon className="h-4 w-4" />
        </div>
        <div className="flex flex-col min-w-0 flex-1">
          <span className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">
            {label}
          </span>
          <span className="text-xs text-foreground font-medium truncate" title={value}>
            {value}
          </span>
        </div>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        {isUrl && (
          <button
            type="button"
            onClick={handleOpenUrl}
            title="Open website in new tab"
            className="p-1.5 rounded-lg text-muted-foreground hover:text-primary hover:bg-secondary transition cursor-pointer"
          >
            <ExternalLink className="h-3.5 w-3.5" />
          </button>
        )}

        {copied ? (
          <div className="flex items-center gap-1 bg-sage-100 border border-sage-300 px-2 py-1 rounded-md text-botanical-800">
            <Check className="h-3 w-3 text-botanical-700" />
            <span className="text-[10px] font-semibold text-botanical-800">Copied!</span>
          </div>
        ) : (
          <div className="flex items-center gap-1 px-1.5 py-1 text-[10px] text-muted-foreground group-hover:text-primary font-medium transition">
            <Copy className="h-3 w-3" />
            <span>Click to copy</span>
          </div>
        )}
      </div>
    </div>
  );
}

export function LeadDetailModal({
  lead,
  isOpen,
  onClose,
  onUpdateRemark,
}: LeadDetailModalProps) {
  const sanitizedPhone = (lead?.whatsapp || lead?.phone || '').replace(/\D/g, '');
  const [isPitchModalOpen, setIsPitchModalOpen] = useState(false);
  const [remarkText, setRemarkText] = useState(lead?.remark || '');
  const [isRemarkSaved, setIsRemarkSaved] = useState(false);

  useEffect(() => {
    setRemarkText(lead?.remark || '');
    setIsRemarkSaved(false);
  }, [lead?.id, lead?.remark]);

  const handleSaveRemark = () => {
    if (!lead) return;
    onUpdateRemark?.(lead.id, remarkText);
    setIsRemarkSaved(true);
    setTimeout(() => setIsRemarkSaved(false), 2000);
  };

  if (!lead) return null;

  return (
    <>
      <Dialog.Root open={isOpen} onOpenChange={(open) => !open && onClose()}>
        <Dialog.Portal>
          <Dialog.Backdrop className="fixed inset-0 z-50 bg-espresso/50 backdrop-blur-xs animate-in fade-in" />
          <Dialog.Popup className="fixed left-1/2 top-1/2 z-50 w-[380px] -translate-x-1/2 -translate-y-1/2 rounded-2xl bg-card border border-border p-5 text-foreground shadow-paper-xl animate-in fade-in zoom-in-95 outline-none flex flex-col gap-3.5 max-h-[90vh] overflow-y-auto">
            {/* Header */}
            <div className="flex items-start justify-between gap-3">
              <div className="flex flex-col gap-1 min-w-0 flex-1">
                {lead.source && (
                  <div className="flex items-center">
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-secondary text-secondary-foreground border border-border uppercase tracking-wide">
                      {lead.source}
                    </span>
                  </div>
                )}
                <Dialog.Title className="text-base font-semibold text-foreground leading-snug break-words">
                  {lead.name}
                </Dialog.Title>
                <Dialog.Description className="sr-only">
                  Detailed inspection and contact actions for lead {lead.name}
                </Dialog.Description>
              </div>
              <Dialog.Close
                onClick={onClose}
                className="rounded-lg p-1.5 text-muted-foreground hover:text-foreground hover:bg-secondary transition cursor-pointer shrink-0 focus:outline-none"
                aria-label="Close"
              >
                <X className="h-4 w-4" />
              </Dialog.Close>
            </div>

            {/* Opportunity Banner if !lead.website */}
            {!lead.website && (
              <div className="bg-terracotta-50 border border-terracotta-200 text-terracotta-800 rounded-xl p-3 text-xs flex items-center gap-2 font-medium shadow-2xs">
                <Sparkles className="h-4 w-4 shrink-0 text-terracotta" />
                <span>No website detected. High-conversion prospect for web development and outreach!</span>
              </div>
            )}

            {/* Remark / Notes Section */}
            <div className="bg-secondary/60 border border-border rounded-xl p-3 flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-[10px] font-semibold text-muted-foreground uppercase tracking-wider">
                  <FileText className="h-3.5 w-3.5 text-botanical-700" />
                  <span>Remark / Note</span>
                </div>
                {isRemarkSaved && (
                  <span className="text-[10px] text-emerald-700 font-semibold">Saved</span>
                )}
              </div>
              <textarea
                value={remarkText}
                onChange={(e) => setRemarkText(e.target.value)}
                placeholder="Write a remark beside this lead..."
                rows={2}
                className="w-full bg-card border border-border rounded-lg p-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary/30 resize-none shadow-2xs"
              />
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleSaveRemark}
                  className="px-2.5 py-1 rounded-md bg-primary text-primary-foreground font-semibold text-[11px] hover:bg-botanical-800 transition cursor-pointer shadow-xs"
                >
                  Save Remark
                </button>
              </div>
            </div>

            {/* Create WhatsApp Pitch Action Button */}
            {sanitizedPhone.length >= 7 && (
              <button
                type="button"
                onClick={() => setIsPitchModalOpen(true)}
                className="w-full h-10 rounded-xl bg-card hover:bg-secondary border border-emerald-600/30 text-emerald-800 font-semibold text-xs flex items-center justify-center gap-2 transition-all duration-150 shadow-2xs cursor-pointer"
              >
                <MessageSquare className="h-4 w-4 text-[#25D366]" />
                <span>Create WhatsApp Pitch</span>
              </button>
            )}

            {/* Contact Fields */}
            <div className="flex flex-col gap-2">
              <CopyFieldRow icon={Phone} label="Phone" value={lead.phone} />
              <CopyFieldRow icon={Mail} label="Email" value={lead.email} />
              <CopyFieldRow icon={Globe} label="Website" value={lead.website} isUrl />
              {lead.facebook && (
                <CopyFieldRow icon={FacebookIcon} label="Facebook" value={lead.facebook} isUrl />
              )}
              {lead.instagram && (
                <CopyFieldRow icon={InstagramIcon} label="Instagram" value={lead.instagram} isUrl />
              )}
              {lead.linkedin && (
                <CopyFieldRow icon={LinkedInIcon} label="LinkedIn" value={lead.linkedin} isUrl />
              )}
              {lead.whatsapp && (
                <CopyFieldRow icon={WhatsAppIcon} label="WhatsApp" value={lead.whatsapp} isUrl />
              )}
              <CopyFieldRow icon={MapPin} label="Address" value={lead.address} />
            </div>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>

      <WhatsAppPitchModal
        lead={lead}
        isOpen={isPitchModalOpen}
        onClose={() => setIsPitchModalOpen(false)}
      />
    </>
  );
}
