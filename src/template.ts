import { Fail } from "./ctx.ts";

/** `{name}` or `{env:NAME}` — but never the inner braces of Liquid-style `{{ name }}`. */
const VARIABLE = /(?<!\{)\{(env:[A-Za-z_][A-Za-z0-9_]*|[A-Za-z_][A-Za-z0-9_]*)\}(?!\})/g;

export interface TemplateVars {
  values: Record<string, string>;
  env: Record<string, string | undefined>;
}

/** Variable names (without braces) that `text` references, `env:NAME` included. */
export function referencedVariables(text: string): string[] {
  return [...text.matchAll(VARIABLE)].map((m) => m[1] as string);
}

/**
 * Substitute `{name}` variables. An unknown variable, or `{env:NAME}` with NAME unset, is a Fail:
 * a half-rendered config would otherwise reach a contestant silently.
 */
export function render(text: string, vars: TemplateVars): string {
  return text.replace(VARIABLE, (_match, name: string) => {
    if (name.startsWith("env:")) {
      const key = name.slice(4);
      const value = vars.env[key];
      if (value === undefined || value === "") throw new Fail(1, `template: environment variable ${key} is not set`);
      return value;
    }
    const value = vars.values[name];
    if (value === undefined) throw new Fail(1, `template: unknown variable {${name}}`);
    return value;
  });
}
