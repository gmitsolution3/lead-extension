import { useState, useEffect } from 'react';
import { Dialog } from '@base-ui/react';
import { X } from 'lucide-react';
import type { Lead } from '@/types/lead';

interface WhatsAppPitchModalProps {
  lead: Lead | null;
  isOpen: boolean;
  onClose: () => void;
}

function WhatsAppIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
    </svg>
  );
}

export function WhatsAppPitchModal({ lead, isOpen, onClose }: WhatsAppPitchModalProps) {
  const sanitizedPhone = (lead?.whatsapp || lead?.phone || '').replace(/\D/g, '');
  const [pitchText, setPitchText] = useState('');

  useEffect(() => {
    if (!lead) return;
    const defaultPitch = !lead.website
      ? `Hi ${lead.name}, I came across your business listing on Google Maps. I noticed you don't have an active website yet. We help local businesses build high-converting websites to get more customers. Would you be open to a quick chat?`
      : `Hi ${lead.name}, I came across your business listing on Google Maps. We help local businesses upgrade their online presence and get more customers. Would you be open to a quick chat?`;
    setPitchText(defaultPitch);
  }, [lead]);

  if (!lead) return null;

  const handleSendWhatsApp = () => {
    if (!sanitizedPhone) return;
    const url = `https://wa.me/${sanitizedPhone}?text=${encodeURIComponent(pitchText)}`;
    if (typeof chrome !== 'undefined' && chrome.tabs?.create) {
      chrome.tabs.create({ url });
    } else {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
    onClose();
  };

  return (
    <Dialog.Root open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-60 bg-espresso/60 backdrop-blur-xs animate-in fade-in" />
        <Dialog.Popup className="fixed left-1/2 top-1/2 z-60 w-[380px] -translate-x-1/2 -translate-y-1/2 rounded-2xl bg-card border border-border p-5 text-foreground shadow-paper-xl animate-in fade-in zoom-in-95 outline-none flex flex-col gap-3.5">
          {/* Header */}
          <div className="flex items-start justify-between gap-3">
            <div className="flex flex-col gap-1 min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <WhatsAppIcon className="h-4 w-4 text-[#25D366] shrink-0" />
                <Dialog.Title className="text-sm font-semibold text-foreground">
                  WhatsApp Outreach Pitch
                </Dialog.Title>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs text-foreground font-medium truncate max-w-[180px]">
                  {lead.name}
                </span>
                {sanitizedPhone && (
                  <span className="text-[10px] text-muted-foreground font-mono px-1.5 py-0.5 rounded bg-secondary border border-border">
                    +{sanitizedPhone}
                  </span>
                )}
              </div>
              <Dialog.Description className="sr-only">
                Customize and send a WhatsApp pitch message to {lead.name}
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

          {/* Message Area */}
          <div className="flex flex-col gap-1.5">
            <label className="text-[11px] font-medium text-muted-foreground">
              Pitch Copy
            </label>
            <textarea
              rows={4}
              value={pitchText}
              onChange={(e) => setPitchText(e.target.value)}
              className="w-full rounded-xl bg-card border border-border p-3 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-[#25D366]/60 focus:ring-1 focus:ring-[#25D366]/30 resize-none font-sans leading-relaxed shadow-2xs"
              placeholder="Type outreach pitch message..."
            />
          </div>

          {/* Action Buttons */}
          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 h-9 rounded-xl bg-secondary hover:bg-secondary/80 border border-border text-secondary-foreground text-xs font-medium transition cursor-pointer shadow-2xs"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleSendWhatsApp}
              disabled={!sanitizedPhone || !pitchText.trim()}
              className="flex-2 h-9 rounded-xl bg-[#25D366] hover:bg-[#20ba59] active:scale-[0.99] disabled:opacity-50 disabled:cursor-not-allowed text-white font-semibold text-xs flex items-center justify-center gap-1.5 transition-all duration-150 shadow-xs cursor-pointer"
            >
              <WhatsAppIcon className="h-3.5 w-3.5 text-white" />
              <span>Send Pitch via WhatsApp</span>
            </button>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
