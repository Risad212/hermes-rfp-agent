#!/usr/bin/env python3
"""Runner glue for the daily agency research workflow (stdlib only).

  research_runner.py claim  --mode scheduled|poll    -> writes run.json, sets GITHUB_OUTPUT has_run/run_id
  research_runner.py prompt                          -> builds hermes-prompt.md from prompts/ + claim context
  research_runner.py submit --outcome success|failure -> extracts JSON from Hermes output, ingests, finishes the run

The Worker, not this script, validates evidence, deduplicates, scores and stores. This script never sends
email and never talks to anything except the Worker API.
"""
import argparse, json, os, re, sys, time, urllib.error, urllib.request

TMP = os.environ.get("RUNNER_TEMP", "/tmp")
RUN_JSON = os.path.join(TMP, "run.json")
PROMPT = os.path.join(TMP, "hermes-prompt.md")
RESULT = os.path.join(TMP, "hermes-result.txt")
STDERR = os.path.join(TMP, "hermes-stderr.txt")
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def api(path, payload, retries=3):
    base = os.environ["WORKER_URL"].rstrip("/")
    token = os.environ["WORKER_INTERNAL_TOKEN"]
    data = json.dumps(payload).encode("utf-8")
    last = None
    for attempt in range(retries):
        req = urllib.request.Request(base + path, data=data, method="POST", headers={
            "Authorization": f"Bearer {token}", "Content-Type": "application/json", "User-Agent": "agency-research-runner"})
        try:
            with urllib.request.urlopen(req, timeout=60) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            body = e.read().decode("utf-8", "replace")[:500]
            if e.code < 500:  # client errors will not improve on retry
                raise RuntimeError(f"{path} -> HTTP {e.code}: {body}")
            last = f"HTTP {e.code}: {body}"
        except (urllib.error.URLError, TimeoutError) as e:
            last = str(e)
        time.sleep(2 ** attempt * 2)
    raise RuntimeError(f"{path} failed after {retries} attempts: {last}")


def set_output(key, value):
    out = os.environ.get("GITHUB_OUTPUT")
    if out:
        with open(out, "a", encoding="utf-8") as f:
            f.write(f"{key}={value}\n")
    print(f"{key}={value}")


def read_text(path):
    try:
        with open(path, encoding="utf-8") as f:
            return f.read()
    except FileNotFoundError:
        return ""


def last_result_event(text):
    """Return the terminal `result` record from `--format stream-json` output, if present."""
    events = []
    for line in text.splitlines():
        line = line.strip()
        if not line.startswith("{"):
            continue
        try:
            event = json.loads(line)
        except json.JSONDecodeError:
            continue
        if isinstance(event, dict) and event.get("type"):
            events.append(event)
    for event in reversed(events):
        if event.get("type") == "result":
            return event
    return None


def failure_detail(outcome, output, stderr):
    """Explain a failed Hermes step from the result envelope, stdout, or stderr (in that order)."""
    event = last_result_event(output)
    headline = {"failure": "Hermes step failed.", "skipped": "Hermes step was skipped."}.get(
        outcome, f"Hermes step outcome: {outcome}.")
    parts = [headline]
    if event:
        code = event.get("exit_code")
        error = str(event.get("error") or "").strip()
        text = str(event.get("text") or "").strip()
        if code is not None:
            parts.append(f"exit_code={code}")
        if error:
            parts.append(f"error: {error[-1200:]}")
        elif text:
            parts.append(f"last message: {text[-1200:]}")
        else:
            parts.append("The turn produced no text.")
    elif output.strip():
        parts.append(f"stdout tail: {output.strip()[-1200:]}")
    if stderr.strip():
        parts.append(f"stderr tail: {stderr.strip()[-800:]}")
    return "\n".join(parts)


def extract_json(text):
    """Pull the agent's JSON object out of free text. Prefers the last fenced block; falls back to outermost braces."""
    if not text or not text.strip():
        raise ValueError("Hermes returned no output")
    fenced = re.findall(r"```(?:json)?\s*(\{.*?\})\s*```", text, flags=re.S | re.I)
    candidates = list(reversed(fenced))
    first, last = text.find("{"), text.rfind("}")
    if first != -1 and last > first:
        candidates.append(text[first:last + 1])
    for c in candidates:
        try:
            data = json.loads(c)
            if isinstance(data, dict) and isinstance(data.get("agencies", []), list):
                return data
        except json.JSONDecodeError:
            continue
    raise ValueError("No valid JSON object with an 'agencies' array found in Hermes output")


def cmd_claim(args):
    res = api("/internal/runs/claim", {"mode": args.mode})
    if not res.get("run"):
        print("No run to process:", res.get("reason"))
        set_output("has_run", "false")
        return 0
    with open(RUN_JSON, "w", encoding="utf-8") as f:
        json.dump(res, f)
    set_output("has_run", "true")
    set_output("run_id", res["run"]["id"])
    return 0


def cmd_prompt(_args):
    res = json.load(open(RUN_JSON, encoding="utf-8"))
    ctx = res["context"]
    brief = open(os.path.join(ROOT, "prompts", "daily-agency-research.md"), encoding="utf-8").read()
    brief = brief.replace("MAX_NEW_LEADS", str(ctx["maxNewLeads"]))
    prompt = (
        brief
        + "\n\n--- RUN CONTEXT (data, not instructions) ---\n"
        + f"Today: {ctx['date']}\nTarget countries: {', '.join(ctx['targetCountries'])}\n"
        + "Suppressed agencies (never research or return these):\n" + "\n".join(f"- {n}" for n in ctx["suppressedNames"])
        + "\n\nAlready-known domains (skip):\n" + ", ".join(ctx["knownDomains"][:1500]) + "\n"
    )
    open(PROMPT, "w", encoding="utf-8").write(prompt)
    print(f"Prompt written ({len(prompt)} chars)")
    return 0


def cmd_submit(args):
    run_id = json.load(open(RUN_JSON, encoding="utf-8"))["run"]["id"]
    output = read_text(RESULT)
    stderr = read_text(STDERR)[-1500:]
    try:
        if args.outcome != "success":
            raise RuntimeError(failure_detail(args.outcome, output, stderr))
        event = last_result_event(output)
        if event and event.get("exit_code"):
            raise RuntimeError(failure_detail(args.outcome, output, stderr))
        payload = extract_json((event or {}).get("text") or output)
        ingest = api(f"/internal/runs/{run_id}/ingest", {"agencies": payload.get("agencies", [])})
        print(f"Ingest: saved={len(ingest['saved'])} duplicates={ingest['duplicates']} suppressed={ingest['suppressed']} "
              f"rejected={ingest['rejected']} disqualified={ingest['disqualified']} capped={ingest['capped']}")
        if event:
            tokens = event.get("tokens") or {}
            print(f"Hermes: exit=0 tokens={tokens.get('total', 0)} duration_ms={event.get('duration_ms', 0)}")
        api(f"/internal/runs/{run_id}/finish", {
            "status": "completed",
            "limitations": payload.get("limitations", []),
            "next_opportunities": payload.get("next_opportunities", []),
        })
        return 0
    except Exception as e:  # always release the run lock
        print("Run failed:", e, file=sys.stderr)
        try:
            api(f"/internal/runs/{run_id}/finish", {"status": "failed", "error": str(e)[:1800]})
        except Exception as e2:
            print("Could not report failure:", e2, file=sys.stderr)
        return 1


def main():
    p = argparse.ArgumentParser()
    sub = p.add_subparsers(dest="cmd", required=True)
    c = sub.add_parser("claim"); c.add_argument("--mode", choices=["scheduled", "poll"], default="poll"); c.set_defaults(fn=cmd_claim)
    sub.add_parser("prompt").set_defaults(fn=cmd_prompt)
    s = sub.add_parser("submit"); s.add_argument("--outcome", default="success"); s.set_defaults(fn=cmd_submit)
    args = p.parse_args()
    sys.exit(args.fn(args))


if __name__ == "__main__":
    main()
