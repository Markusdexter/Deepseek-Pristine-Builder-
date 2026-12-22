# ELITE v2 — Production AI Agent / Chat System
Version: 2.0 | Date: 2026-12-22 | Supersedes: ELITE.txt v1
Rule: Every number is a hypothesis until replicated on YOUR eval set.

## 0. Three Layers (unchanged, validated)
1. Prompt/Reasoning — task, format, adherence. Failure: "didn't understand"
2. Context — what model sees. Failure: hallucination / ignored doc
3. Harness — control, reliability, observability, safety. Failure: "worked in demo, broke in prod"
2026 consensus: prompt -> context -> harness engineering. Harness = context mgmt, tools, state/memory, control flow, retries/timeouts, evals, durable execution, guardrails around a swappable model.
[Source: Moai Team, Harness Engineering 2026; Li et al., Agent Harness Engineering Survey, OpenReview May 2026, ETCLOVG taxonomy; Gartner Nov 2026]

CHECKLIST 0
[ ] Eval set exists before agent code
[ ] Tracing on day 1 (request, tokens, latency, tool spans, cost)
[ ] Baseline measured: no-RAG, no-tools, single loop

## 1. Architecture — Simplest That Passes Eval
Patterns: Single, Tool-augmented, RAG, Reflective, Multi-agent, Hierarchical, Blackboard, Human-in-loop
Components: perception, reasoning, planning, memory, tool use, execution, reflection, coordination, oversight

Router:
- Single-fact: direct
- 1-3 clear tools: ReAct
- >3 steps / dependencies: Plan-Observe-Replan / DAG
- Verifiable (code/math/JSON): generate -> execute -> verify
- High-stakes write: Human approval gate

CORRECTION v2: v1 claims (ReAct 68%, hierarchical -40-50% errors, hybrid 96.1%/-76% tokens) are UNSOURCED / small-n (51 episodes). Do NOT design around them. Replicate locally.

## 2. Planning
ReAct: simple, drifts on long horizon, local-optimum trap.
POR: Plan (structured+deps) -> Schedule -> Observe -> Replan on invalidated assumption.
DAG: global planner for multi-tool dependencies. SFT+GRPO only if you train planner.
Reflection: conditional only, triggered by cheap verifier. Unconditional = 2x cost.

## 3. Inference — GGUF / llama.cpp Reality Check
Continuous batching + KV cache are universal 2026 (vLLM, SGLang, TensorRT-LLM, llama.cpp).
CORRECTION: llama.cpp != vLLM. llama.cpp: unified KV buffer, fixed per-slot allocation, --cont-batching, -np slots. vLLM/SGLang: paged KV (PagedAttention/RadixAttention), dynamic scheduling, prefix reuse.
Decision: Edge/CPU/Apple/single-server = llama.cpp. Multi-user GPU production = vLLM/SGLang.
[Sources: vLLM vs SGLang vs llama.cpp comparisons 2026; llama.cpp docs]

Optimisations in measured order:
1. Prefix caching — repeated system/RAG prefix. Often > speculative.
2. Chunked prefill — prevents long prompt blocking decode.
3. Continuous batching — refill slots as requests finish.
4. Speculative decoding — 2-3x ONLY on predictable text (code, structured, templated). Barely helps creative. Measure draft acceptance; ~75% needed. n_draft tuning per hardware.
5. KV quantisation int8/fp8, FlashAttention, sliding window.
6. SLM-first (3-7B) + LLM fallback via uncertainty/verifier cascade.

CHECKLIST 3
[ ] p50/p95/p99 TTFT + tokens/sec measured under concurrency, not single request
[ ] Draft acceptance logged before enabling speculative
[ ] Prefix cache hit rate logged

## 4. RAG — 2026 Default Stack
Order: chunking -> embeddings -> hybrid -> rerank -> eval -> freshness
Default: Recursive/structure-aware 512 tokens, 10-20% overlap, heading/metadata/context header per chunk.
Evidence: Recursive 512 beat semantic 69% vs 54% (Feb 2026 benchmark).
Retrieval: BM25 + dense, RRF k=60, retrieve 20-50.
CORRECTION: Rerank default ON. Cross-encoder top-50 -> top-5, 15-30% quality lift, cheapest big win. v1 "5x runtime, skip <300ms" outdated — measure your reranker.
Agentic RAG: agent calls retrieval as tool, not pre-fetch every turn.
Contextual/late chunking: test, claimed 49-67% gain, verify locally.
Corrective RAG: v1 99% precision = likely overfit. Gate on Recall@k/MRR/nDCG.
Index: Flat <100K, HNSW <50M, IVF-PQ/DiskANN 100M+.
Eval gates: Faithfulness >=0.85, Context Precision >=0.75 (RAGAS-style), plus Recall@k.
[Sources: RAG Retrieval Pattern Design 2026; QuickAILab 2026 Default Recipe; Scadea Feb 2026]

CHECKLIST 4
[ ] Retrieval eval separate from generation eval
[ ] Chunk by structure (headings/tables), never mid-sentence blind
[ ] Freshness/staleness job + deletion path

## 5. Context Engineering (NEW v2)
Context rot: longer input degrades performance even if it fits (Chroma Context Rot, 18 models, ~195k calls).
Split: Static (system/tools, expensive every call) vs Dynamic (RAG/memory on demand via skills/tools).
Tools: compaction, progress files, sub-agent context isolation, token budget per section.
CHECKLIST: [ ] Context budget table [ ] Compaction trigger [ ] What is NEVER loaded by default

## 6. Memory
Working / Episodic / Semantic / Procedural.
Consolidation+forgetting: promising, unproven, contamination risk.
REQUIRED before consolidation: provenance per fact, TTL, user-visible inspect/delete, stale-fact eval, rollback.

## 7. Orchestration
CORRECTION: Do not start with CrewAI/AutoGen/LangChain router. Custom loop first (cheapest, observable). Add LangGraph only for durable graph state. Framework = cost/latency/lock-in decision.
Protocols: MCP (tools), A2A/ACP/ANP (agent-agent). Protocol != security.

## 8. Evaluation — Non-Negotiable
5 metrics: Correctness, Hallucination, Tool-call P/R/F1, Cost, Latency p50/p95/p99
4-layer pyramid: 1 deterministic assertions 2 trajectory grading 3 calibrated LLM-judge (Cohen kappa >=0.80 vs ~250 human gold) 4 human review
NEW: Deterministic cassette replay of tool calls, anti-reward-hacking/test-tampering checks, OpenTelemetry GenAI traces (sessions, turns, cache hits, tool spans, tenant cost).
Loop: Every error -> 1 rule + 1 eval case + 1 guardrail. CI regression gate vs versioned baseline.

## 9. Guardrails + MCP Security (EXPANDED v2)
Pipeline: Input[injection/PII] -> Retrieval[alignment/PII] -> Generation[policy] -> Output[redact/format]
MCP does NOT specify isolation, credentials, network, audit, approval.
NEW threats: Tool-description poisoning, parameter poisoning, rug-pull (tool changes after approval), env-var leakage, ambient subprocess.
Controls:
[ ] Tool manifest pinning SHA-256 + schema validation
[ ] Capability broker + least-privilege scoped tokens (OAuth 2.1 PKCE for remote)
[ ] Sandbox per server: Firecracker/gVisor/bubblewrap/container --network=none + egress allowlist proxy
[ ] Env whitelist, no shell spawning, AST parameter validation
[ ] Approval gate + transactional rollback for destructive tools
[ ] Audit log every tool call (who, args hash, result hash)
Risk tiers: Low=output filter, Medium=allowlist+approval, High=HITL+rollback+audit
[Sources: MCP Security/Sandboxing 2026; Capability-Container Pattern Feb 2026; Microsoft MCP security Jun 2026]

## 10. Streaming + Durable Execution
SSE for server->client, WebSocket for interrupt/approval, replay buffer+cursor for reconnect.
Agent loop in durable worker (Temporal/BullMQ), NOT HTTP handler. Stateless API, event log.

## 11. Build Priority (REVISED)
Phase 0 (Wk1-2): SLM/API smallest passing, 50-100 golden cases, simple loop, tracing
Phase 1 (Wk2-4): Hybrid RAG + rerank, retrieval eval, context budget/compaction
Phase 2 (Wk3-6): Typed tools + MCP sandbox + approval, ReAct->POR, conditional reflection, durable worker
Phase 3 (Wk4-8): Guardrails, replay, CI eval gate, trajectory grading
Phase 4 (Wk6-10): ONLY measured bottleneck: prefix cache / speculative / SLM routing / KV quant
Phase 5 (Wk8+): Memory tiers w/ provenance, complexity router, multi-agent IF eval proves need

## 12. Seven Principles
Measure before optimise. Simplicity first. Observability above all. Defensive programming. Reversible design. Cost-aware. Eval-driven development.

## Appendix: Sources
Harness: moaiteam.com; beri.net Agent Harness Survey May 2026; advantageaieng.com Gartner Nov 2026
Inference: dev.to vLLM vs SGLang vs llama.cpp 2026; sazardev.stream Serving 2026; revisit.tech Oct 2026
RAG: skillmd.com; quickailab.com; scadea.com Feb 2026; derar.dev
MCP: jackspipeline.com; tensorpost.site; qontam.tech Sep 2026; zenodo Capability-Container Feb 2026
Eval/Observability: team-blog-ten.vercel.app 2026; dev.to LangChain Feb 2026 experiment, Chroma Context Rot Jul 2025
