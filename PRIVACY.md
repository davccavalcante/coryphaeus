# Privacy Notice, Coryphaeus

This notice describes what data `@takk/coryphaeus` processes when you install
and run it. Coryphaeus is an npm library and CLI that runs entirely inside your
own process and infrastructure. The author (David C Cavalcante) hosts no
service, sees no traffic, and collects no telemetry.

Last updated: **2026-06-29**.

---

## 1. What Coryphaeus is, and isn't

Coryphaeus is a library you install and run in your own environment. There is
**no Coryphaeus cloud**, no account, no sign-up. The author does not host any
endpoint that your installation talks to. Coryphaeus itself makes **no outbound
network calls**: it is orchestration logic over an injectable client. The only
model calls are the ones **your** injected client makes to the providers **you**
choose, and those are governed by each provider's own terms, not by Coryphaeus.

---

## 2. Data Coryphaeus processes (in your process)

### 2.1 Agents, tasks, and runs (in memory)

You register agents (an id, a provider, a model, the roles it may play, a cost
profile) and call `run(task)`. Coryphaeus holds in process memory only the agent
descriptors you supply, the task text you pass, and the run result it builds (the
agents' outputs, the cost tally, the graph, the provenance). It does not hold any
provider credentials; those live in the client you inject, never in Coryphaeus.

### 2.2 What crosses the wire (via your client)

The task text and the role-scaffolded prompts are handed to **your** injected
client, which sends them to **your** chosen providers. That traffic is yours: it
flows from your infrastructure to the endpoints you configured, under your keys.
Coryphaeus neither proxies nor observes it; it only receives the result your
client returns.

### 2.3 In-memory state (default)

By default the orchestrator's state lives only in process memory and is discarded
on exit. It can be exported as a portable JSON snapshot with `snapshot()` and
restored with `fromSnapshot()`, entirely under your control. A snapshot contains
only the agent descriptors and the orchestrator's scalar configuration.

### 2.4 File loaders (only if you use the node entry)

If you use the loaders from `@takk/coryphaeus/node`, Coryphaeus reads the JSON
files you point it at: an agent roster, a task, or a saved run graph. It writes a
run result to disk only when you pass `--out` to the CLI. The files hold only the
agent roster, the task, or the run you chose to persist.

**No secrets.** The records Coryphaeus processes contain no API keys and no
provider credentials, because those live only in the client you inject. A saved
run result contains the task text and the model outputs of that run; treat it
according to your own threat model, a typical project simply adds it to
`.gitignore`.

### 2.5 Audit log (only if you enable it)

If you seal runs into an `AuditChain` from `@takk/coryphaeus/audit`, each run and
decision is appended to a tamper-evident, hash-chained log. The payload carries
only what you seal (by default the run result). Do not place secrets in any value
you log. The log can be sealed and verified locally; it is never transmitted
anywhere.

---

## 3. Data Coryphaeus does NOT collect

- **No telemetry to the author.** Coryphaeus makes zero outbound network calls to
  the author's infrastructure. Nothing leaves your process except the calls your
  own client makes to your own providers.
- **No credentials.** Provider keys live in the client you inject, never in
  Coryphaeus.
- **No analytics.** No usage statistics, no error reporting, no fingerprinting.
- **No third-party SDK that phones home.** Coryphaeus has zero required runtime
  dependencies. Every `@takk` sibling is an optional peer you install explicitly.

---

## 4. GDPR, LGPD, and EU AI Act posture

Coryphaeus runs on infrastructure you control, which is precisely the property
that lets it serve operators a closed, region-locked endpoint cannot. It holds
agent descriptors, the task text you pass, and the run results it builds, all
**your** data under **your** control. Any personal data inside a task is governed
by your own privacy program: Coryphaeus neither persists nor transmits it beyond
the call your client makes to your provider.

For operators in scope of **GDPR**, **LGPD**, or the **EU AI Act**:

- **Sovereignty**: the orchestration runs in your process, on your infrastructure,
  with your keys; no third party sits in the middle of every call.
- **Minimisation**: Coryphaeus holds only what you register and what you run, and
  no credentials.
- **Right to erasure**: discard the in-memory state or delete the saved run files
  to remove all retained state.
- **Portability**: a snapshot and a saved run are plain JSON, portable by
  construction.

If a task you orchestrate contains personal data, that flow is governed by your
own privacy program and your providers' terms, not by Coryphaeus.

---

## 5. Security disclosure

See [`SECURITY.md`](./SECURITY.md) for vulnerability reports and the threat
model. The author can be reached at **davcavalcante@proton.me** (preferred) or
**say@takk.ag** (Takk relay) with the `[SECURITY]` prefix.

---

## 6. Children

Coryphaeus is developer infrastructure with no user-facing surface and no
features directed at children. It is not intended for direct use by children
under 13.

---

## 7. Changes to this notice

This file is versioned in git alongside the code. Material changes are announced
in [`CHANGELOG.md`](./CHANGELOG.md) and in the next release notes on GitHub.

---

## 8. Contact

- General (author): **davcavalcante@proton.me**
- Takk relay: **say@takk.ag**
- LinkedIn: <https://linkedin.com/in/hellodav>
- Security: **davcavalcante@proton.me** (or **say@takk.ag**) with the
  `[SECURITY]` prefix (see [`SECURITY.md`](./SECURITY.md)).
