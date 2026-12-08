# Hermes RFP Agent — নিজের Web Chat Dashboard

এটি তোমার Discord/Slack ছাড়াই নিজের browser থেকে Hermes Agent control করার project।

**গুরুত্বপূর্ণ:** ZIP download করলেই Agent চালু হবে না। GitHub-এ project push, D1 migration, Cloudflare secrets, GitHub Actions secrets এবং model provider configure করতে হবে।

## এখন কী তৈরি হয়েছে?

- নিজের private login page
- Chat interface ও conversation history
- Research task queue
- Agent ON/OFF control
- Cloudflare Worker API
- Cloudflare D1 database migration
- GitHub Actions runner, যা Hermes CLI install করে একবারে একটি queued task চালাবে
- Worker deploy করার GitHub Actions workflow

## একবারে setup করার ধাপ

### ধাপ ১ — ZIP extract করো

ZIP download করে Mac-এ Extract করো। Extract হওয়া `hermes-rfp-agent-v2` folder-এর ভেতর project files থাকবে।

### ধাপ ২ — GitHub-এ push করো

এই ZIP-এ `scripts/push-to-github.sh` আছে। এটি তোমার বর্তমান GitHub repository clone করে, আগের remote files-এর backup নেয়, নতুন project files overlay করে এবং commit/push করে।

প্রথমে Mac Terminal-এ GitHub login নিশ্চিত করো:

```bash
gh auth login
gh auth setup-git
```

`gh` আগে থেকেই authenticated এবং Git credential configured থাকলে এই ধাপ skip করতে পারো। এরপর Finder-এ extracted folder-এ Terminal খোলো এবং চালাও:

```bash
bash scripts/push-to-github.sh
```

স্ক্রিপ্টটি remote repository clone করে এবং merge-এর আগে backup তৈরি করে। Push-এর আগে commit summary দেখাবে।

যদি SSH ব্যবহার করতে চাও:

```bash
GITHUB_REPO_URL="git@github.com:Risad212/hermes-rfp-agent.git" bash scripts/push-to-github.sh
```

### ধাপ ৩ — Cloudflare D1 migration

তোমার আগে তৈরি database `hermes-rfp-db`-এর ID project config-এ রাখা হয়েছে। Terminal-এ:

```bash
cd worker
npm install
npx wrangler d1 migrations apply DB --remote
```

Migration পুরোনো `agent_state`, `tasks`, `research_records` table মুছে দেবে না। নতুন chat table তৈরি করবে।

### ধাপ ৪ — Cloudflare secrets যোগ করো

Cloudflare Dashboard → Workers & Pages → `hermes-rfp-control` → Settings → Variables and Secrets।

**Secret হিসেবে যোগ করবে:**

- `ADMIN_PASSWORD` — dashboard login password
- `SESSION_SECRET` — কমপক্ষে ৩২ character random secret
- `INTERNAL_TOKEN` — GitHub runner ও Worker-এর shared secret
- `GH_ACTIONS_TOKEN` — optional; নতুন task এলে GitHub Actions সঙ্গে সঙ্গে চালাতে

`SESSION_SECRET` ও `INTERNAL_TOKEN` আলাদা random value হবে। Mac Terminal-এ `openssl rand -hex 32` চালিয়ে generate করতে পারো।

**Variable হিসেবে যোগ করবে:**

- `GH_OWNER` = `Risad212`
- `GH_REPO` = `hermes-rfp-agent`
- `GH_WORKFLOW_FILE` = `hermes-runner.yml`
- `GH_REF` = `main`

তোমার D1 binding-এর নাম অবশ্যই `DB` এবং database `hermes-rfp-db` হতে হবে।

### ধাপ ৫ — GitHub Actions secrets যোগ করো

GitHub repo → Settings → Secrets and variables → Actions।

**Secrets:**

- `CLOUDFLARE_API_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`
- `WORKER_URL` = `https://hermes-rfp-control.mdresad704.workers.dev`
- `WORKER_INTERNAL_TOKEN` = Cloudflare-এর `INTERNAL_TOKEN`-এর একই value
- `OPENROUTER_API_KEY` = তোমার model provider API key

**Variables:**

- `HERMES_PROVIDER` = `openrouter`
- `HERMES_MODEL` = provider-এ valid model ID

Provider/model ব্যবহারে খরচ হতে পারে। Free model বা free API access সবসময় থাকবে—এমন নিশ্চয়তা নেই।

### ধাপ ৬ — Deploy

GitHub → Actions → **Deploy Cloudflare Worker** → Run workflow। অথবা সংশ্লিষ্ট project file `main` branch-এ push করলে workflow নিজে deploy করবে।

### ধাপ ৭ — Dashboard login

Open:

https://hermes-rfp-control.mdresad704.workers.dev/

`ADMIN_PASSWORD` দিয়ে login করো। Runner setup না হওয়া পর্যন্ত Agent OFF রাখবে।

## Agent কীভাবে কাজ করে?

- Chat message D1-এ save হয় এবং queue task তৈরি হয়।
- GitHub Actions প্রতি ১৫ মিনিটে pending task check করে।
- `GH_ACTIONS_TOKEN` থাকলে নতুন chat task জমা দেওয়ার সময় Worker সঙ্গে সঙ্গে workflow trigger করার চেষ্টা করে।
- Runner Hermes Agent CLI চালায় এবং output Worker-এ ফেরত পাঠায়।
- Dashboard chat-এ result দেখা যায়।

এটি continuous 24/7 process নয়। এটি scheduled/on-demand runner। GitHub-hosted runner কাজ শেষে বন্ধ হয়ে যায়।

## এখনো নেই

- Structured RFP records auto-extraction
- Multi-user login
- File upload
- Automatic email sending
- Guaranteed always-on execution

প্রথমে ছোট একটি research task দিয়ে test করবে।


---

## আপডেট (v3) — Agency Lead Research

এখন প্রজেক্টে Agency Lead Dashboard, daily research run, duplicate/suppression list, scoring ও CSV export যোগ হয়েছে। এটি **শুধু research** — email draft/send, mailbox connect বা outreach নেই।

নতুন ধাপ: `npx wrangler d1 migrations apply DB --remote` (migration `0002` আগের data মুছে না), তারপর Worker deploy করো। বিস্তারিত ইংরেজিতে `README.md`-তে আছে। প্রতিদিন automatic run চালাতে Dashboard-এ **Agent ON** করো; হাতে চালাতে **Run research now** চাপো।
