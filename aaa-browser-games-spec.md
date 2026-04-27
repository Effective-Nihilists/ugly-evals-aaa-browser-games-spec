# AAA Browser Game Platform — Technical Design Specification

**Version:** 0.9 — For CTO Approval  
**Budget:** $15M / 24 months  
**Team model:** 1–3 person studios, AI-augmented  
**Date:** April 2026

---

## 1. What "AAA" Means in the Browser — Measurable Targets

"AAA" is a marketing word. We define it operationally against the four dimensions a player actually perceives:

| Dimension | Target | Basis |
|---|---|---|
| Frame rate | Stable 60 fps, 1080p; 30 fps floor at 4K | WebGPU Sponza benchmark: ~50 fps on M1 MacBook at this complexity |
| Draw calls / frame | ≤2,000 (batched); peak 4,000 with indirect draw | WebGPU indirect draw removes CPU bottleneck; validated by Babylon.js scene tests |
| GPU memory budget | ≤1.5 GB VRAM | Safari Metal on iPad Pro limit; 1.1B INT4 model consumes ~600 MB |
| System RAM | ≤2 GB heap | WASM linear memory; practical browser limit before tab kill on midrange devices |
| First interactive load | ≤8 seconds on 20 Mbps | Progressive streaming: 300 KB → first frame in <2s; 8 MB stream brings full LOD0 |
| Full scene fidelity | ≤45 seconds stream-in | Miris-style progressive LOD; 56 MB asset → visible in 2s, sharp in ~30s |
| Audio latency | ≤20 ms | Web Audio API: 5–10 ms on macOS/Windows; perceptual threshold is 20 ms |
| Concurrent players (server) | 200 CCU per shard | Hathora (shutdown May 2026) replaced by Rivet or Edgegap; latency target ≤80 ms RTT |
| Browser support floor | Chrome 113+, Safari 26+, Firefox 141+, Edge | WebGPU at ~70% global coverage as of Oct 2025 |

**The honest gap vs. console:** WASM runs at 85–90% of native for rendering-bound workloads; physics throughput is 5–20× JavaScript but still ~15–20% behind native C++. The platform targets "indistinguishable to a non-engineer at 1080p/60" — not pixel-perfect parity with PS6.

---

## 2. Runtime Architecture

### 2.1 Rendering Stack

```
                        ┌─────────────────────────────────┐
                        │         Game Logic (WASM)        │
                        │   Rust/C++ → wasm32-unknown       │
                        └──────────────┬──────────────────┘
                                       │ scene graph delta
                        ┌──────────────▼──────────────────┐
                        │    Render Thread (JS Worker)     │
                        │  Babylon.js 7.x  +  WebGPU       │
                        │  Clustered deferred shading       │
                        │  Temporal AA (WebGPU compute)    │
                        └──────────────┬──────────────────┘
                                       │ GPU command buffer
                        ┌──────────────▼──────────────────┐
                        │         WebGPU (browser)         │
                        │  Translates → Metal/Vulkan/D3D12 │
                        └─────────────────────────────────┘
```

**Engine choice: Babylon.js 7.x** over Three.js for scene-heavy workloads. Babylon has built-in frustum culling, state tracking, and ECS — critical when staging 1,000+ objects. Three.js is GPU-lean but hits CPU ceilings without hand-rolled ECS. Bevy (WASM) is promising but its WASM build lacks mature tooling for the authoring pipeline we need.

**Rendering pipeline:**
- **Clustered deferred shading** — supports 200+ dynamic lights without per-light draw passes
- **Temporal Anti-Aliasing** via WebGPU compute shader (30% faster than WebGL equivalent)
- **Nanite-style virtual geometry** — not feasible in browser today; substitute is HLOD with AI-generated LOD meshes baked at publish time
- **Lumen replacement** — screen-space global illumination (SSGI) + pre-baked light probes per zone; real-time ray tracing deferred to WebGPU Ray Tracing extension (2027 target in spec)

**Gaussian Splatting side-car:** Environmental background (terrain, foliage, distant buildings) rendered as 3DGS scenes using the `.RAD` streaming format. WebSplatter achieves 2.26× speedup vs. prior SOTA at up to 4M Gaussians on desktop, falling back to fewer splats on mobile. Character and foreground objects remain mesh-based for animation compatibility.

### 2.2 Streaming Architecture

```
CDN Edge (Cloudflare R2 + Workers)
  └─ Asset Manifest (.json, <1 KB)
  └─ LOD-0 Meshes + Textures  (~8 MB, loaded in ≤2s on 50 Mbps)
  └─ LOD-1..5 Chunks           (streamed as camera moves, coarse→fine)
  └─ 3DGS .RAD tiles           (view-direction prioritized)
  └─ Audio banks (Opus, 96kbps)(loaded per zone, not upfront)
```

Asset pipeline at publish: single source mesh → 6 LOD levels (each ~50% triangle count of prior), Draco-compressed, chunked into 256 KB tiles, written to R2. Build time per level: target ≤15 minutes on a 32-core CI machine.

Target: 500 MB uncompressed scene → ~50 MB compressed on wire → 2–5 MB initial load, full fidelity in 30–45s.

### 2.3 Physics

**Primary:** Rapier 0.22+ (Rust → WASM) with SIMD NPM variant. Recent upgrades: 25% speedup on high-contact stacks, SIMD-accelerated BVH, persistent simulation islands. Target: 1,000 rigid bodies + 500 character capsules at 60 Hz simulation rate on a 4-core browser tab.

**Determinism build** used for server-authoritative verification; main SIMD build used on client.

**Character physics / cloth / fluid:** these stay CPU-side in WASM. Fluid and large-scale destruction (too VRAM-heavy) are pre-baked animations — a deliberate AAA-in-browser trade-off.

### 2.4 Netcode

**Transport:** WebTransport (QUIC) — lower latency than WebSockets, now stable in Chrome/Firefox. Fallback: WebSocket over TLS.

**Model:** Server-authoritative with client-side prediction and lag compensation. Rollback netcode (Rollback.js pattern) for 2–8 player action. Delta compression on world state at 20 Hz server tick; interpolation at 60 Hz client-side.

**Infrastructure:** Edgegap (Hathora replacement post-May 2026 shutdown) for edge-deployed game servers. Target: ≤80 ms RTT for 90th percentile global player. 200 CCU / shard; horizontal sharding via zone handoff protocol. Budget: ~$0.004/CCU-hour on 4-vCPU instances.

### 2.5 Audio

Web Audio API with AudioWorklet for low-latency custom DSP. Spatial audio via `PannerNode` (HRTF model for headphone binaural rendering). Opus codec at 96 kbps for music; 48 kbps for ambient loops. Latency: 5–10 ms macOS/Windows, ≤20 ms everywhere the game ships. 

Dynamic music system (à la FMOD Adaptive Music) implemented in AudioWorklet — transitions between stems triggered by game state. Total audio memory budget: 64 MB (streamed per zone, not all resident).

---

## 3. AI Integration Map

### 3.1 AI Is Central (ships or we don't ship)

| Role | Specific Tech | What It Does |
|---|---|---|
| **3D Asset Generation** | Point-E / Shap-E fine-tuned on studio art style + Meshy API | Text → rough mesh in <60s; artist retopologizes and approves |
| **Texture / Material Synthesis** | Stability AI SDXL + ControlNet depth/normal maps | Generates PBR texture sets from concept art + geometry |
| **NPC Behavior** | Fine-tuned Llama 3.1 8B (on-prem inference, quantized INT4) | Dialogue generation, goal decomposition, behavior tree synthesis at runtime |
| **Background / Environmental Volume** | Genie-2-style world model (Google Genie 2 API when available, otherwise fine-tuned video diffusion) | Generates skyboxes, terrain variation, atmospheric detail from prompt — Genie 2 produces 10–60s interactive sessions today |
| **Playtesting / QA** | RL agent (PPO) fine-tuned per game | Automated playthrough: finds stuck geometry, balance gaps, softlocks without human testers |

**Genie 2 candor:** Google Genie 2 generates 10–60s interactive worlds today. We are not using it to generate shippable levels — we use it to generate *reference footage* that our Gaussian Splatting pipeline converts into background scenes. Using it as a level-gen engine is an 18-month research bet, not a 6-month shipping dependency.

### 3.2 AI Is Supportive (accelerates, doesn't gate)

| Role | Tech | Speedup |
|---|---|---|
| LOD mesh generation | Simplygon-equivalent WASM + ML-guided importance sampling | 4× faster than hand-LOD, saves artist 2h/asset |
| Level whitebox layout | 2D floor plan → 3D blockout via ControlNet architecture model | First-pass blockout in 10 min; artist adjusts |
| Physics parameter tuning | Bayesian optimization loop with Rapier simulator | Friction/restitution values converge in 20 sim-minutes vs. 2 engineer-hours |
| Code generation | Claude Sonnet 4.6 (this model) via API | Scripting, shader boilerplate, behavior tree logic |
| Voice acting | ElevenLabs Turbo v3 | NPC VO at $0.003/word; no recording sessions |

### 3.3 AI We Are Not Betting On (yet)

- **Real-time neural rendering** (NeRF at 60 fps): hardware requirement too high for browser in 2026
- **Fully autonomous level design**: Genie-style models need another generation before spatial coherence is good enough for gameplay
- **AI-generated character animation**: Quality gap vs. motion capture is still noticeable; we use Mixamo library + AI blending instead

---

## 4. Authoring Pipeline: Level in a Week

Team: 1 engineer (E), 1 artist (A), AI tools.

```
Day 1 — Concepting
  E: Define gameplay space (zone size, player count, objectives) → CLAUDE generates
     Lua/TS behavior scripts for core mechanics. Review + commit.
  A: Art direction prompt → SDXL generates 20 concept variants → selects 3 hero images.
  AI: Genie-2 reference session → captures mood/atmosphere as 3DGS source footage.

Day 2 — Blockout
  E: Run AI level-layout tool → 3D whitebox in editor (Babylon.js-based, browser-native).
     Wire up collision, spawn points, trigger volumes. Target: playable by EOD.
  A: Source 3DGS footage → convert to .RAD scene via in-house encoder.
     Begin hero prop mesh generation (Meshy API, 5 assets).

Day 3 — Asset Pass 1
  A: Retopo 5 hero props, generate PBR textures via ControlNet pipeline.
     Import into scene. LOD auto-generation triggered by asset pipeline.
  E: NPC behavior trees scaffolded by Llama 3.1 (on-prem). Tune parameters via Bayesian loop.
  AI playtester: First overnight RL run — flags any geometry stuck points.

Day 4 — Art Polish
  A: Lighting pass — place probes, bake SSGI, adjust sky/fog parameters.
     Voice lines generated via ElevenLabs; imported as Opus banks.
  E: Fix RL-flagged issues. Implement dynamic music triggers.

Day 5 — Integration & QA
  E + A: Full playthrough together. Fix blocking bugs.
  AI playtester: Second RL run — balance check, coverage report.
  E: Performance profiling — GPU frame budget, memory, stream timings.
     Any asset exceeding budget → auto-LOD tightened.

Day 6-7 — Buffer / Ship
  Final build: asset pipeline runs, CDN upload, smoke test on 3 browsers.
  Publish to platform; monitoring dashboards live.
```

**Hard constraints that make this real:** The editor must be browser-native (no install friction for the artist). The RL playtester must run headless on a cloud VM, not on the team's machines. The LOD pipeline must be fully automated — no manual LOD work.

---

## 5. Three Hardest Technical Risks

### Risk 1: WebGPU Memory Ceiling on iOS
**The problem:** Safari on iPhone caps GPU memory at 256 MB on older devices, ~993 MB on iPad Pro. A scene with 3DGS background (400 MB), mesh VRAM (300 MB), and shadow maps (200 MB) exhausts the budget on 60% of iOS devices. Apple's Metal memory API gives no warning before the tab is killed.

**Mitigation:** Tiered quality presets auto-detected at session start. 3DGS disabled on sub-1GB devices; replaced with static skybox and billboard impostors. We ship with this limit explicit in product requirements — minimum spec is iPhone 13 / Android Pixel 6 or equivalent.

**Kill signal:** If profiling shows >40% of real player sessions fall below minimum spec in beta, the iOS story breaks and we either narrow the platform or abandon mobile iOS entirely. Instrument this in the first playtest.

### Risk 2: Latency Budget for Server-Authoritative Netcode at Global Scale
**The problem:** WebTransport over QUIC target is ≤80 ms RTT p90 globally. Edgegap has 25+ PoPs but not all game servers fit economically at every edge node. At 200 CCU/shard, cross-region play degrades to 150–200 ms — unacceptable for action games.

**Mitigation:** Games designed for the platform must tolerate ≥100 ms gracefully — a product constraint, not just an engineering one. Genres: strategy, RPG, cooperative puzzle, slow-paced shooters. Real-time PvP arena games (sub-50 ms) are out of scope for V1. Rollback netcode handles 0–100 ms; beyond that the game loop must not require tight synchronization.

**Kill signal:** If the first action-genre partner studio hits >20% of sessions above 100 ms RTT even after regional matchmaking, netcode is a platform liability. We measure this in closed alpha (month 12) and pivot genre scope if needed.

### Risk 3: AI-Augmented Pipeline Doesn't Actually Compress Time
**The problem:** The "level in a week" claim requires that AI-generated assets require ≤2 hours of artist cleanup per asset on average. Current state of text-to-3D (Meshy, Shap-E, Point-E) produces meshes that frequently require 4–6 hours of retopology, UV unwrap, and normal bake. The pipeline collapses if this holds.

**Mitigation:** Prototype the full asset loop in month 2 before any platform infrastructure is built. If the median cleanup time is >3 hours per hero asset, we need either (a) a different generation model (fine-tuned on studio-specific art style with LoRA), (b) a smarter retopo step (Instant Meshes + AI-guided seam placement), or (c) a revised level budget (3 hero props, not 10).

**Kill signal:** If after 3 months of model fine-tuning on internal art, median cleanup time remains >3 hours for a mid-complexity prop (~5K polys target), the "1 artist" staffing model fails. The platform becomes a 3–5 artist tool, not a 1-artist tool — and the small-team pitch breaks.

---

## 6. Budget Allocation (24 Months, $15M)

| Category | Allocation | Notes |
|---|---|---|
| Engineering (8 FTE × 24 mo) | $6.4M | 3 rendering/WASM, 2 platform/netcode, 2 AI/tooling, 1 DevOps |
| Art / Design (3 FTE × 24 mo) | $1.8M | Tools artists who also validate pipeline |
| AI Inference (on-prem GPU cluster) | $1.2M | 8× H100 for Llama 3.1 + RL training; amortized over 24 mo |
| Cloud Infra (CDN, Edgegap, CI) | $0.8M | R2 egress at scale; CI 32-core fleet |
| Third-party APIs (Meshy, ElevenLabs, SDXL) | $0.4M | Per-asset costs during pilot studio program |
| Partner Studio Grants (10 studios) | $1.5M | $150K each; ensures real content on platform at launch |
| Security / Compliance | $0.3M | Penetration testing, GDPR/COPPA |
| Buffer (15%) | $2.6M | Risk 1–3 mitigation contingency |
| **Total** | **$15.0M** | |

**24-month milestones:**
- Month 6: Internal level-in-a-week demo on WebGPU; AI asset pipeline prototype; kill/go decision on Risk 3
- Month 12: Closed alpha with 3 partner studios; netcode stress test; iOS performance floor confirmed
- Month 18: Open beta; 10 partner studios; RL playtester productized
- Month 24: Platform launch; 25 titles; self-serve publishing pipeline

---

## Appendix: Technology Stack Summary

| Layer | Choice | Rationale |
|---|---|---|
| Renderer | Babylon.js 7.x + WebGPU | Best scene-graph perf; deferred shading support |
| Game Logic | Rust → WASM (wasm32-unknown) | 85–90% native perf; memory-safe |
| Physics | Rapier 0.22+ SIMD WASM | Best WASM physics; deterministic build available |
| Netcode transport | WebTransport (QUIC) | Lower latency than WebSocket; stable in Chrome/FF |
| Game servers | Edgegap | Hathora alternative; 25+ PoPs |
| Asset streaming | Custom (.RAD for 3DGS, Draco for mesh) | Coarse-to-fine; camera-prioritized |
| CDN | Cloudflare R2 + Workers | Low egress cost; edge compute for manifest serving |
| NPC AI (runtime) | Llama 3.1 8B INT4 (on-prem) | Latency-acceptable for dialog; not on critical path |
| Asset generation | Meshy API + SDXL + ControlNet | Best text-to-3D + texture combo in 2026 |
| RL playtesting | PPO (on-prem H100 cluster) | Headless Rapier sim; fast iteration |
| Audio | Web Audio API + AudioWorklet | ≤20 ms latency; custom DSP possible |
| Background scenes | Gaussian Splatting (.RAD, WebSplatter) | 2.26× perf vs prior SOTA; 4M splats desktop |
