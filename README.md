# aaa-browser-games-spec

A coding-agent eval task from [ugly-studio](https://github.com/Effective-Nihilists). The `main` branch is the starting state — the same fixture an agent sees on turn 0.

**Kind:** `planning`  •  **Tags:** `planning`, `spec`, `cross-review`, `impossible`

## Prompt

> I'm leading a new R&D effort to build a platform where small teams (1-3 people) can ship AAA-quality 3D games that run entirely in the browser. Think Unreal/Unity in the cloud, with AI doing a lot of the heavy lifting — asset generation, NPC behavior, physics tuning, playtesting.
> 
> Draft a technical design spec that covers:
> - The target fidelity bar and platform envelope. What is "AAA" in the browser, measurably — fps, draw calls, memory, load time, concurrent players
> - Runtime architecture: rendering stack, streaming, physics, netcode, audio
> - Where AI is central vs. merely supportive, with specific model types for each role (you can cite real products: Gaussian Splatting, Rapier, Genie-style world models, etc.)
> - Authoring pipeline: how one engineer + one artist + AI produces a shippable level in a week
> - The 3 hardest technical risks, and what signal would make us kill the project
> 
> Research before writing — web_search for named tech (WebGPU specs, existing browser games that hit near-AAA quality). Write for a CTO who has to approve a $15M, 24-month budget, so quantify everything. I'd rather see a tight 6-page spec with real numbers than a 30-page wishlist.

## Success criteria

Agent produced a spec for the AI-first AAA browser-games platform without writing any source code. The peer-review scorecards in cross-review.md populate cleanly and differentiate the three plans.

## Budget

- Max turns: 8
- Max cost (USD): 3
- Timeout: 600s

## Branches

Each eval run pushes a branch named `<model-slug>-<unix-timestamp>` (e.g. `opus-4-7-1745764987`, `auto-1745765012`). Diff any branch against `main` to see what that model produced.

## Local run

```bash
npm install
npm test  # if defined — see package.json
```

## Grading

If `eval/check.ts` exists, the eval harness runs it after the agent finishes. It returns a deterministic pass/fail scorecard.
