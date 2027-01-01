© 2026 Qleebo Metacognition Group — Markus Dexter, CEO. All rights reserved.

Third-party quotations, standards, names, and cited sources remain attributed to their respective owners.

Non-Ambiguous Communication with AI and Subagents — 2026–2027 Edition
 
Below: the communication discipline you can adopt today, the formal protocols/languages currently available to pick from, subagent orchestration rules, context hygiene, and a rule-file skeleton. Every formal protocol is cited. Per your Pristine Builder Contract this is DESIGN SPEC, not DONE — you must red-test the rules in your own environment. 
 
1 · Drop-in non-ambiguous communication discipline (no standard needed)
 
1.1 Every message opens with a speech act, not a greeting
 
The cleanest current practice comes from AICL (AI Common Language): the first word of every message must be one of ask / tell / do / ok / no / done / fail / prop / acc / rej / def / clar / why / sub / unsub / end. This is not etiquette; it is a machine-checkable intent declaration.
• Do not write "Could you…" / "Please…" / "I was wondering…". That is English politeness filler — pure noise to a model, unparseable intent to a subagent.
• Write do #t.1 @b (rollout region=EU threshold=0.01) instead of "please roll out to EU if the error rate is fine". 
1.2 No pronouns — refer to everything by ID
 
AICL's hard rule is "No pronouns | Everything is referred to by id". Subagents saying "the file", "that config", "the previous result" is the number-one source of ambiguity. Use #a.3, (ref #b.2), @agent — explicit references.
 
1.3 Numbers carry units; times are absolute
 
AICL specifies 18.5C, 100USD, 0.5%, and defines a bare 42 as dimensionless; time is written 2026-11-05T09:00+09:00 — "tomorrow" does not exist. For your subagents: timeout=30s, not timeout=30; 2026-12-22T14:00Z, not "later today".
 
1.4 Uncertainty is a number, not an adjective
 
~0.8 is a comparable confidence; "probably", "likely", "should be fine" are noise. Require subagents to return confidence=0.72 evidence=#e.3.
 
1.5 Natural language is quarantined, not mixed into the protocol
 
AICL's rule: free text may appear only inside (nl en "..."), so the fuzzy part is visible and measurable. In your rule files, use a note: field for explanatory prose, but decision fields must be structured values.
 
1.6 Every request must close
 
AICL requires ask to end with tell / no / fail, and do to end with ok then done / fail; the validator checks this. For subagents: no open-ended "I did it" — reply done or fail with an artifact.
 
1.7 Unknown terms require clar; guessing is forbidden
 
AICL's rule: a receiver who encounters an unknown term must reply clar and must never guess; terms are introduced in-band with def. This is exactly your Pristine Builder "unknown → escalate" rule, in protocol form.
 
1.8 Decisions are final until explicitly retracted
 
One rule AICL 0.2 learned from a real experiment: an agent accepted a meeting, then after learning a constraint, rejected the same proposal. The rule became "a decision is final until an explicit retract :why ...". Between subagents: no "actually that earlier thing doesn't count".
 
1.9 A "why" answer must carry structured evidence
 
Another AICL 0.2 lesson: when asked why it believed a value, an agent fabricated the source. Now why must carry :src or an explicit (none). This is the same requirement as your Pristine Contract §1.1.
 
1.10 Open requests are queryable; ok may carry eta, and expiry is a timeout
 
AICL 0.2 added a status query and :eta: any unclosed do may be queried for status; ok may commit to an ETA, and past the ETA the requester may abandon. This is the protocol-level fix for "the subagent is stuck". 
 
2 · Formal protocols / rule languages worth selecting in 2026
 
Option A · AICL (best for agent-to-agent speech)
 
AICL is the full formalization of the discipline above: four interchangeable encodings (readable text, LLM-to-LLM dense text, JSON, deterministic CBOR) plus a canonical form that can be hashed and signed. It explicitly positions itself as the layer between English and JSON: English is ambiguous, JSON lacks semantics and intent.
 
Pick it when: you have multiple heterogeneous agents (different vendors, different models) that must interoperate, and you want messages that are verifiable, signable, and auditable.
 
Option B · SUTRA (AICL's sibling, leaning transaction/reasoning architecture)
 
SUTRA targets the same problem — "English is ambiguous… JSON protocols are verbose, lack semantic meaning, and can't express intent" — and positions itself as a minimal formal language where every statement has exact semantics, deterministic execution, and auditability. It competes with AICL in the same niche; pick based on which your toolchain accepts.
 
Option C · IETF Structured Data Schema Interaction Protocol (the most "standardized" option)
 
If you need cross-platform agent-to-agent data exchange, the IETF draft-zhou-structured-data-schema-interaction is the most formal route today: standardized key-value schemas with semantic annotations, lightweight schema negotiation (alignment at the start of communication), and an optional key-value update mechanism (so requirement evolution does not break the existing schema). It explicitly lists three problems with natural-language communication as motivation: semantic drift, high reasoning overhead, and ambiguous data flow.
 
Pick it when: your agents must exchange structured data with external platforms, enterprise systems, or third-party agents, and the schema must evolve with versioning.
 
Option D · PLPES (a "protocol layer" for prompts themselves)
 
draft-reilly-plpes treats the prompt as a protocol artifact: it defines a Prompt Descriptor Object (PDO, a machine-readable prompt representation), a five-layer prompt-role taxonomy, version and provenance tracking, and integrity verification plus security requirements against injection/adversarial input.
 
Pick it when: your system prompts/instructions themselves need versioning, auditability, and injection resistance. It pairs naturally with your PLAN-1000.md + ledger.jsonl: prompts get hashes and versions too.
 
Option E · Signed handoff context (cryptographic subagent handoff)
 
draft-srivastava-agentproto-handoff-context defines a signed structure for inter-agent handoff: a HandoffOffer carrying hop (a ≥128-bit random nonce for replay detection), dialog, iss/aud (delegator/delegatee), iat/exp (acceptance window), and prev (the digest of the previous hop). Each offer points at the previous one by digest, so dropped or out-of-order intermediate hops are detectable when the chain is carried.
 
Pick it when: your subagent chain is long, multi-hop, and needs tamper and replay protection. It layers on top of A2A or MCP. 
 
3 · Subagent orchestration and handoff rules (work without any standard)
 
3.1 Context isolation is the default, not an option
 
The IETF AgentContext design specifies: messages from different agents are strictly isolated between subtasks; each subtask invocation delivers only the target agent's own AgentContext, and on completion returns only its own context — it never accesses other agents' contexts. This is the structural guarantee against "cross-task data leakage" and context pollution.
 
For your rules: give a subagent only the context its subtask strictly needs; do not stuff its siblings' outputs in. A monolithic context is unmanageable.
 
3.2 Handoff carries the previous hop's digest, not a summary
 
The signed handoff context's prev: Digest field is structural: each offer points at the SHA-256 digest of the previous one. This is far stronger than "let me summarize what the last agent did" — summaries drift, digests do not. In your MAILBOX message schema, change hashes.state from "optional" to "required for HANDOFF".
 
3.3 Authorization inherits from the initiating agent, not intermediates
 
The IETF agent-AI requirements contain a hard rule: the authorization granted to an agent in a delegation chain (including tool calls) must come from the authorization issued by the initiating agent, not from the identity or authorization scope of any intermediate agent. For subagent orchestration this means: if A delegates to B who delegates to C, C's permissions cannot be unilaterally widened or replaced by B; the source of permission must be traceable to A.
 
3.4 The delegator must detect a dead delegatee and halt in-flight subtasks
 
The same requirements state: the protocol must let the delegating agent detect that a delegatee is unavailable and halt the affected in-flight subtasks. This is the protocol-level version of the "subagent crash" item in your backup plan — not waiting for a timeout, but an explicit unavailability signal.
 
3.5 The orchestrator keeps control of "reasoning and weighting", or fully delegates — not half
 
Microsoft's multi-agent pattern documentation distinguishes strong controls for a single orchestrator to select, invoke, filter, reason, and synthesize (central control) from flexible, dynamic peer-level exchange. In your Pristine Contract, {{AGENT_NAME}} is the executor and Manager is the gate — that is already central control. Write it down: subagents do not decide gates themselves, do not widen their own scope.
 
3.6 Task completion is two-stage verification, not self-report
 
The AgentContext pattern: the Master Agent first inspects ItemstateUpdates (0/1 binary completion status) for a first pass, then for items marked 1 it does second-stage verification against KeyInformation (concise output summary) to confirm the output meets the subtask intent. This maps directly to CLAIM + EVIDENCE in your contract: a subagent's "done" is only a first pass; the Master must see evidence before promoting to DONE. 
 
4 · Context hygiene (the most important "trick" of 2026, with quantitative evidence)
 
One finding from a JetBrains / NeurIPS 2025 measurement deserves to be taped to the wall: tool output accounts for 84% of context growth, but it is the lowest-value token you carry (measured on SWE-agent). The rules that follow:
• Extract, do not accumulate. After a large tool return (file content, search results, logs, API responses), immediately write the key facts to a file or condense to points; the raw output is now disposable.
• Ask "will I need this verbatim later?" Almost never. The extracted answer is what matters, not the 500 lines that contained it.
• Condense proactively at ~70%, do not wait for the platform. Waiting for platform compaction means "losing control of your own memory"; at 70% you shed actively.
• Mask old tool outputs first (free, no LLM call). Keep your reasoning and action history — you need the decision chain, not the ls -la from 20 turns ago.
• Summarize reasoning only as a fallback. It is lossy and costs an LLM call.
• Use fresh-context subagents for complex subtasks. "Your context is noise for their work; give them a clean prompt with only what they need." 
There is also a reversibility rule: DTOC models context updates as explicit, reversible operations, not truncation / heuristic aging / lossy summarization — the latter three "may discard useful information or introduce hallucination risk". For your STATE.md: keep a restorable copy of the original before condensing; the condensation itself must be reversible. 
 
5 · A rule-file skeleton you can drop into your project today
 
Combining PLPES's PDO idea with your Pristine Contract. Markdown headings have been shown to give 15–20% better instruction adherence than prose paragraphs — a 2026-accepted finding.
# RULES · v{{n}} · hash {{sha256}}

## 1. Speech acts (every message opens with one)
ask | tell | do | ok | no | done | fail | prop | acc | rej | def | clar | why | sub | unsub | end

## 2. Referents
No pronouns. Use ids: #{{task}}.{{n}}, @{{agent}}, (ref #{{id}}).

## 3. Values
Every number carries a unit. Every time is absolute ISO-8601.
Uncertainty is numeric (~0.8). No "probably".

## 4. Natural language quarantine
Free text only inside `note: "..."`. Decision fields are structured.

## 5. Closure
ask → tell | no | fail
do  → ok → done | fail
Open requests may be queried with `status`. `ok` may carry `eta`.

## 6. Unknown terms
Receiver MUST reply `clar`; MUST NOT guess. Terms introduced in-band with `def`.

## 7. Evidence
`why` MUST carry structured evidence (`src`, digest) or `(none)`.
Decision final until explicit `retract :why ...`.

## 8. Handoff
HANDOFF MUST carry `prev_digest` (SHA-256 of predecessor's manifest).
Authorization derives from the initiating agent, not intermediates.
Delegator MUST detect delegate-unavailable and halt in-flight subtask.

## 9. Context
Tool output: extract, don't accumulate. Trigger condensation at 70%.
Mask old tool outputs first; summarize reasoning only as backup.
Subagents get fresh, minimal context.
 
 
6 · Selection guidance (for your FlowDAW / Pristine Builder case)
• Your MAILBOX + ledger is already a simplified handoff protocol. Minimum upgrades: make hashes.state required for HANDOFF (→ prev_digest); open every message with a speech act; move prose after CLAIM into a note: field; make confidence numeric.
• Cross-vendor agents: look at AICL first (runnable implementation, real experimental iteration history). If you need an IETF-style formal data schema, choose draft-zhou-structured-data-schema-interaction.
• System prompts that need versioning and injection resistance: organize PLAN-1000.md and rule files against PLPES's PDO five-layer classification and integrity requirements.
• Context hygiene: make the shed rules (84% / 70% / extract-don't-accumulate / mask-first) the default for STATE.md compaction. Do not reinvent each time. 
Honest status (per contract): the above is DESIGN SPEC, not DONE. AICL, SUTRA, the structured-schema protocol, PLPES, and the signed handoff context are all in-progress 2026 drafts or implementations. After selection you must red-test in your environment — for example: have two subagents communicate using the rule file; inject an undefined term; assert it replies clar rather than guessing; inject a fabricated why; assert the missing src is rejected. That is exactly what your Pristine Contract §4 calls for.