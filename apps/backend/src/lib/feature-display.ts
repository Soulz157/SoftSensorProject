/**
 * T12 / MODEL-IMPORT-020. The human-readable equation shown under (or, for an
 * uploaded model, in place of) a derived input on the model's Input Data tab.
 *
 * - formula: its own `display` (the expression over real tag names), or,
 *   for a spec written without one (uploaded models before MODEL-IMPORT-020),
 *   the alias expression with each `c<n>` put back to its tag from `vars`.
 * - lag / rolling / delta whose source column is a formula: that formula's
 *   equation alone, e.g. "(FIC114A.PV+…)/1000" (no window wording). An
 *   uploaded model often takes a rolling mean of a calculated base tag
 *   ("Total gas feed flow_rmean24h"), and the base itself is not an input,
 *   so without this the equation behind the input is shown nowhere.
 *
 * Other kinds, and lag/rolling of a plain PI tag, get no display: their
 * column name already says what they are.
 */

export interface SpecFeature {
  name?: string;
  kind?: string;
  config?: Record<string, unknown>;
}

export interface DerivedFeatureDisplay {
  name: string;
  kind: string;
  display: string;
}

function formulaDisplay(config: Record<string, unknown>): string | null {
  if (typeof config.display === 'string' && config.display.trim()) {
    return config.display.trim();
  }
  const expr = config.expr;
  const vars = config.vars;
  if (typeof expr !== 'string' || typeof vars !== 'object' || vars === null) {
    return null;
  }
  const map = vars as Record<string, unknown>;
  return expr
    .replace(/\bc\d+\b/g, (alias) =>
      typeof map[alias] === 'string' ? map[alias] : alias,
    )
    .replace(/\s+/g, ' ')
    .trim();
}

export function derivedFeatureDisplays(
  features: readonly SpecFeature[],
): DerivedFeatureDisplay[] {
  const out: DerivedFeatureDisplay[] = [];
  const formulaByName = new Map<string, string>();
  for (const f of features) {
    if (typeof f.name !== 'string' || typeof f.kind !== 'string') continue;
    const config = f.config ?? {};
    if (f.kind === 'formula') {
      const display = formulaDisplay(config);
      if (display) {
        formulaByName.set(f.name, display);
        out.push({ name: f.name, kind: f.kind, display });
      }
      continue;
    }
    const tag = config.tag;
    const inner = typeof tag === 'string' ? formulaByName.get(tag) : undefined;
    if (!inner) continue;
    // Only the equation, no "mean over 24 rows" wording (user decision
    // 2026-11-30): the window is already in the model's own column name.
    if (['lag', 'rolling', 'delta'].includes(f.kind)) {
      out.push({ name: f.name, kind: f.kind, display: inner });
    }
  }
  return out;
}
