import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { MIGRATIONS_DIR, createD1 } from "./helpers/d1.js";
import { SUPPRESSION_SEED_NAMES, normalizeDomain, normalizeLinkedIn, normalizeName } from "../src/lib/normalize.js";
import { addAgency, checkCandidate, emptyIndex, loadIndex } from "../src/lib/dedupe.js";

test("seed suppression list in migration matches the normaliser (29 agencies)", () => {
  const sql = readFileSync(`${MIGRATIONS_DIR}/0002_agency_leads.sql`, "utf8");
  assert.equal(SUPPRESSION_SEED_NAMES.length, 29);
  for (const name of SUPPRESSION_SEED_NAMES) assert.ok(sql.includes(`'${normalizeName(name)}'`), `missing ${name}`);
});

test("normalisation handles legal suffixes, ampersands, diacritics, www/subdomains", () => {
  assert.equal(normalizeName("Wolf&Whale"), "wolf and whale");
  assert.equal(normalizeName("Boshā"), "bosha");
  assert.equal(normalizeName("Web Aika LLC"), "web aika");
  assert.equal(normalizeName("The WebSmith Group"), "websmith group");
  assert.equal(normalizeDomain("https://www.blog.acme.co.uk/x"), "acme.co.uk");
  assert.equal(normalizeDomain("HTTP://Acme.com"), "acme.com");
  assert.equal(normalizeDomain("not a url"), "");
  assert.equal(normalizeLinkedIn("https://www.linkedin.com/company/Acme-Inc/?trk=1"), "linkedin.com/company/acme-inc");
  assert.equal(normalizeLinkedIn("https://evil.com/company/acme"), "");
});

test("seed names are suppressed in all common spellings", async () => {
  const db = createD1();
  const index = await loadIndex(db);
  for (const n of ["Boshā", "Bosha", "wolf & whale", "Wolf and Whale LLC", "WebSmith Group", "NOBLE STUDIOS", "web aika"]) {
    assert.equal(checkCandidate(index, { name: n, domain: "new-domain.com" }).status, "suppressed", n);
  }
  assert.equal(checkCandidate(index, { name: "Totally New Agency", domain: "new-domain.com" }).status, "new");
});

test("duplicates detected on name, domain, linkedin, decision-maker linkedin and email", () => {
  const index = emptyIndex();
  addAgency(index, { name: "Acme Digital", domain: "acme.com", linkedin: "https://linkedin.com/company/acme",
    decisionMakers: [{ full_name: "Jo Doe", linkedin_url: "https://linkedin.com/in/jo-doe" }], emails: ["jo@acme.com"] });
  const field = (c) => checkCandidate(index, c).matches?.[0]?.field;
  assert.equal(field({ name: "ACME Digital, Inc.", domain: "x.com" }), "company name");
  assert.equal(field({ name: "Other", domain: "https://www.acme.com/about" }), "domain");
  assert.equal(field({ name: "Other", domain: "o.com", linkedin: "linkedin.com/company/ACME/" }), "linkedin");
  assert.equal(field({ name: "Other", domain: "o.com", decisionMakers: [{ linkedin_url: "https://linkedin.com/in/jo-doe" }] }), "decision-maker linkedin");
  assert.equal(field({ name: "Other", domain: "o.com", emails: ["JO@acme.com"] }), "email");
  assert.equal(checkCandidate(index, { name: "Other", domain: "o.com" }).status, "new");
});

test("same decision-maker name alone is only a warning, not a duplicate", () => {
  const index = emptyIndex();
  addAgency(index, { name: "Acme", domain: "acme.com", decisionMakers: [{ full_name: "Jo Doe" }] });
  const r = checkCandidate(index, { name: "Zed", domain: "zed.com", decisionMakers: [{ full_name: "Jo Doe" }] });
  assert.equal(r.status, "new");
  assert.equal(r.warnings.length, 1);
});

test("legacy research_records are included in duplicate detection", async () => {
  const db = createD1();
  await db.prepare("INSERT INTO research_records (id, agency_name, record_json) VALUES ('1','Legacy Studio LLC','{}')").run();
  const index = await loadIndex(db);
  assert.equal(checkCandidate(index, { name: "legacy studio", domain: "legacy.com" }).status, "duplicate");
});
