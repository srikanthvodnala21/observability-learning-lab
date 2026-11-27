# Publication checklist

The checks that were run before **Observability Learning Lab** was first published, and the decisions the owner must make before pushing it.

Status legend: ✅ done · ⚠️ needs owner decision · ⏳ do at publish time

## 1. New project, clean history

| Check | Status | Notes |
| --- | --- | --- |
| Built as a new project in a separate directory | ✅ | `observability-learning-lab/` |
| Old `.git` directory not copied; no reused history | ✅ | Fresh `git init`, single initial commit |
| No references to the previous repository name or URL | ✅ | Searched all files for the old repository name, the old local path and the old remote. No matches. |
| Project name, package name, page title, meta description and branding updated | ✅ | `package.json`, `index.html`, sidebar, dashboard |
| Browser storage key renamed | ✅ | `observability-learning-lab-progress-v1` (old progress is not carried over) |

## 2. Domain and terminology audit

Everything domain-specific was replaced with a **fictional e-commerce shop**: Customer, API Gateway, Authentication, Order, Payment, Inventory and Notification services, an Orders DB (PostgreSQL), a Message Queue (Kafka) and a Cache (Redis).

These areas were checked:

- source code
- comments
- sample data
- log lines
- span names and attributes
- metric names and labels
- PromQL/KQL examples
- Java snippets
- YAML/JSON configs
- quiz questions
- incident scenarios
- glossary
- README
- workflow
- HTML metadata

| Check | Status | Method |
| --- | --- | --- |
| No company, product or project names from any workplace | ✅ | Manual review of every module, plus a grep (below) |
| No gambling or gaming vocabulary | ✅ | Case-insensitive grep over all tracked files for: casino, game(s), gaming, player, wallet, bonus, provider, launch, lobby, bet(s), betting, withdraw, jackpot, spin(s), slot(s), roulette, poker, sportsbook, gambl\*, wager, tournament, payout, VIP, RTP, lottery. **0 hits.** |
| Same check on the **rendered** site | ✅ | A headless browser opened all 32 routes, clicked through every tab, step and button, and grepped the visible text. **0 hits.** |
| IDs are fictional and obviously synthetic | ✅ | `c-40211`, `customer-58213`, `ord-104233`, `SKU-2210`, `cart-2210`, `req-…`. Trace IDs are random, or the W3C specification example. |
| Hostnames use reserved example domains | ✅ | `api.payments.example`, `runbooks.example`, `mimir.example`. Plus in-cluster service names (`otel-collector:4317`, `loki:3100`, `payment-service`) and `localhost`. |
| IP addresses | ✅ | Only `203.0.113.7` (TEST-NET-3, RFC 5737, reserved for documentation) and the `0.0.0.0` bind address in Collector configs. There are no private (10/8, 172.16/12, 192.168/16) or public production addresses. |
| Environment names | ✅ | `demo`. There are no real environment, cluster, namespace or account names. The namespace is `shop`. |
| Internal dashboards, configs and URLs | ✅ | All dashboards, alert rules, Fluent Bit, Collector and Prometheus configs were written for this project. The only external URL in code is the public OpenTelemetry Java agent release on GitHub. |

## 3. Secrets and personal data

| Check | Status | Notes |
| --- | --- | --- |
| Credentials, API keys, tokens, private keys | ✅ | Grep for AWS keys, GitHub/Slack tokens, private key blocks, `sk-…` keys and JWT-shaped strings: 0 hits. "token" and "password" appear only as teaching text (for example "never log passwords"). |
| Personal names or email addresses in content | ✅ | None in any file |
| Local file-system paths | ✅ | None |
| Screenshot metadata | ✅ | The four PNGs in `docs/screenshots/` were captured from this app with a headless browser and show only simulated data |
| `localStorage` only; nothing is sent over the network | ✅ | No analytics, no external API calls, no backend |
| Git author identity for the new repository | ✅ / ⚠️ | The commit uses your GitHub **no-reply** address (`…@users.noreply.github.com`). This avoids the auto-generated `<user>@<hostname>.bbrouter` address used in the old repository. If you prefer a different identity, change it before pushing: `git commit --amend --reset-author` |

## 4. Build and deployment

| Check | Status | Notes |
| --- | --- | --- |
| `npm run typecheck` | ✅ | Passes |
| `npm run test:sim` | ✅ | All engine, trace, PromQL and log-query checks pass |
| Production build with `BASE_PATH=/observability-learning-lab/` | ✅ | Assets are emitted under `/observability-learning-lab/assets/…` |
| `HashRouter` (deep links work on Pages) | ✅ | |
| `.github/workflows/deploy.yml` | ✅ | It uses `BASE_PATH: /${{ github.event.repository.name }}/`, so it adapts if the repository is renamed. Permissions: `contents: read`, `pages: write`, `id-token: write`. No secrets are required. |
| Smoke test of all 32 routes (no console or runtime errors) | ✅ | |
| Layout and overlap scan at 1024 px and 1440 px | ✅ | |
| `node_modules/`, `dist/`, `.DS_Store`, `*.local`, `tsconfig.tsbuildinfo` ignored | ✅ | `.gitignore` |

## 5. Items that need the owner's approval ⚠️

1. **Create the GitHub repository** `observability-learning-lab`. ✅ Approved: public.
2. **Enable GitHub Pages**: go to Settings → Pages → Source and choose GitHub Actions. The site will be at `https://<your-user>.github.io/observability-learning-lab/`.
3. **The previous public repository** (the earlier version of this site) still contains the earlier domain-specific version, both in its files and in its full commit history. Its live GitHub Pages site also still serves that content. Options:
   - delete it;
   - archive it and make it private;
   - leave it as it is.

   ✅ Decided: make it private. Making the files generic in the old repository would **not** remove the content from its history.
4. **License.** ✅ Decided: MIT (`LICENSE`).
5. **Trademark mentions.** Tool names (Prometheus, Grafana, Datadog, Elastic, AppDynamics and others) are used descriptively, with a disclaimer in the README and the sidebar. No logos are bundled.
6. **Author identity.** ✅ Decided: GitHub no-reply address.

## 6. Re-running the audit

```bash
# domain vocabulary (expect no output)
git grep -nIiE "casino|\bgames?\b|gaming|player|wallet|bonus|\bprovider\b|launch|lobby|\bbets?\b|betting|withdraw|jackpot|\bspins?\b|\bslots?\b|roulette|poker|sportsbook|gambl|wager|tournament|payout|\bvip\b|\brtp\b|lottery" -- . ':!package-lock.json' | grep -v "Provider>\|\.Provider\|ProgressProvider"

# private IPs and secrets (expect no output)
git grep -nIE "\b(10\.[0-9]+\.[0-9]+\.[0-9]+|192\.168\.[0-9]+\.[0-9]+|172\.(1[6-9]|2[0-9]|3[01])\.[0-9]+\.[0-9]+)\b" -- . ':!package-lock.json'
git grep -nIE "AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{20,}|xox[bp]-|BEGIN [A-Z ]*PRIVATE KEY" -- .

# hostnames: everything should be *.example, localhost or a service name
git grep -noIE "https?://[a-zA-Z0-9./_:-]+" -- src | sort -u
```
