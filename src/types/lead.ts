export interface Lead {
  id: string; // Unique identifier: crypto.randomUUID() or fallback timestamp string
  source: string;
  name: string;
  phone: string;
  email: string;
  website: string;
  address?: string;
  facebook?: string;
  instagram?: string;
  linkedin?: string;
  whatsapp?: string;
  searchQuery?: string;
  remark?: string;
}

export interface SearchGroup {
  id: string; // Unique session ID
  query: string; // The search phrase, e.g. "pet shop mirpur 10"
  createdAt: number;
  updatedAt?: number;
  leads: Lead[];
}

export interface KnownLeads {
  phoneDigits: string[];
  normalizedNames: string[];
  websites: string[];
}

export function generateLeadId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `lead-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export type ExtractionLimit = 25 | 50 | 100 | 0; // 0 = Unlimited

export type PlatformType = 'Google Maps' | 'Facebook' | 'LinkedIn' | 'Instagram';

export interface ExtractionStatus {
  isExtracting: boolean;
  activeQuery: string;
  activeTabId: number | null;
  limit?: ExtractionLimit;
  collectedInSession?: number;
  platform?: PlatformType;
}

export type ExtractionStatusResponse = ExtractionStatus;

export const DEFAULT_EXTRACTION_STATUS: ExtractionStatus = {
  isExtracting: false,
  activeQuery: '',
  activeTabId: null,
  limit: 0,
  collectedInSession: 0,
  platform: 'Google Maps',
};

export type Status = 'idle' | 'extracting' | 'done' | 'error';
