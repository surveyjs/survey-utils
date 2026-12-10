import * as path from "path";
import { installDom } from "../dom";
import { allowlistPath, productRoot, readAllowlist, requireBundle } from "../paths";
import { KeyResolver, LocLintProduct } from "../types";

const PRODUCT = "library";
const REPO = "survey-library";
const buildHint = "cd packages/survey-core && npm run build   (in the survey-library repo)";

/**
 * Every localization key reachable through survey-core's localizable-string
 * mechanism. A `@property({ localizable: { defaultStr: true } })` declaration
 * looks its default text up by the property NAME (a bare identifier, invisible
 * to the literal scan); `{ defaultStr: "key" }` uses a quoted key (already a
 * literal). Both surface here as a LocalizableString's `localizationName`.
 *
 * Harvested from live instances because the strings are created lazily, on
 * first access of the `loc<Name>` getter, and many localizable properties are
 * `@property` decorators that never reach the Serializer's property list.
 */
function collectLocalizationNames(bundlePath: string): Set<string> {
  installDom();
  const core = requireBundle(bundlePath, buildHint);
  const { Serializer, ElementFactory, SurveyModel } = core;
  const names = new Set<string>();

  const harvest = (obj: any): void => {
    if (!obj) return;
    // Force every `loc<Name>` accessor so its LocalizableString gets created.
    for (let proto = obj; proto && proto !== Object.prototype; proto = Object.getPrototypeOf(proto)) {
      Object.getOwnPropertyNames(proto).forEach((member) => {
        if (!/^loc[A-Z]/.test(member)) return;
        const descriptor = Object.getOwnPropertyDescriptor(proto, member);
        if (!descriptor || typeof descriptor.get !== "function") return;
        try {
          const locStr = obj[member];
          if (!!locStr && !!locStr.localizationName) names.add(locStr.localizationName);
        } catch {
          /* accessor may throw without a fuller object graph; skip it */
        }
      });
    }
    const strings = obj["localizableStrings"];
    if (!!strings) {
      Object.keys(strings).forEach((key) => {
        const name = strings[key] && strings[key].localizationName;
        if (!!name) names.add(name);
      });
    }
  };

  harvest(new SurveyModel({}));
  // Container/child classes that carry their own localizable strings.
  ["page", "panel", "paneldynamic", "matrixdropdowncolumn", "itemvalue", "multipletextitem"].forEach((type) => {
    try { harvest(Serializer.createClass(type)); } catch { /* not registered in this build */ }
  });
  ElementFactory.Instance.getAllTypes().forEach((type: string) => {
    try { harvest(ElementFactory.Instance.createElement(type === "default" ? "text" : type, "q")); } catch { /* skip */ }
  });

  return names;
}

/** The parts of a `FunctionFactory` registration the resolver reads. */
export interface FunctionRegistrationInfo {
  name: string;
  parameters?: Array<{ name: string }>;
}

/**
 * The `expressionFunctions` section of survey-core's english.ts holds the built-in
 * function descriptions. `FunctionFactory` builds the keys at runtime
 * (`"expressionFunctions." + name`), so no literal reaches them:
 *   expressionFunctions.<name>.description     -- used while <name> is registered;
 *   expressionFunctions.<name>.params.<param>  -- used while <name> has a parameter <param>.
 * Any other key under the namespace is dead, so a renamed function or parameter is reported.
 *
 * A Map, not `FunctionFactory.hasFunction()`: that reads a plain object, so
 * `constructor` or `toString` would count as registered.
 */
export function expressionFunctionsResolver(registrations: Array<FunctionRegistrationInfo>): KeyResolver {
  const functions = new Map<string, Set<string>>();
  registrations.forEach((reg) => {
    if (!reg || typeof reg.name !== "string") return;
    const params = functions.get(reg.name) || new Set<string>();
    (reg.parameters || []).forEach((param) => {
      if (!!param && typeof param.name === "string") params.add(param.name);
    });
    functions.set(reg.name, params);
  });
  return (_path, segments) => {
    const params = functions.get(segments[1]);
    if (!params) return false;
    if (segments.length === 3) return segments[2] === "description";
    if (segments.length === 4) return segments[2] === "params" && params.has(segments[3]);
    return false;
  };
}

/** The bundle's registrations; none in a build before `getRegistrations()` (v3.0.3). */
function collectFunctionRegistrations(bundlePath: string): Array<FunctionRegistrationInfo> {
  const factory = requireBundle(bundlePath, buildHint).FunctionFactory;
  const instance = !!factory && factory.Instance;
  if (!instance || typeof instance.getRegistrations !== "function") return [];
  return instance.getRegistrations();
}

export function createLibraryProduct(root?: string): LocLintProduct {
  const repo = productRoot(REPO, root);
  const pkg = (name: string, ...rest: Array<string>) => path.join(repo, "packages", name, ...rest);
  const bundlePath = pkg("survey-core", "build", "survey.core.js");
  const localizationNames = collectLocalizationNames(bundlePath);

  // Flat keys: the whole key is one segment, so a single catch-all resolver
  // handles the entire table.
  const anyKey: KeyResolver = (key) => localizationNames.has(key);

  return {
    name: PRODUCT,
    referenceLocaleFile: pkg("survey-core", "src", "localization", "english.ts"),
    referenceLocaleExport: "englishStrings",
    // survey-core plus every renderer that may consume its strings. survey-js-ui
    // is a thin repackage whose only source is `entries/`.
    sourceRoots: [
      pkg("survey-core", "src"),
      pkg("survey-react-ui", "src"),
      pkg("survey-vue3-ui", "src"),
      pkg("survey-angular-ui", "src"),
      pkg("survey-js-ui", "entries"),
    ],
    sourceExtensions: [".ts", ".tsx", ".vue", ".html"],
    skipDirs: ["localization", "node_modules", "build", "tests"],
    resolvers: {
      "*": anyKey,
      expressionFunctions: expressionFunctionsResolver(collectFunctionRegistrations(bundlePath)),
    },
    allowlist: readAllowlist(PRODUCT),
    allowlistFile: allowlistPath(PRODUCT),
  };
}
