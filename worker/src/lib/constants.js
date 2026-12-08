// Shared vocabularies. Keep these in sync with the dashboard filters and migration CHECKs.

export const CAPABILITIES = [
  "wordpress", "elementor", "woocommerce", "php_custom",
  "api_integration", "cms_platforms", "maintenance", "other",
];
export const CAPABILITY_STATUSES = ["Verified", "Mentioned", "Not Found"];

export const FIT_LEVELS = ["High Fit", "Medium Fit", "Low Fit", "Disqualified"];

export const RFP_CLASSES = [
  "Confirmed Winner", "Confirmed Contract Award", "Shortlisted",
  "Submitted/Bid Participated", "Listed Vendor", "Unverified",
];
export const RFP_QUALIFIED = ["Confirmed Winner", "Confirmed Contract Award"];
export const RFP_NONE = "No RFP Evidence";
// Evidence sources that count as buyer-side proof of an award.
export const BUYER_SIDE_SOURCE_TYPES = [
  "buyer_notice", "official_procurement_portal", "signed_contract",
  "board_minutes", "spending_database",
];

export const COLLAB_CLASSES = [
  "Confirmed External Collaboration", "Public Contractor Opportunity",
  "Staff Augmentation Signal", "Potential Capacity Need", "No Public Evidence",
];

export const EMAIL_STATUSES = [
  "Officially Published", "Syntax Valid", "Domain/MX Verified", "Provider Verified",
  "Catch-all", "Risky", "Invalid", "Not Verified",
];
export const EMAIL_NONE = "No Email";
// Statuses counted as a "verified professional email" on the dashboard.
export const EMAIL_VERIFIED = ["Officially Published", "Provider Verified"];

export const SIZE_LABELS = ["Solo", "2-10", "11-50", "51-200", "201-500", "500+"];

export const RESEARCH_STATUSES = ["Needs Review", "Verified", "Rejected"];

export const MAX_NEW_PER_RUN = 5;
export const RUN_STALE_MINUTES = 90;

// Position ranking from the spec (lower = higher priority).
export const POSITION_RANKS = [
  [/\bco-?founder\b|\bfounder\b|\bowner\b/i, 1],
  [/\bceo\b|chief executive/i, 2],
  [/managing (director|partner)|\bmd\b|\bpresident\b/i, 3],
  [/\bcto\b|technical director|technology director|chief technology/i, 4],
  [/head of (development|engineering)|director of (development|engineering)|vp.*engineering/i, 5],
  [/head of (delivery|production|operations)|director of (delivery|operations)/i, 6],
  [/development manager|engineering manager|technical lead/i, 7],
  [/partnership/i, 8],
];
export function positionRank(position) {
  for (const [re, rank] of POSITION_RANKS) if (re.test(position || "")) return rank;
  return 99;
}
