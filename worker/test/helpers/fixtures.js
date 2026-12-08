// SYNTHETIC test fixtures only (example.* domains). Never used as research data.
export function agencyPayload(overrides = {}) {
  const n = overrides.name || "Example Web Studio";
  const host = overrides.host || "examplestudio.com";
  return {
    name: n, website: `https://www.${host}/`, country: "USA", state: "TX", city: "Austin",
    linkedin_url: `https://www.linkedin.com/company/${host.split(".")[0]}`,
    employee_count: 14, description: "Test agency",
    services: ["WordPress development"],
    capabilities: [
      { capability: "wordpress", status: "Verified", source_url: `https://${host}/services/wordpress`, note: "Dedicated WordPress service page" },
      { capability: "elementor", status: "Verified", source_url: `https://${host}/services/elementor`, note: "Elementor builds listed" },
      { capability: "woocommerce", status: "Mentioned", source_url: `https://${host}/shop` },
      { capability: "php_custom", status: "Verified", source_url: `https://${host}/dev`, note: "Custom plugins" },
    ],
    projects: [
      { project_name: "Client A", live_url: "https://client-a.example.org", case_study_url: `https://${host}/work/a`, description: "Site build" },
      { project_name: "Client B", live_url: "https://client-b.example.org" },
    ],
    decision_makers: [
      { full_name: "Pat Founder", position: "Founder & CEO", linkedin_url: `https://www.linkedin.com/in/pat-${host.split(".")[0]}`, evidence_url: `https://${host}/about` },
    ],
    emails: [{ email: `pat@${host}`, contact_person: "Pat Founder", source_url: `https://${host}/contact` }],
    collaboration: [{ classification: "Public Contractor Opportunity", source_url: `https://${host}/careers`, summary: "Freelance developer page" }],
    sources: [`https://${host}/`, { url: `https://${host}/about`, title: "About" }],
    ...overrides,
  };
}

// Fake DNS-over-HTTPS responder.
export function dohFetch(map) {
  return async (url) => {
    const name = new URL(url).searchParams.get("name");
    const r = map[name] ?? { Status: 0, Answer: [{ type: 15, data: "10 mx.example.net." }] };
    if (r === "fail") throw new Error("network");
    return { ok: true, status: 200, json: async () => r };
  };
}
