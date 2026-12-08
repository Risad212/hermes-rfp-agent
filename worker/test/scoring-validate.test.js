import test from "node:test";
import assert from "node:assert/strict";
import { scorePartnershipFit, summariseCollaboration, summariseContact, summariseRfp } from "../src/lib/scoring.js";
import { cleanAgency } from "../src/lib/validate.js";
import { agencyPayload } from "./helpers/fixtures.js";

const V = (source = "https://x.test/a") => ({ status: "Verified", source_url: source });

test("strong agency => High Fit WITHOUT any RFP evidence (dimensions are independent)", () => {
  const r = scorePartnershipFit({
    capabilities: { wordpress: V(), elementor: V(), woocommerce: V(), php_custom: V(), api_integration: V() },
    projects: [{ live_url: "https://a.test" }, { live_url: "https://b.test" }, { case_study_url: "https://c.test" }],
    sizeLabel: "11-50", collaborationStatus: "Confirmed External Collaboration",
  });
  assert.equal(r.fit, "High Fit");
  assert.ok(r.score >= 70);
  assert.match(r.explanation, /WordPress 35\/35/);
  assert.equal(summariseRfp([]).status, "No RFP Evidence");
});

test("fit bands: medium, low", () => {
  const medium = scorePartnershipFit({ capabilities: { wordpress: V(), elementor: V() }, projects: [], sizeLabel: "2-10" });
  assert.equal(medium.fit, "Medium Fit"); // 35+15+10 = 60
  const low = scorePartnershipFit({ capabilities: { wordpress: V() }, projects: [], sizeLabel: null });
  assert.equal(low.fit, "Low Fit"); // 35+3 = 38
});

test("no verified WordPress evidence => Disqualified, even with other strengths", () => {
  const r = scorePartnershipFit({ capabilities: { wordpress: { status: "Mentioned" }, elementor: V(), woocommerce: V() }, projects: [], sizeLabel: "2-10" });
  assert.equal(r.fit, "Disqualified");
  assert.match(r.explanation, /No verified WordPress/);
});

test("large enterprise is disqualified; unknown size is neutral not penalised to zero", () => {
  assert.equal(scorePartnershipFit({ capabilities: { wordpress: V() }, sizeLabel: "500+" }).fit, "Disqualified");
  assert.equal(scorePartnershipFit({ capabilities: { wordpress: V() }, sizeLabel: null }).breakdown.find((b) => b.label === "Size/delivery model").points, 3);
});

test("elementor is never counted unless evidenced", () => {
  const r = scorePartnershipFit({ capabilities: { wordpress: V() } });
  assert.equal(r.breakdown.find((b) => b.label === "Elementor").points, 0);
});

test("dimension summaries pick the strongest evidence", () => {
  assert.equal(summariseRfp([{ classification: "Listed Vendor" }, { classification: "Confirmed Winner" }]).qualified, true);
  assert.equal(summariseRfp([{ classification: "Shortlisted" }]).qualified, false);
  assert.equal(summariseCollaboration([{ classification: "Potential Capacity Need" }, { classification: "Staff Augmentation Signal" }]), "Staff Augmentation Signal");
  assert.equal(summariseContact([]), "No Email");
  assert.equal(summariseContact([{ verification_status: "Domain/MX Verified" }, { verification_status: "Officially Published" }]), "Officially Published");
});

test("validator: capability without source is dropped to Not Found; Verified without note => Mentioned", () => {
  const { agency } = cleanAgency(agencyPayload({ capabilities: [
    { capability: "wordpress", status: "Verified", source_url: "https://a.test/x", note: "ok" },
    { capability: "elementor", status: "Verified" },
    { capability: "woocommerce", status: "Verified", source_url: "https://a.test/w" },
  ] }));
  assert.equal(agency.capabilities.wordpress.status, "Verified");
  assert.equal(agency.capabilities.elementor.status, "Not Found");
  assert.equal(agency.capabilities.woocommerce.status, "Mentioned");
});

test("validator: RFP 'Confirmed' needs buyer-side evidence; case studies/directories are downgraded", () => {
  const mk = (r) => cleanAgency(agencyPayload({ rfps: [r] })).agency.rfps[0];
  assert.equal(mk({ rfp_name: "City site", classification: "Confirmed Winner", award_source_url: "https://city.gov/award", award_source_type: "buyer_notice" }).classification, "Confirmed Winner");
  const cs = mk({ rfp_name: "City site", classification: "Confirmed Winner", award_source_url: "https://agency.com/case", award_source_type: "agency_case_study" });
  assert.equal(cs.classification, "Unverified");
  assert.match(cs.downgrade_reason, /not buyer-side/);
  assert.equal(mk({ rfp_name: "x", classification: "Confirmed Contract Award" }).classification, "Unverified");
  assert.equal(mk({ rfp_name: "x", classification: "Shortlisted" }).classification, "Unverified");
  assert.equal(mk({ rfp_name: "x", classification: "Shortlisted", rfp_source_url: "https://city.gov/rfp" }).classification, "Shortlisted");
  // contract value is kept only with a documented award source
  assert.equal(mk({ rfp_name: "x", classification: "Listed Vendor", rfp_source_url: "https://c.gov/v", contract_value: "$90,000" }).contract_value, null);
});

test("validator: guessed/unsourced emails rejected, unsourced decision makers and collaboration dropped", () => {
  const { agency, warnings } = cleanAgency(agencyPayload({
    emails: [{ email: "guess@examplestudio.com", guessed: true, source_url: "https://examplestudio.com" }, { email: "nosrc@examplestudio.com" }],
    decision_makers: [{ full_name: "No Evidence", position: "CEO" }],
    collaboration: [{ classification: "Confirmed External Collaboration" }],
  }));
  assert.equal(agency.emails.length, 0);
  assert.equal(agency.decisionMakers.length, 0);
  assert.equal(agency.collaboration.length, 0);
  assert.ok(warnings.length >= 4);
});

test("validator: required fields, target market, source URLs, decision-maker ordering", () => {
  assert.match(cleanAgency({ name: "X" }).error, /website/);
  assert.match(cleanAgency(agencyPayload({ country: "Canada" }), { targetCountries: ["United States"] }).error, /Outside target market/);
  assert.equal(cleanAgency(agencyPayload({ country: "US" }), { targetCountries: ["United States"] }).agency.country, "United States");
  assert.match(cleanAgency(agencyPayload({ capabilities: [], sources: [] })).error, /No source/);
  const { agency } = cleanAgency(agencyPayload({ decision_makers: [
    { full_name: "Dev M", position: "Development Manager", evidence_url: "https://a.test/t" },
    { full_name: "Fou Nder", position: "Co-Founder", evidence_url: "https://a.test/t" }] }));
  assert.equal(agency.decisionMakers[0].full_name, "Fou Nder");
  assert.equal(cleanAgency(agencyPayload({ website: "javascript:alert(1)" })).error, "Missing or invalid official website");
});
