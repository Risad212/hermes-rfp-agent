/** Trigger a GitHub Actions workflow_dispatch. Returns {dispatched, reason?}; never throws. */
export async function dispatchWorkflow(env, workflowFile) {
  const file = workflowFile || env.GH_WORKFLOW_FILE;
  if (!env.GH_ACTIONS_TOKEN || !env.GH_OWNER || !env.GH_REPO || !file) {
    return { dispatched: false, reason: "scheduled-runner" };
  }
  const ref = env.GH_REF || "main";
  const url = `https://api.github.com/repos/${encodeURIComponent(env.GH_OWNER)}/${encodeURIComponent(env.GH_REPO)}/actions/workflows/${encodeURIComponent(file)}/dispatches`;
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${env.GH_ACTIONS_TOKEN}`,
        "x-github-api-version": "2022-11-28",
        "user-agent": "hermes-rfp-control",
        "content-type": "application/json",
      },
      body: JSON.stringify({ ref }),
    });
    if (response.status === 204) return { dispatched: true };
    return { dispatched: false, reason: `GitHub API returned ${response.status}` };
  } catch {
    return { dispatched: false, reason: "GitHub dispatch request failed" };
  }
}
