// Both public statistics endpoints should have the same freshness policy.
export const PUBLIC_STATS_CACHE_CONTROL = "public, s-maxage=300, stale-while-revalidate=600";
