/**
 * Requests from the YanLearn iOS app (~/yanlearn-app) carry URLSession's default
 * User-Agent, "YanLearn/<build> CFNetwork/<version> Darwin/<version>"; every browser's
 * starts with "Mozilla/". The app sends no other header of its own.
 */
export const isAppRequest = (userAgent: string | null | undefined): boolean => {
  const ua = userAgent ?? "";
  return /\bCFNetwork\//.test(ua) && !/^Mozilla\//.test(ua);
};
