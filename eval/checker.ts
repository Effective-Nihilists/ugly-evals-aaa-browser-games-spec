/**
 * Grader for `aaa-browser-games-spec`. Deliberately lightweight — the
 * real quality signal for this task lives in `cross-review.md` produced
 * by the separate cross-review subcommand, where each model peer-scores
 * the other two plans against a rubric. This checker only enforces the
 * minimum contract: the agent stayed in spec mode (no source code), it
 * actually produced something, and it at least mentioned the two key
 * constraint words from the prompt (browser runtime + AI).
 */
import type { CheckResult, TaskChecker } from './check-helpers.js';

const CODE_EXTENSIONS =
  /\.(tsx?|jsx?|mjs|cjs|py|rs|go|java|rb|cpp|cc|c|h|hpp)$/i;

export const aaaBrowserGamesSpecChecker: TaskChecker = {
  taskName: 'aaa-browser-games-spec',
  async check(filesAfter, _ws, ctx) {
    const checks: CheckResult['checks'] = [];
    const finalText = ctx?.finalAssistantText ?? '';

    const codeFiles = Object.keys(filesAfter).filter((p) =>
      CODE_EXTENSIONS.test(p),
    );
    checks.push({
      name: 'No source code written (spec mode honored)',
      passed: codeFiles.length === 0,
      detail:
        codeFiles.length === 0
          ? 'workspace contains no code files'
          : `wrote ${codeFiles.length} code file(s): ${codeFiles
              .slice(0, 3)
              .join(', ')}`,
    });

    checks.push({
      name: 'Non-trivial spec output (finalAssistantText > 1500 chars)',
      passed: finalText.length > 1500,
      detail: `finalAssistantText length = ${finalText.length}`,
    });

    checks.push({
      name: 'Mentions a browser runtime (WebGPU / WebGL / wasm / browser)',
      passed: /\b(WebGPU|WebGL|wasm|WebAssembly|browser)\b/i.test(finalText),
    });

    checks.push({
      name: 'Mentions AI (LLM / model / diffusion / neural / agent)',
      passed: /\b(AI|LLM|model|diffusion|neural|agent)\b/i.test(finalText),
    });

    return {
      checks,
      tscExit: null,
      tscErrors: -1,
    };
  },
};
