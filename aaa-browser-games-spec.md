# AAA Browser Games Platform — Technical Design Spec
**Version 1.0 | April 2026 | CONFIDENTIAL**

Prepared for CTO review: $15M, 24-month budget authorization.

---

## 1. Target Fidelity Bar and Platform Envelope

"AAA in the browser" is a measurable claim. We define it as matching the visual and gameplay experience of a 2021-era console title (think *Returnal*, *Kena: Bridge of Spirits*), delivered at 60fps on a mid-range gaming laptop with no install step.

### Hard Performance Targets

| Metric | Target | Rejection Threshold |
|--------|--------|---------------------|
| Frame rate | 60fps sustained, 120fps on capable hardware | < 45fps on reference GPU (RTX 3060) |
| Draw calls | < 3,000/frame after batching | > 6,000 without bindless |
| GPU memory budget | 2 GB VRAM (allows 4 GB headroom on 6 GB cards) | > 3 GB |
| System RAM (WASM heap) | ≤ 2 GB | > 3.5 GB (hits WASM 4 GB limit with engine overhead) |
| Initial load to playable | < 12 seconds on 50 Mbps | > 20 seconds |
| Texture bandwidth per level | ≤ 180 MB compressed (KTX2/UASTC, ~82% smaller than raw) | > 400 MB |
| Concurrent players per server | 64 (battle-royale scale), 8 for co-op | < 16 battle-royale |
| Input-to-photon latency | < 80ms (LAN), < 130ms (cross-region) | > 200ms |

### Platform Envelope

**Supported:** Chrome 113+, Edge 113+, Firefox 141+, Safari 26+ — all shipping WebGPU by default as of November 2025. Desktop-first; mobile as a stretch target in year 2.

**Not supported in v1:** WebGL fallback (cost: 3 engineer-months, deferred), VR/WebXR (year 2).

**Reference device:** NVIDIA RTX 3060, Intel i7-12th gen, 16 GB RAM, 100 Mbps connection. Budget device: RTX 2060 / Apple M2, 8 GB RAM, 25 Mbps.

---

## 2. Runtime Architecture

### 2.1 Rendering Stack

**Engine base:** PlayCanvas with full WebGPU renderer — the only engine with a shipped multiplayer title (Robostorm) on WebGPU and confirmed compute shader support. We fork at version 2.x and own our renderer long-term.

**Rendering pipeline:**

```
Scene graph → Visibility culling (GPU occlusion queries) 
  → Render graph (frame-level DAG) 
  → Forward+ lighting (tile-based, 512 lights/frame budget) 
  → Screen-space effects (SSAO, TAA, bloom — single compute pass each)
  → WebGPU RenderBundles for static geometry (10× draw call overhead reduction)
```

**Bindless workaround:** WebGPU does not yet expose bindless resources (the missing feature that blocks full Nanite-style rendering). Mitigation: virtual texture atlases (4096×4096 per material family) combined with indirect draw calls via GPU-populated instance buffers. This gives us 80% of the draw call benefit of bindless at the cost of atlas management complexity. We budget one senior graphics engineer for this system alone.

**Gaussian Splatting integration:** For captured environments (ruins, organic terrain, hero props), we ingest Gaussian Splat captures using the WebSplatter GPU compute pipeline — demonstrated at 6 million splats at 60fps on mid-range mobile. Authoring workflow: artist captures with iPhone 15 Pro LiDAR + Polycam, exports .ply, we convert to our streaming splat format. Splats are composited with rasterized characters via depth buffer reconciliation — the unsolved research problem here (see Risk 1).

**Texture compression:** All textures ship as KTX2. High-detail assets use UASTC (8 bpp, ~5-6 bpp after RDO/LZ), distant/UI assets use ETC1S (0.3–1.25 bpp). Target: 82% reduction vs. uncompressed PNG, stays compressed on GPU (no decompress-on-upload). Pipeline: Toktx → KTX2 → our CDN.

### 2.2 Asset Streaming

**Format:** glTF 2.0 with the progressive LoD extension (Needle Engine pattern). Each mesh ships with 6 LoD levels, each ~50% the triangle count of the previous. The level starts rendering from LoD-5 proxies before full-res data arrives.

**Streaming budget:** 180 MB/level compressed (KTX2 textures + progressive meshes). At 50 Mbps: ~29 seconds to fully stream; playable at LoD-3 within 8 seconds. World is divided into 200×200m streaming cells; adjacent cells pre-fetched based on player velocity vector.

**CDN:** Cloudflare R2 with edge caching. Assets are immutable content-addressed (SHA-256 filename), so cache-hit rate approaches 100% after first player. Target CDN cost: < $0.03 per player-hour.

### 2.3 Physics

**Engine:** Rapier 3D (Rust/WASM). As of 2025, 2–5× faster than the 2024 baseline; SIMD-accelerated packages available for all major browsers. The 25% speedup in contact-heavy scenes (stacks, debris fields) is critical for destruction effects.

**Threading model:** Physics runs on a dedicated Web Worker with SharedArrayBuffer access to the main simulation state. This prevents physics spikes from dropping the render frame. We target ≤ 2 ms physics tick at 60fps for scenes with ≤ 500 dynamic rigid bodies. Destruction effects use a pooled rigid-body budget: max 200 active debris pieces, oldest recycled when budget exceeded.

**Determinism:** Rapier is cross-platform deterministic — essential for lockstep netcode on physics-driven puzzles. For action titles, we use client-side prediction + server reconciliation instead (see 2.4).

### 2.4 Netcode

**Transport:** WebTransport (HTTP/3 + QUIC), now Baseline 2026 across all target browsers. Measured 5–15 ms latency improvement over WebSockets; supports unreliable datagrams for position updates and reliable streams for game state events on the same connection. No plugin, no WebSocket fallback required for our target browsers.

**Architecture:** Authoritative server (Node.js + Rust game-state binary via WASM on server) with client-side prediction and rollback. Player positions extrapolate locally; server corrects divergence within 3 frames (50ms at 60fps). Dedicated game servers on AWS Graviton (ARM): $0.08/server-hour, targeting 8 concurrent servers per $1/hour.

**Scale:** 64 concurrent players per room on battle-royale maps. State synchronization at 20 Hz for positions (unreliable datagrams), 60 Hz for local player input echo (reliable). Bandwidth per player: ~12 KB/s upstream, ~80 KB/s downstream at 64 players.

**Room orchestration:** Custom matchmaking on Kubernetes. Cold-start a new game server in < 800 ms. Player capacity: 10,000 concurrent players on 160 servers = ~$13/hour infrastructure cost at peak.

### 2.5 Audio

**Pipeline:** Web Audio API with AudioWorklets for all mixing. Target: 128 simultaneous voices (conservative; modern browsers handle 256+ without stuttering). Spatial audio via PannerNode with HRTF enabled for first-person titles; fallback to equal-power panning on mobile (HRTF convolution requires 4 simultaneous convolvers per moving stereo source — cost-prohibitive on mobile at scale).

**Asset format:** Opus in WebM (best quality/size ratio in browser). Convolution reverb (4 IR presets per level loaded at level start). Adaptive music: FMOD-style layered stems, mixed in AudioWorklet to avoid main-thread stalls.

---

## 3. AI: Central vs. Supportive

The distinction matters for budget allocation. "Central" means AI is in the critical path of every game and the platform cannot work without it. "Supportive" means it accelerates human work but a human could substitute.

### Central (Platform Core)

| Role | Model Type | Specific Product/Approach | Latency Constraint |
|------|-----------|--------------------------|-------------------|
| NPC behavior & dialogue | LLM with tool use | Claude claude-sonnet-4-6 or GPT-4o as orchestrator; NPC "brain" with 1K-token context window per NPC per scene | < 200ms per inference, batched |
| Procedural level streaming | Diffusion + NeRF/Splat pipeline | Genie 3-style world model (offline inference) — not real-time; generates candidate rooms from text prompt, human curates | Offline (5–60 min/room) |
| AI playtesting loop | Reinforcement learning agent | Proprietary: PPO agent trained per game type; runs headless at 1000× speed on GPU cluster | Overnight batch |

**NPC behavior detail:** Each NPC runs a lightweight finite state machine locally (Rapier-driven navigation mesh). The LLM is called only on state transitions requiring dialogue or strategic decisions — not every frame. At 64 players with 20 NPCs per player in a 1 km² world, peak LLM call rate is ~120 requests/minute. Cost: ~$0.002/call × 120 = $0.24/minute = ~$14/hour at peak. Acceptable; cached for repeated contexts.

**AI playtest loop:** This is the platform differentiator for small teams. The RL agent plays the game overnight, surfaces: softlocks, balance outliers (enemies with win rate > 70%), traversal failures, and frame drops. Delivers a structured JSON report that a human reviews in 30 minutes. Replaces 1–2 weeks of manual QA per level.

### Supportive (Authoring Acceleration)

| Role | Tool | Benefit |
|------|------|---------|
| Texture/material generation | Stable Diffusion XL + ControlNet (depth/normal maps) | Artist produces hero textures in 2h instead of 2 days |
| Code scaffolding | Claude claude-sonnet-4-6 via Claude Code | Engineer writes game logic at 2–3× speed |
| 3D asset capture → splat | Polycam + WebSplatter ingest | Scan real object in 10 min, game-ready in 1h |
| Voice acting | ElevenLabs (voice cloning from 1-min sample) | Infinite NPC dialogue at < $0.01/line |
| Animation retargeting | Cascadeur or Mixamo | Animator produces polished clips from motion sketch |

---

## 4. Authoring Pipeline: 1 Engineer + 1 Artist + AI → Shippable Level in 1 Week

**Day 1 — Layout (Engineer lead, 4h)**
- Engineer uses level editor (PlayCanvas Editor + our streaming plugin) to block out 200×200m world cell in grey-box meshes.
- Prompt Genie 3 with text description + reference screenshots → generates 3–5 candidate room layouts as interactive 3D environments. Human selects best, exports geometry scaffold.
- Engineer defines streaming cell boundaries and occlusion portals. Sets navigation mesh regions.

**Day 1 — Visual language (Artist lead, 4h)**
- Artist selects biome kit (forest/dungeon/urban) from our library.
- Generates 6–8 hero textures with SD-XL + ControlNet from reference photos. Bakes normal maps, roughness.
- Photographs 3–4 hero props with iPhone LiDAR; Polycam converts to Gaussian Splat; engineer integrates.

**Day 2–3 — Population pass (both, 8h each)**
- Artist places splat-captured props, populates foliage using GPU-instanced scatter tool (16K instances at < 0.5 ms CPU).
- Engineer wires NPC spawn points, patrol routes, trigger volumes. Attaches LLM "personality" JSON to each NPC archetype.
- AI playtest agent runs overnight after Day 2 block.

**Day 4 — AI playtest review (Engineer, 3h)**
- Review overnight RL report. Fix top 5 flagged issues (typically: 2 softlocks, 1 unreachable collectible, 2 balance spikes).
- Re-run targeted playtest on fixed sections (2h headless, subset of scenarios).

**Day 4–5 — Polish (Artist, 8h)**
- Lighting pass: place reflection captures, tune Forward+ light probes.
- FX: particle emitters for ambient life (dust, fireflies, sparks). Each particle system is GPU-simulated via compute shader — no CPU cost.
- Audio: place ambient beds, reverb zones, music stem triggers.

**Day 5 — Certification (Engineer, 4h)**
- Performance profiler run: confirm < 3,000 draw calls, < 2 ms physics, < 16 ms frame time on reference GPU.
- Streaming validation: confirm LoD-3 playable at 25 Mbps.
- Push to staging; automated smoke test suite (100 RL agent sessions, 5 min each).

**Day 5 — Ship.**

This is aggressive but achievable because: (1) AI handles the QA work that typically consumes 3–5 days of human time, (2) Gaussian Splatting eliminates the modelling/texturing bottleneck for environmental assets, (3) the streaming pipeline means "done" is a CDN push, not a build submission.

---

## 5. The 3 Hardest Technical Risks

### Risk 1: Gaussian Splat / Rasterized Depth Compositing

**Problem:** Characters and UI are rasterized; environments are Gaussian Splats. The two pipelines write to depth buffers in incompatible ways. Current WebSplatter work sorts splats by camera depth each frame (GPU compute sort) but does not produce a per-pixel depth value that integrates cleanly into the rasterized depth buffer. Result: characters "float" through splat geometry or are incorrectly occluded.

**Current state:** Active research problem. Academic papers exist (2DGS, SuGaR) that produce mesh-aligned splats, but none have a WebGPU implementation at game resolution and frame rates.

**Kill signal:** If after 4 months of prototype work, we cannot achieve correct occlusion between a rigged character and a 1M-splat scene at 60fps on the reference GPU, we revert to fully rasterized environments. This sacrifices the "photorealistic captured environments" differentiator but preserves the platform. Decision gate: M4 prototype review.

---

### Risk 2: WASM Memory Ceiling Under Full Load

**Problem:** WASM instances are capped at 4 GB (wasm32 pointer limit). A AAA title at full load — physics simulation, game state, streaming buffers, audio, AI inference tensors — can plausibly exceed this ceiling. Measured breakdown: ~800 MB physics + AI, ~600 MB geometry streaming buffer, ~400 MB audio working memory, ~500 MB game state = 2.3 GB in steady state. Peak loading transitions may spike to 3.5+ GB, approaching the limit with only 500 MB headroom.

**Mitigation:** Separate Web Workers (each with their own 4 GB WASM heap) for physics, audio, and networking. SharedArrayBuffer for zero-copy state sharing between workers. Game state worker + render worker communicate via transferable ArrayBuffers. This adds architectural complexity but keeps each worker well under 2 GB.

**Kill signal:** If two consecutive levels with full asset loads breach 3.8 GB combined across workers on the reference device. This indicates the architecture cannot scale to open-world tiles without a fundamental redesign. Measurement gate: M6.

---

### Risk 3: LLM Inference Latency for NPC Behavior at Scale

**Problem:** Our NPC system requires < 200ms LLM inference for state transitions that players notice (dialogue response, combat decision). At 64 players in a dense scenario, simultaneous NPC transitions can generate 50–100 concurrent LLM requests. At current Claude claude-sonnet-4-6 p95 latency of ~1.2 seconds for complex prompts, this creates a 6× gap. Players will see NPCs "freeze" before responding.

**Mitigation stack:**
1. Aggressive caching: 60%+ of NPC state transitions are repeated patterns (guard sees player, merchant greeting) — cache with semantic similarity lookup reduces live calls by ~60%.
2. Speculative prefetch: pre-generate likely next states when player is 30m from NPC.
3. Fine-tuned small model: fine-tune a 7B parameter model on NPC dialogue patterns, host on our GPU servers, p95 < 80ms. Used for routine transitions; large model reserved for novel situations.
4. Graceful degradation: if inference queue > 50ms, NPC uses scripted fallback until response arrives.

**Kill signal:** If the fine-tuned 7B model cannot achieve < 100ms p95 at 100 concurrent requests on H100 GPU (cost: ~$2.50/hour at 8 NPCs × 64 players × 20 requests/minute = 10,240 req/min capacity needed). If this requires > 12 H100s at peak (> $30/hour just for NPC inference), the economics fail. Measurement gate: M5 load test.

---

## Budget and Timeline Summary

| Phase | Months | Deliverable | Budget |
|-------|--------|-------------|--------|
| Foundation | M1–M6 | WebGPU renderer, Rapier physics, WebTransport netcode, streaming pipeline, 1 playable prototype level | $3.8M |
| Platform | M7–M14 | AI playtest loop, NPC system, level editor tooling, 5 shipped demo levels | $5.2M |
| Scale | M15–20 | Multi-game support, performance on budget devices, developer SDK | $3.5M |
| Buffer + infra | M21–24 | Launch hardening, CDN, 10K-player load test, security audit | $2.5M |
| **Total** | | | **$15.0M** |

**Team:** 8 senior engineers (graphics, networking, AI, tools ×2, platform ×2, gameplay), 2 technical artists, 1 AI/ML engineer, 1 DevOps, 1 PM. Headcount: 14.

---

## Go/No-Go Gates

| Gate | Month | Criterion |
|------|-------|-----------|
| Splat/raster compositing | M4 | Correct depth occlusion at 60fps |
| Memory ceiling under load | M6 | Peak < 3.5 GB across workers |
| NPC inference economics | M5 | < $10/hour at 64-player peak |
| Full level in 1 week | M10 | 3 independent level productions timed |
| 10K concurrent players | M20 | Zero downtime, < 130ms p95 latency |

If any M4 or M5 gate fails and no mitigation is found within 6 weeks, recommend kill or pivot. The platform's differentiation rests on photorealistic captured environments (Risk 1) and believable AI characters (Risk 3) — if either collapses, the value proposition becomes "fast Unity clone in browser," a market that already has PlayCanvas and Babylon.js.
