import test from "node:test";
import assert from "node:assert/strict";
import { checkSyntax, verifyEmail } from "../src/lib/email.js";
import { dohFetch } from "./helpers/fixtures.js";

const base = { agencyDomain: "acme.com", sourceUrl: "https://acme.com/contact" };

test("syntax rules", () => {
  assert.ok(checkSyntax("pat@acme.com"));
  for (const bad of ["pat@", "pat@acme", "pa t@acme.com", "pat@@acme.com", "a..b@acme.com", ""]) assert.equal(checkSyntax(bad), false, bad);
});

test("email on the agency's own site with MX => Officially Published", async () => {
  const r = await verifyEmail("pat@acme.com", { ...base, fetchImpl: dohFetch({}) });
  assert.equal(r.status, "Officially Published");
  assert.deepEqual(r.checks.map((c) => c.status), ["Syntax Valid", "Officially Published", "Domain/MX Verified"]);
});

test("email from a third-party source with MX => Domain/MX Verified, never 'Officially Published'", async () => {
  const r = await verifyEmail("pat@acme.com", { agencyDomain: "acme.com", sourceUrl: "https://directory.example.net/acme", fetchImpl: dohFetch({}) });
  assert.equal(r.status, "Domain/MX Verified");
});

test("NXDOMAIN => Invalid; no MX records => Risky; null MX => Invalid", async () => {
  assert.equal((await verifyEmail("a@acme.com", { ...base, fetchImpl: dohFetch({ "acme.com": { Status: 3 } }) })).status, "Invalid");
  assert.equal((await verifyEmail("a@acme.com", { ...base, fetchImpl: dohFetch({ "acme.com": { Status: 0 } }) })).status, "Risky");
  assert.equal((await verifyEmail("a@acme.com", { ...base, fetchImpl: dohFetch({ "acme.com": { Status: 0, Answer: [{ type: 15, data: "0 ." }] } }) })).status, "Invalid");
});

test("DNS outage does not downgrade a published email", async () => {
  const r = await verifyEmail("pat@acme.com", { ...base, fetchImpl: dohFetch({ "acme.com": "fail" }) });
  assert.equal(r.status, "Officially Published");
  assert.ok(r.checks.some((c) => /unavailable/.test(c.detail)));
});

test("free-mail rejected; malformed => Invalid; mailbox-level states are never produced automatically", async () => {
  assert.ok((await verifyEmail("pat@gmail.com", { ...base, fetchImpl: dohFetch({}) })).reject);
  assert.equal((await verifyEmail("nope", base)).status, "Invalid");
  for (const addr of ["a@acme.com", "b@other.com"]) {
    const s = (await verifyEmail(addr, { ...base, fetchImpl: dohFetch({}) })).status;
    assert.ok(!["Catch-all", "Provider Verified"].includes(s));
  }
});

test("mx disabled still yields Syntax Valid / Officially Published without any network call", async () => {
  const never = async () => { throw new Error("network must not be used"); };
  assert.equal((await verifyEmail("a@other.com", { ...base, fetchImpl: never, mx: false })).status, "Syntax Valid");
  assert.equal((await verifyEmail("a@acme.com", { ...base, fetchImpl: never, mx: false })).status, "Officially Published");
});
