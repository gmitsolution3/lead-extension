import axios from 'axios';

/**
 * Backend API Base URLs (synchronized with dashboard/.env):
 * - Local Development: NEXT_PUBLIC_DEV_API_BASE_URL
 * - Production: NEXT_PUBLIC_API_BASE_URL
 */
export const DEV_API_BASE_URL = 'http://localhost:9000/api/v1';
export const PROD_API_BASE_URL = 'https://lead-crm-backend-ten.vercel.app/api/v1';

// Determine active base URL: in Vite, import.meta.env.DEV is true during dev and false in production build
const isDev = Boolean(import.meta.env?.DEV);

export const API_BASE_URL = (
  (import.meta.env?.VITE_API_BASE_URL as string) ||
  (isDev ? DEV_API_BASE_URL : PROD_API_BASE_URL)
).replace(/\/+$/, '');

export const axiosInstance = axios.create({
  baseURL: API_BASE_URL,
  timeout: 15000,
  headers: {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  },
});

// Request interceptor: dynamically allows runtime environment switching & attaches Extension API Key
axiosInstance.interceptors.request.use(async (config) => {
  let extensionApiKey =
    (import.meta.env?.VITE_EXTENSION_API_KEY as string | undefined) || "";

  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    try {
      const stored = await chrome.storage.local.get([
        'apiEnvironment',
        'customApiUrl',
        'extensionApiKey',
      ]);
      if (stored?.customApiUrl) {
        config.baseURL = (stored.customApiUrl as string).replace(/\/+$/, '');
      } else if (stored?.apiEnvironment === 'local') {
        config.baseURL = DEV_API_BASE_URL;
      } else if (stored?.apiEnvironment === 'production') {
        config.baseURL = PROD_API_BASE_URL;
      }
      if (stored?.extensionApiKey) {
        extensionApiKey = String(stored.extensionApiKey);
      }
    } catch {
      // Keep configured baseURL if storage read fails
    }
  }

  if (extensionApiKey) {
    config.headers['x-extension-token'] = extensionApiKey;
  }

  return config;
});

export default axiosInstance;
