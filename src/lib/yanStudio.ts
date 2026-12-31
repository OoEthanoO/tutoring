// YanStudio is Ethan's own paid business, not part of YanLearn. Its prices are
// set on its own site (`src/lib/offer.ts` in the yanstudio repo): when they
// change there, change them here too. Canadian dollars.
export const yanStudioUrl = "https://studio.ethanyanxu.com";

export const yanStudioPrices = {
  standardWebsite: 300,
  businessWebsite: 600,
  iosApp: 300,
  /** A starting price: each agent is quoted on its own. */
  aiAgentFrom: 200,
} as const;
