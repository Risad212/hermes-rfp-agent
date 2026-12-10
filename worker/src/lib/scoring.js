// Evidence-based qualification. Four dimensions are computed independently:
//   1. Agency Partnership Fit  (score 0-100 -> High/Medium/Low/Disqualified)
//   2. RFP Qualification       (best buyer-side-validated classification)
//   3. Collaboration Evidence  (best classification)
//   4. Contact Verification    (decision maker + best email status)
// An agency can be a strong partnership prospect without any RFP evidence.
import { RFP_CLASSES, RFP_NONE, RFP_QUALIFIED, COLLAB_CLASSES, EMAIL_NONE, EMAIL_STATUSES } from "./constants.js";

export const WEIGHTS = {
  wordpress: { Verified: 35, Mentioned: 12 },
  elementor: { Verified: 15, Mentioned: 5 },
  woocommerce: { Verified: 10, Mentioned: 3 },
  techCap: 3, techCapMax: 9, projectEach: 4, projectMax: 12, technicalMax: 20,
  size: { Solo: 4, "2-10": 10, "11-50": 10, "51-200": 7, "201-500": 3, "500+": 0, unknown: 3 },
  collaboration: {
    "Confirmed External Collaboration": 10, "Public Contractor Opportunity": 9,
    "Staff Augmentation Signal": 8, "Potential Capacity Need": 4, "No Public Evidence": 0,
  },
};
export const THRESHOLDS = { high: 70, medium: 45, low: 20 };

const capStatus = (caps, key) => caps?.[key]?.status || "Not Found";

export function scorePartnershipFit({ capabilities = {}, projects = [], sizeLabel = null, collaborationStatus = "No Public Evidence" }) {
  const parts = [];
  const add = (label, points, max, why) => parts.push({ label, points, max, why });

  const wp = capStatus(capabilities, "wordpress");
  add("WordPress", WEIGHTS.wordpress[wp] || 0, 35,
    wp === "Verified" ? "WordPress service verified from a source" : wp === "Mentioned" ? "WordPress only mentioned, not verified" : "no WordPress evidence");
  const el = capStatus(capabilities, "elementor");
  add("Elementor", WEIGHTS.elementor[el] || 0, 15,
    el === "Verified" ? "Elementor verified" : el === "Mentioned" ? "Elementor mentioned, not verified" : "no Elementor evidence");
  const woo = capStatus(capabilities, "woocommerce");
  add("WooCommerce", WEIGHTS.woocommerce[woo] || 0, 10,
    woo === "Verified" ? "WooCommerce verified" : woo === "Mentioned" ? "WooCommerce mentioned, not verified" : "no WooCommerce evidence");

  const techCaps = ["php_custom", "api_integration", "maintenance"].filter((k) => capStatus(capabilities, k) === "Verified");
  const relevantProjects = projects.filter((p) => p.live_url || p.case_study_url);
  const techPoints = Math.min(WEIGHTS.technicalMax,
    Math.min(WEIGHTS.techCapMax, techCaps.length * WEIGHTS.techCap) +
    Math.min(WEIGHTS.projectMax, relevantProjects.length * WEIGHTS.projectEach));
  add("Technical relevance", techPoints, WEIGHTS.technicalMax,
    `${techCaps.length} verified technical capabilit${techCaps.length === 1 ? "y" : "ies"}, ${relevantProjects.length} documented project${relevantProjects.length === 1 ? "" : "s"}`);

  const sizeKey = sizeLabel && sizeLabel in WEIGHTS.size ? sizeLabel : "unknown";
  add("Size/delivery model", WEIGHTS.size[sizeKey], 10, sizeKey === "unknown" ? "agency size not reliably known" : `size ${sizeLabel}`);

  add("Collaboration signal", WEIGHTS.collaboration[collaborationStatus] ?? 0, 10, collaborationStatus);

  const score = parts.reduce((s, p) => s + p.points, 0);
  let fit;
  let disqualifyReason = null;
  if (wp !== "Verified") { fit = "Disqualified"; disqualifyReason = "No verified WordPress service evidence"; }
  else if (sizeLabel === "500+") { fit = "Disqualified"; disqualifyReason = "Large enterprise (500+) is unlikely to use independent developers"; }
  else if (score >= THRESHOLDS.high) fit = "High Fit";
  else if (score >= THRESHOLDS.medium) fit = "Medium Fit";
  else if (score >= THRESHOLDS.low) fit = "Low Fit";
  else { fit = "Disqualified"; disqualifyReason = "Score below minimum threshold"; }

  const explanation = disqualifyReason
    ? `${disqualifyReason}. Score ${score}/100 (${parts.filter((p) => p.points).map((p) => `${p.label} ${p.points}`).join(", ") || "no scoring evidence"}).`
    : `${fit}: ${score}/100. ` + parts.map((p) => `${p.label} ${p.points}/${p.max} (${p.why})`).join("; ") + ".";
  return { score, fit, explanation, breakdown: parts, disqualifyReason };
}

/** Best RFP classification across records (separate dimension). */
export function summariseRfp(records = []) {
  if (!records.length) return { status: RFP_NONE, qualified: false };
  const best = [...records].sort((a, b) => RFP_CLASSES.indexOf(a.classification) - RFP_CLASSES.indexOf(b.classification))[0];
  return { status: best.classification, qualified: RFP_QUALIFIED.includes(best.classification) };
}

export function summariseCollaboration(records = []) {
  if (!records.length) return "No Public Evidence";
  return [...records].sort((a, b) => COLLAB_CLASSES.indexOf(a.classification) - COLLAB_CLASSES.indexOf(b.classification))[0].classification;
}

/** Contact verification dimension: strongest email status wins; no email -> "No Email". */
export function summariseContact(emails = []) {
  if (!emails.length) return EMAIL_NONE;
  const rank = ["Provider Verified", "Officially Published", "Domain/MX Verified", "Syntax Valid", "Catch-all", "Risky", "Not Verified", "Invalid"];
  return [...emails].sort((a, b) => rank.indexOf(a.verification_status) - rank.indexOf(b.verification_status))[0].verification_status;
}
export { EMAIL_STATUSES };
