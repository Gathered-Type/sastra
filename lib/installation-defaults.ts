/** Starting values for server-side settings and missing saved preferences. */
export const installationDefaults = {
  wordsPerPage: 250,
  workHoursStart: 540,
  workHoursEnd: 1020,
  rateShippingPerCbm: "0",
  defaultFundingDeductionBps: 0,
  budgetRates: {
    rateTranslation: "0",
    rateProofreading: "0",
    rateEditing: "0",
    rateCoverDesign: "0",
    rateTypesetting: "0",
    rateProjectManagement: "0",
    ratePrintShip: "0",
    rateAudiobook: "0",
    rateVideoSeries: "0",
  },
} as const;
