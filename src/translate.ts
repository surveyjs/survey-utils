import { existsSync } from "fs";
import { dirname, join } from "path";
import { ProductRootError, productRoot, resolvePath } from "./paths";
import { hasTranslationKey, noTranslationKeyMessage, setTranslationKey } from "./localization-utils";
import { EnglishSourceError, TranslateOptions, translateFiles } from "./index";

/**
 * Translates the localization files of a SurveyJS product.
 *
 *   survey-utils translate library
 *   survey-utils translate creator --key <azure translator subscription key>
 *   survey-utils translate library --path ../../LibV3/survey-library
 *   survey-utils translate creator --path ../../LibV3/survey-creator --library-path ../../LibV3/survey-library
 *
 * The key may also come from TRANSLATION_API_KEY (environment or .env); --key wins.
 *
 * `--path` is the root of the product's repo -- the same thing it means in every other
 * command -- and the product's localization folder is joined onto it. Without --path
 * the repo is looked up next to this package, the layout of a local SurveyJS checkout.
 * A product that calls the bin from its own package.json has no such siblings, so it
 * passes --path.
 *
 * Product rules for survey-core's `expressionFunctions` section (the built-in function
 * descriptions), whose translations live in Survey Creator only:
 * - `library` leaves the section out: survey-core's locale files never get it.
 * - `creator` appends it, read from survey-core's english.ts, to the creator's English.
 *   `--library-path` is the root of the survey-library checkout; without it, the
 *   `survey-library` folder next to the creator's repo root. The run fails, before any
 *   locale file is written, when that english.ts or its section is missing, or when the
 *   creator's own english.ts has the key.
 */

/** Where each product keeps its locale files, relative to the root of its repo. */
const productPaths: { [name: string]: { repo: string; localization: string } } = {
  library: {
    repo: "survey-library",
    localization: "packages/survey-core/src/localization",
  },
  creator: {
    repo: "survey-creator",
    localization: "packages/survey-creator-core/src/localization",
  },
  "creator-presets": {
    repo: "survey-creator",
    localization: "packages/survey-creator-core/src/ui-preset-editor/localization",
  },
  analytics: {
    repo: "survey-analytics",
    localization: "src/analytics-localization",
  },
};

export const translateProducts = Object.keys(productPaths);

/** survey-core's section that the library leaves out and the creator translates. */
export const expressionFunctionsKey = "expressionFunctions";
const libraryRepo = productPaths.library.repo;
const libraryEnglishFile = join(productPaths.library.localization, "english.ts");

export class TranslateUsageError extends Error { }

interface TranslateArgs {
  product: string;
  path?: string;
  key?: string;
  libraryPath?: string;
}

export function parseArgs(args: string[]): TranslateArgs {
  const res: Partial<TranslateArgs> = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const value = (): string => {
      const next = args[++i];
      if (next === undefined || next.indexOf("--") === 0) throw new TranslateUsageError(arg + " needs a value");
      return next;
    };
    if (arg === "--key") {
      res.key = value();
    } else if (arg === "--path") {
      res.path = value();
    } else if (arg === "--library-path") {
      res.libraryPath = value();
    } else if (arg.indexOf("--") === 0) {
      throw new TranslateUsageError("Unknown option: " + arg);
    } else if (res.product) {
      throw new TranslateUsageError("Only one product at a time, got: " + res.product + " and " + arg);
    } else {
      res.product = arg;
    }
  }
  // --path is a repo root, not a locale folder, so it cannot name the product by itself.
  if (!res.product) {
    throw new TranslateUsageError("No product. Known products: " + translateProducts.join(", "));
  }
  if (!productPaths[res.product]) {
    throw new TranslateUsageError("Unknown product: " + res.product + ". Known: " + translateProducts.join(", "));
  }
  if (res.libraryPath !== undefined && res.product !== "creator") {
    throw new TranslateUsageError("--library-path is for the creator only, got: " + res.product);
  }
  return <TranslateArgs>res;
}

export function runTranslate(args: string[]): number {
  const parsed = parseArgs(args);
  if (!!parsed.key) setTranslationKey(parsed.key);
  // Every locale file needs the key, so a missing one is fatal. Say so now, before we
  // read anything, rather than on the first request.
  if (!hasTranslationKey()) {
    console.error(noTranslationKeyMessage);
    return 1;
  }

  const product = productPaths[parsed.product];
  let root: string;
  let path: string;
  try {
    root = productRoot(product.repo, parsed.path);
    path = join(root, product.localization);
  } catch (error) {
    // The checkout is not where we looked. The message says where; a stack adds nothing.
    if (!(error instanceof ProductRootError)) throw error;
    console.error(error.message);
    return 1;
  }
  if (!existsSync(path)) {
    console.error(`Localization folder not found: ${path}\n`
      + `--path must name the root of the ${product.repo} checkout, which holds `
      + `${product.localization}.`);
    return 1;
  }
  let options: TranslateOptions;
  try {
    options = getTranslateOptions(parsed.product, root, parsed.libraryPath);
    if (!!options.extraSection) console.log(`"${options.extraSection.key}" English: ${options.extraSection.file}`);
    translateFiles(path, options);
  } catch (error) {
    // Thrown before the first locale file is read: nothing was written.
    if (!(error instanceof EnglishSourceError)) throw error;
    console.error(error.message);
    return 1;
  }
  return 0;
}

/**
 * The survey-library checkout the creator reads survey-core's English from: `--library-path`
 * resolved against the working directory, or the `survey-library` folder next to the
 * creator's (resolved) repo root.
 */
export function libraryRootForCreator(creatorRoot: string, libraryPath?: string): string {
  return !!libraryPath ? resolvePath(libraryPath) : join(dirname(resolvePath(creatorRoot)), libraryRepo);
}

/** The product rules `translateFiles()` applies; throws EnglishSourceError when the creator cannot find survey-core. */
export function getTranslateOptions(product: string, root: string, libraryPath?: string): TranslateOptions {
  if (product === "library") return { excludeKeys: [expressionFunctionsKey] };
  if (product !== "creator") return {};
  const libraryRoot = libraryRootForCreator(root, libraryPath);
  const file = join(libraryRoot, libraryEnglishFile);
  if (!existsSync(file)) {
    throw new EnglishSourceError(`survey-core's english.ts not found: ${file}\n`
      + `The creator translates its "${expressionFunctionsKey}" section. `
      + `Name the survey-library checkout with --library-path <dir>`
      + (!libraryPath ? ` (looked next to the creator: ${libraryRoot}).` : "."));
  }
  return { extraSection: { file, key: expressionFunctionsKey } };
}
