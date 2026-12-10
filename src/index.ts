import  { existsSync, readdirSync as utils } from "fs";
import { ICommentInfo, LocalizationUtils } from "./localization-utils";
import { dirname, join } from "path";

// The API-doc generator, absorbed from surveyjs-doc-generator. Re-exported with
// its original names so a consumer can swap the dependency without rewriting its
// doc_generator wrapper; `survey-utils generate-doc` is the preferred route.
export {
  setJsonObj, generateDocumentation, generateMDFiles, buildModel, buildMDFiles,
  buildDocModelJSON, buildJSONDefinitionAST, buildJSONDefinitionRuntime, loadSerializer,
  DocEntry, DocEntryType, DocModel, DocOptions, MDGenerationOptions
} from "./doc-gen";
export { runCheckUnusedStrings } from "./checkUnusedStrings";
export {
  ThemeToken, TokenTable, TokenTablesResult, readThemeTokens, updateTokenTables,
  formatTokenValue, fillTokenTables
} from "./token-tables";
export { runInjectDocs, findSilentFailures, InjectDocsOptions, SilentFailure } from "./inject-docs";
export { setTranslationKey } from "./localization-utils";
// The relative-path defaults every site command reads, so a consumer that drives the
// generators directly resolves them the same way the bin does.
export {
  Paths, ProductPaths, SitePaths, PATHS_FILE, paths, themePath, tokenTopicPaths, injectTopicPaths,
  apiReferenceDir, llmGuideDir, siteDocsDir, siteRoot
} from "./site-paths";

/** A section of another product's english.ts that a product translates as if it were its own. */
export interface ExtraEnglishSection {
  /** The english.ts that holds the section. */
  file: string;
  /** Its top-level key, e.g. `expressionFunctions`. */
  key: string;
}
/** Product rules for the English a product's locale files are translated from. */
export interface TranslateOptions {
  /** Top-level keys of the product's english.ts that are never translated (and are removed from its locale files). */
  excludeKeys?: Array<string>;
  /** A section appended as the last key of the product's English, with its comments. */
  extraSection?: ExtraEnglishSection;
}
export interface EnglishSource {
  json: any;
  comments: Array<ICommentInfo>;
}
/** The English cannot be built: nothing is translated and no locale file is written. */
export class EnglishSourceError extends Error { }

/**
 * The English a product's locale files are translated from: its english.ts, with the
 * product rules applied. Throws EnglishSourceError before any locale file is read.
 */
export function getEnglishSource(localizationDir: string, options: TranslateOptions = {}): EnglishSource {
  const json = getEnglishJson(localizationDir);
  let comments = getEnglishTopComments(localizationDir);
  const isUnder = (key: string, comment: ICommentInfo) => comment.key === key || comment.key.startsWith(key + ".");
  (options.excludeKeys || []).forEach(key => {
    delete json[key];
    comments = comments.filter(comment => !isUnder(key, comment));
  });
  const extra = options.extraSection;
  if (!!extra) {
    if (Object.prototype.hasOwnProperty.call(json, extra.key)) {
      throw new EnglishSourceError(`${getEnglishFileName(localizationDir)} has a "${extra.key}" key. `
        + `Its English comes from ${extra.file} only: remove the key from the product's english.ts.`);
    }
    if (!existsSync(extra.file)) {
      throw new EnglishSourceError(`English file not found: ${extra.file}\nIt holds the "${extra.key}" section.`);
    }
    const text = new LocalizationUtils().readFile(extra.file);
    const section = new LocalizationUtils().getJson(text)[extra.key];
    if (!section || typeof section !== "object" || Array.isArray(section) || Object.keys(section).length === 0) {
      throw new EnglishSourceError(`${extra.file} has no "${extra.key}" section. Translating without it would `
        + `remove the translated "${extra.key}" strings from every locale file.`);
    }
    json[extra.key] = section;
    const extraComments = new LocalizationUtils().readJsonComments(text).filter(comment => isUnder(extra.key, comment));
    comments = comments.concat(extraComments);
  }
  return { json, comments };
}

/** Translates one locale file from its folder's english.ts. Applies no product rules (see `translateFiles`). */
export function translateFile(fileName: string): void {
    new LocalizationUtils().translateFile(fileName, getEnglishJson(fileName), getEnglishTopComments(fileName));
}
export function translateFiles(path: string, options: TranslateOptions = {}): void {
  // Built before the loop: each locale file is written as soon as it is translated.
  const english = getEnglishSource(path, options);
  utils(path).forEach(file => {
    if (file.endsWith(".ts") && file !== "nl-BE.ts" && file !== "tajik.ts") {
        new LocalizationUtils().translateFile(join(path, file), english.json, english.comments);
    }
  });
}
export function updateEnglishFile(fileName: string): void {
    new LocalizationUtils().removeEnglishUnneededComments(fileName);
}
function getEnglishJson(fileName: string): any {
    fileName = getEnglishFileName(fileName);
    const text = new LocalizationUtils().readFile(fileName);
    return new LocalizationUtils().getJson(text);
}
function getEnglishTopComments(fileName: string): Array<ICommentInfo> {
    fileName = getEnglishFileName(fileName);
    const text = new LocalizationUtils().readFile(fileName);
    return new LocalizationUtils().readJsonComments(text);
}
function getEnglishFileName(fileName: string): string {
    const dir = fileName.endsWith(".ts") ? dirname(fileName) : fileName;
    return join(dir, "english.ts");
}

