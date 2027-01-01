#!/usr/bin/env node
import * as ts from "typescript";
import * as path from "path";
import * as fs from "fs";
import {
  buildModel, buildDocModelJSON, buildJSONDefinitionAST, buildMDFiles, buildLLMGuide,
  buildJSONDefinitionRuntime, loadBundle, findBundle, SurveyBundle, setJsonObj, diffFiles,
  writeFiles, resolveDir, FileMap
} from "./doc-gen";
import { runCheckUnusedStrings } from "./checkUnusedStrings";
import { products } from "./loc-lint";
import { PathError, requireEntryFile } from "./paths";
import {
  docBundle, docEntries, docOut, docPaths, docProductNames, docProducts, docRoot, SERIALIZER_PRODUCT
} from "./doc-products";
import { runTranslate, TranslateUsageError, translateProducts } from "./translate";
import { fillTokenTables } from "./token-tables";
import { InjectDocsOptions, runInjectDocs } from "./inject-docs";
import {
  apiReferenceDir, injectTopicPaths, llmGuideDir, paths, PATHS_FILE, siteDocsDir, siteRoot,
  tokenTopicPaths
} from "./site-paths";

/**
 * The emitters, in one place: the usage text lists them, and so does the error a run that
 * selected none reports. Nothing generates without one, so that error has to answer "which
 * flags are there, then" on the spot rather than point at the usage text.
 */
const EMITTERS = `  --md                      Markdown API docs: <ClassName>.md per class + index.md.
  --json                    The raw doc model: classes.json + pmes.json.
  --json-definition[=runtime|ast]
                            JSON Schema. 'runtime' (default) is Serializer.generateSchema() and
                            needs survey-core built; 'ast' is the doc-generator's AST-derived
                            document of the same name -- a different, larger schema, from the
                            sources alone.
  --llm-guide               llm-guide.md: the authoring guide an LLM is given as context so the
                            SurveyJS JSON it writes loads. Needs survey-core built. Also emits
                            llms.txt, listing the guide and the schema.`;

/**
 * The site folders the -site presets write into, listed the way the usage text lists them, so a
 * folder added or renamed in paths.json shows up in --help without an edit here.
 */
function presetFolders(): string {
  const docs = paths().site.docs;
  return Object.keys(docs)
    .map((product) => `            ${(product + "-site").padEnd(16)}-> <out>/${docs[product]}`)
    .join("\n");
}

const USAGE = `survey-utils <command> [options]

Commands:
  generate-doc [product]    Generate API documentation from a product's TypeScript sources.
  check-strings [product]   Report localization strings no product source reaches any more.
  translate <product>       Translate the localization files of a product.
  inject-docs [topic...]    Refresh the @@inject sections of the site's Markdown topics.

Each takes a product and finds its folders itself. --path <dir> means the same thing in all of
them: the root of the product's repo -- the folder that holds its package.json, not a folder
inside it. Without --path they look the repo up next to survey-utils (a local SurveyJS checkout,
where survey-utils sits beside survey-library, survey-creator, survey-analytics), except that
generate-doc uses the working directory first, so a product calling the bin from its own
package.json needs no --path.

survey-utils generate-doc <preset> [--path <dir>] [--out <dir>]

  Presets bundle a fixed set of emitters for a product -- the Form Library, Survey Creator, the
  PDF Generator or the Dashboard -- so a release script names one instead of listing flags. They
  take only --path and --out; every other option is ignored.

  The two modes mean different things by --out, because they publish to different places:

  -build  writes inside the product. --out is resolved against --path and defaults to the
          package's own docs folder, exactly as a plain generate-doc run's does.
  -site   writes into the content repo. --out is that repo's ROOT, resolved like --path and
          defaulting to the ${paths().site.repo} checkout next to survey-utils. The product's
          folder inside it is the preset's to know:

${presetFolders()}

          so a pipeline passes the same --out to every -site preset, and none of them names a
          subfolder:

            survey-utils generate-doc library-site --path .../survey-library --out .../${paths().site.repo}
            survey-utils generate-doc creator-site --path .../survey-creator --out .../${paths().site.repo}

          Every -site preset then refreshes the @@inject topics of that repo, as inject-docs does
          with no topics named (see inject-docs below), so it needs the network. That runs only
          when the product's docs were written; a failed refresh writes no topic and exits 1.

  library-build            The artifacts shipped inside the survey-core npm package:
                            llms.txt (copied from survey-utils' static/llms.txt) and
                            surveyjs_definition.json in <out>, and survey-json-authoring.md
                            in <out>/${llmGuideDir()}.
  library-site              The artifacts the website serves, in <out>/${siteDocsDir("library")}:
                            classes.json, pmes.json and surveyjs_definition.json, the authoring
                            guide in ${llmGuideDir()}/ and the Markdown API reference in
                            ${apiReferenceDir()}/. It also fills the design-token tables of the
                            site's topics (see below), because those come from the same
                            survey-core build as the rest.
  creator-build             Nothing: Survey Creator ships no generated doc artifacts in its
                            package, so this preset is a no-op kept for symmetry with the others.
  creator-site              The artifacts the website serves for Survey Creator, in
                            <out>/${siteDocsDir("creator")}: classes.json, pmes.json and the
                            Markdown API reference. Creator has no built bundle, so there is no
                            schema and no LLM guide.
  pdf-build                 Nothing: the PDF Generator ships no generated doc artifacts in its
                            package, so this preset is a no-op kept for symmetry with the others.
  pdf-site                  The artifacts the website serves for the PDF Generator, in
                            <out>/${siteDocsDir("pdf")}: classes.json, pmes.json and the Markdown
                            API reference. No built bundle, so no schema and no LLM guide.
  analytics-build           Nothing: the Dashboard ships no generated doc artifacts in its package,
                            so this preset is a no-op kept for symmetry with the others.
  analytics-site            The artifacts the website serves for the Dashboard, in
                            <out>/${siteDocsDir("analytics")}: classes.json, pmes.json and the
                            Markdown API reference. No built bundle, so no schema and no LLM guide.

  The design-token tables, filled by library-site:

  The published token reference lists every --sjs2-* component token and the value it defaults
  to. Both facts live in survey-core's default theme, so the topic is filled from it rather than
  retyped. A topic marks each table with a placeholder whose id is the query that fills it:

    <div id="-component-action-">
    ...replaced by every token with -component-action- in its name...
    </div>

  Several queries are separated by '|'. The ids live in the topic, so which tokens a section
  lists is the topic's to decide and nothing here has to be edited to follow it. The
  placeholders survive the rewrite, so re-running is how the tables track a theme that gained,
  lost or re-valued a token. Which topics are filled is 'site.tokenTopics' in paths.json
  (${tokenTopicPaths().join(", ")}), resolved against <out> -- beside the docs folders, not
  inside one. A topic the checkout has not got is reported and skipped, not failed on.

survey-utils generate-doc [product] [options]

  [product]                 ${docProductNames.join(" | ")}. The entry files follow from it --
                            survey-core is documented from entries/chunks/model.ts, survey-pdf
                            from pdf.ts and forms.ts together -- so there is no entry to type.
                            Required by --md and --json: they document one product.
                            Not needed by --json-definition and --llm-guide: both come from
                            survey-core, so the product is always 'library'.

  --path <dir>              Root of the product's repo, or of the package inside it that holds
                            the entry. The entry files, --serializer, --out and --md-out are all
                            resolved against it. Default: the working directory when the
                            product's entries are under it, the sibling checkout otherwise.

  --entry <path>            Document this entry instead of the product's own. Repeatable. The
                            escape hatch for a layout the table does not know: a fork, another
                            chunk, another package.

  --serializer <path>       Module to require for Serializer metadata. Default: the product's own
                            built bundle -- survey-core's ./build/survey.core, found under --path
                            like everything else -- so a built product needs no --serializer, and
                            this only names one somewhere else. survey-creator has no bundle: its
                            docs are AST/JSDoc only, and every serializer-derived section is
                            skipped. --json-definition and --llm-guide cannot be: both report the
                            bundle they wanted rather than generate half of one.

  Emitters -- independently selectable, at least one required:
${EMITTERS}

  Markdown options:
  --md-out <dir>            Default: <out>/api
  --source-base-url <url>   Default: https://surveyjs.io

  LLM guide options:
  --max-bytes <n>           Fail when the guide exceeds this. Default: 131072 (128 KB).
  --split                   Also emit one file per question type into <out>/llm-guide/.
  --with-member-links       Member-level API links in the split files. Off by default: ~400
                            links cost 6-10k tokens, and only a reader that can fetch them pays off.
  --llm-guide-out <dir>     Where survey-json-authoring.md goes, resolved against --path.
                            Default: llms -- the guide lands in survey-core/llms while --md and the
                            schema stay under <out>. Only the guide file moves; the split files and
                            llms.txt stay in <out>.

  --out <dir>               Output root, resolved against --path. Default: the docs folder of the
                            package the product is documented from -- library writes
                            packages/survey-core/docs, creator packages/survey-creator-core/docs,
                            analytics and pdf ./docs -- so a run from the repo root and a run from
                            the package itself both land in the same folder.
  --check                   Generate in memory, diff against what is on disk, exit 1 if they differ.

survey-utils check-strings [product] [--list-dead] [--path <dir>]

  [product]                 ${Object.keys(products).join(" | ")}. Default: every one of them.

  --list-dead               Print the cleanup backlog: strings already recorded as dead.
  --path <dir>              Repo root of the product. It names one repo, so name the product
                            with it. The locale file, the source roots and the built bundle
                            are all found under it.

survey-utils translate <product> [--key <key>] [--path <dir>] [--library-path <dir>]

  <product>                 ${translateProducts.join(" | ")}

  --key <key>               Azure Translator subscription key. Without it the key is read
                            from TRANSLATION_API_KEY (environment or .env); --key wins.
  --path <dir>              Repo root of the product. The product's localization folder is
                            joined onto it (library -> packages/survey-core/src/localization).
  --library-path <dir>      creator only: root of the survey-library checkout whose
                            survey-core english.ts holds the "expressionFunctions" section the
                            creator translates (library leaves that section out). Default: the
                            survey-library folder next to the creator's repo root.

survey-utils inject-docs [topic...] [--out <dir>] [--check]

  Some site topics are assembled rather than written: an <!--- @@inject: ... ---> directive
  pulls in a section of a shared Markdown file (../DocsShared/..., with {@ name @} placeholders
  set by value=name:...) or a line range of a GitHub permalink, so one shared text and the
  sample repos' real code stay the source of truth. This fills those sections with
  inject-markdown. The directives survive the rewrite, each closed by an @@inject-end marker,
  so re-running is how a topic tracks its sources. It needs the network for the permalinks.

  Every -site preset runs it too, with the default topics, after its own docs. Run it on its own
  to refresh named topics, or with --check, which the presets do not take.

  [topic...]                The topics to refresh, resolved against --out the way an entry is
                            resolved against --path: name them relative to the content repo
                            root. An absolute path is used as is; one that is not there fails.
                            Default: 'site.injectTopics' in paths.json
                            (${injectTopicPaths().join(", ")}); a default topic the checkout
                            has not got is reported and skipped.
  --out <dir>               The content repo root, resolved like the -site presets' --out:
                            against the working directory, defaulting to the
                            ${paths().site.repo} checkout next to survey-utils.
  --check                   Process in memory and write nothing; exit 1 if any topic is out of
                            date. The CI mode.

  A run is all or nothing. Any failure in any topic -- an error, a warning, a heading or a file
  that is not there, a permalink that answers 404 -- is reported and fails the run (exit 1), and
  then no topic is written, not even the ones that succeeded. A broken source never overwrites
  the last good content.

`;

interface DocArgs {
  /** The product documented: its entries, its repo and its front-matter name all follow. */
  product: string;
  /** --entry: the entries the caller named instead of the product's own. Normally empty. */
  entries: string[];
  /** Repo root the relative paths below resolve against. Default: see docRoot(). */
  path?: string;
  serializer?: string;
  md: boolean;
  json: boolean;
  jsonDefinition?: "runtime" | "ast";
  llmGuide: boolean;
  maxBytes?: number;
  split: boolean;
  withMemberLinks: boolean;
  mdOut?: string;
  sourceBaseUrl?: string;
  /** --out. Absent: the docs folder of the package the product is documented from, see docOut(). */
  out?: string;
  /** --llm-guide-out: where survey-json-authoring.md goes. Absent: 'llms', not --out. */
  guideOut?: string;
  check: boolean;
}

export class UsageError extends Error {
  /**
   * @param selfContained The message already says everything the caller needs, so the usage
   * text is not appended: it would bury the report it is supposed to support.
   */
  constructor(message: string, public readonly selfContained: boolean = false) {
    super(message);
  }
}

/** The products a run may name, listed the way the errors below list them. */
const PRODUCT_LIST = docProductNames.join(" | ");

function parseDocArgs(args: string[]): DocArgs {
  // 'library' is the default the emitters that have no product of their own fall back to; a run
  // that needs a product to be named is rejected below before this stands in for one.
  const res: DocArgs = {
    product: SERIALIZER_PRODUCT, entries: [], md: false, json: false, llmGuide: false,
    split: false, withMemberLinks: false, check: false
  };
  let named: string | undefined = undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const value = (): string => {
      const next = args[++i];
      if (next === undefined || next.indexOf("--") === 0) throw new UsageError(arg + " needs a value");
      return next;
    };
    if (arg.indexOf("--") !== 0) {
      if (!!named) {
        throw new UsageError(
          `One product at a time: '${named}' and then '${arg}'.\n`
          + "The entry files follow from the product, so there is no entry to pass either -- "
          + "use --entry <path> to document something the product's layout does not cover."
        );
      }
      if (!docProducts[arg]) {
        throw new UsageError(
          `Unknown product: '${arg}'. Pass one of: ${PRODUCT_LIST}.\n`
          + (/[\\/.]/.test(arg)
            ? "That looks like an entry file: generate-doc takes the product now and finds its "
              + "entries itself. Pass --entry " + arg + " to document it anyway."
            : ""),
          true
        );
      }
      named = arg;
      res.product = arg;
    } else if (arg === "--entry") {
      res.entries.push(value());
    } else if (arg === "--md") {
      res.md = true;
    } else if (arg === "--json") {
      res.json = true;
    } else if (arg === "--json-definition") {
      res.jsonDefinition = "runtime";
    } else if (arg.indexOf("--json-definition=") === 0) {
      const kind = arg.substring("--json-definition=".length);
      if (kind !== "runtime" && kind !== "ast") {
        throw new UsageError("--json-definition must be 'runtime' or 'ast', got '" + kind + "'");
      }
      res.jsonDefinition = kind;
    } else if (arg === "--llm-guide") {
      res.llmGuide = true;
    } else if (arg === "--split") {
      res.split = true;
    } else if (arg === "--with-member-links") {
      res.withMemberLinks = true;
    } else if (arg === "--max-bytes") {
      const bytes = parseInt(value(), 10);
      if (!(bytes > 0)) throw new UsageError("--max-bytes needs a positive number of bytes");
      res.maxBytes = bytes;
    } else if (arg === "--path") {
      res.path = value();
    } else if (arg === "--serializer") {
      res.serializer = value();
    } else if (arg === "--md-out") {
      res.mdOut = value();
    } else if (arg === "--source-base-url") {
      res.sourceBaseUrl = value();
    } else if (arg === "--out") {
      res.out = value();
    } else if (arg === "--llm-guide-out") {
      res.guideOut = value();
    } else if (arg === "--check") {
      res.check = true;
    } else {
      throw new UsageError("Unknown option: " + arg);
    }
  }
  if (!res.md && !res.json && !res.jsonDefinition && !res.llmGuide) {
    // Deliberately not inheriting doc-generator's implicit markdown-or-JSON default: a run
    // that names no emitter writes nothing, so it is a mistake, not a default. The flags are
    // the whole answer to it, so report them here instead of pointing at the usage text.
    throw new UsageError(
      "No emitter selected: generate-doc writes nothing on its own. Pass at least one of:\n\n"
      + EMITTERS + "\n\nExample: survey-utils generate-doc library --md --json",
      true
    );
  }
  // --md and --json document one product's API, so it has to be said which. The schema and the
  // guide are survey-core's whatever else runs, which is why they need no product -- and why
  // they cannot be asked of another one.
  if ((res.md || res.json) && !named) {
    throw new UsageError(
      `Which product? --md and --json document one, so name it: ${PRODUCT_LIST}.\n\n`
      + "  survey-utils generate-doc library --md --json\n\n"
      + "Its entry files follow from the name; --json-definition and --llm-guide need no product, "
      + "because both are survey-core's.",
      true
    );
  }
  if (!!named && named !== SERIALIZER_PRODUCT && (res.jsonDefinition || res.llmGuide)) {
    const asked = [res.jsonDefinition ? "--json-definition" : "", res.llmGuide ? "--llm-guide" : ""]
      .filter((flag) => !!flag).join(" and ");
    throw new UsageError(
      `${asked} cannot be generated for '${named}': the schema and the guide both come from `
      + `survey-core, so they only apply to '${SERIALIZER_PRODUCT}'.\n`
      + `Generate them on their own (no product), and document ${named} in a separate run.`
    );
  }
  if ((res.split || res.withMemberLinks) && !res.llmGuide) {
    throw new UsageError("--split and --with-member-links only apply to --llm-guide.");
  }
  if (!!res.guideOut && !res.llmGuide) {
    throw new UsageError("--llm-guide-out only applies to --llm-guide.");
  }
  return res;
}

/**
 * The bundle the Serializer metadata comes from: --serializer when the caller named one, and the
 * product's own built bundle when it did not -- the docs are generated from a root, and survey-core's
 * bundle sits at a known place under it, so there is nothing for the caller to work out.
 *
 * Null when there is no bundle to load, which stays a legitimate run: without one the docs are
 * AST/JSDoc only, and survey-creator has always generated them that way. The two emitters that
 * cannot work without it say so instead, and say where they looked.
 */
function loadDocBundle(args: DocArgs, root: string): SurveyBundle | null {
  const needed = [args.jsonDefinition === "runtime" ? "--json-definition" : "", args.llmGuide ? "--llm-guide" : ""]
    .filter((flag) => !!flag).join(" and ");
  const named = !!args.serializer;
  const bundle = named ? <string>args.serializer : docBundle(args.product, root);

  const found = !!bundle ? findBundle(bundle, root) : undefined;
  if (!!found) return loadBundle(found, root);

  // A --serializer that resolves to nothing is a typo or a missing build either way, so it is
  // reported before the emitters are, whether or not this run needed the bundle at all.
  if (named) {
    throw new UsageError(
      `--serializer: no module at ${path.resolve(root, <string>args.serializer)}\n`
      + "It names the built product bundle, e.g. --serializer ./build/survey.core -- so the product "
      + "has to be built first. Leave it out to use the product's own bundle.",
      true
    );
  }
  if (!needed) {
    // The bundle only enriches --md and --json, so a missing one is a smaller doc, not a failure --
    // but a silently smaller one would look like the generator dropping half the metadata.
    if (!!bundle) {
      console.warn(
        `warning: no bundle at ${path.resolve(root, bundle)} -- the docs will be AST/JSDoc only, `
        + "without the serializer-derived sections. Build the product, or pass --serializer <path>."
      );
    }
    return null;
  }
  throw new UsageError(
    `${needed} ${needed.indexOf("and") > 0 ? "need" : "needs"} the built bundle: the schema comes from `
    + "Serializer.generateSchema(), and the guide's question types, properties, operators and examples "
    + "all come from the same bundle.\n"
    + (!!bundle
      ? `Nothing is built at ${path.resolve(root, bundle)}: build ${docProducts[args.product].repo}, `
        + "or pass --serializer <path> to name another bundle."
      : `There is no bundle to default to under ${root}: pass --serializer <path>.`)
    + (args.jsonDefinition === "runtime"
      ? "\nUse --json-definition=ast for the AST-derived document, which needs no bundle."
      : ""),
    true
  );
}

/**
 * The presets: `generate-doc <product>-build` and `generate-doc <product>-site`, for the Form
 * Library, Survey Creator, the PDF Generator and the Dashboard. Each is a named bundle of emitters
 * -- a release step names the preset instead of spelling out the flags, so the set of artifacts a
 * build or a site publish produces lives here, in one place, rather than in a script that could
 * drift from it.
 *
 * Library diverges from the rest because only survey-core has a built bundle: Creator, the PDF
 * Generator and the Dashboard are documented AST/JSDoc only, so the schema and the LLM guide --
 * both generated from survey-core's Serializer -- have no place in their presets. Their -build
 * presets have nothing to ship and do nothing; their -site presets emit only classes.json,
 * pmes.json and the Markdown API reference. Every -site preset then refreshes the content repo's
 * @@inject topics: see runPreset.
 */
const PRESETS = [
  "library-build", "library-site", "creator-build", "creator-site", "pdf-build", "pdf-site",
  "analytics-build", "analytics-site"
] as const;
export type Preset = (typeof PRESETS)[number];

function isPreset(name: string): name is Preset {
  return (PRESETS as readonly string[]).indexOf(name) >= 0;
}

/** A preset's product and mode, split from its name: 'creator-site' -> ['creator', 'site']. */
function presetParts(preset: Preset): { product: string; mode: "build" | "site" } {
  const dash = preset.indexOf("-");
  return { product: preset.substring(0, dash), mode: preset.substring(dash + 1) as "build" | "site" };
}

export interface PresetArgs {
  path?: string;
  out?: string;
}

/**
 * A preset takes only --path and --out; every other token is ignored, as documented. The set of
 * artifacts is fixed by the preset, so there is nothing else for the caller to select, and a
 * stray flag left over from a full generate-doc invocation is silently harmless rather than fatal.
 */
function parsePresetArgs(args: string[]): PresetArgs {
  const res: PresetArgs = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--path" || arg === "--out") {
      const next = args[++i];
      if (next === undefined || next.indexOf("--") === 0) throw new UsageError(arg + " needs a value");
      if (arg === "--path") res.path = next;
      else res.out = next;
    }
    // Everything else is ignored on purpose: the preset decides the emitters.
  }
  return res;
}

/**
 * inject-docs takes topics, --out and --check, nothing else. Unlike a preset it does not ignore a
 * stray flag: every topic it is given is a file it may write, so a token it does not understand
 * is reported rather than guessed at.
 */
export function parseInjectDocsArgs(args: string[]): InjectDocsOptions {
  const res: InjectDocsOptions = { topics: [], check: false };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--out") {
      const next = args[++i];
      if (next === undefined || next.indexOf("--") === 0) throw new UsageError(arg + " needs a value");
      res.out = next;
    } else if (arg === "--check") {
      res.check = true;
    } else if (arg.indexOf("-") === 0) {
      throw new UsageError("Unknown option: " + arg);
    } else {
      res.topics.push(arg);
    }
  }
  return res;
}

/** survey-utils' own static/llms.txt, shipped in the package beside dist/. */
function staticLlmsTxt(): string {
  return fs.readFileSync(path.join(__dirname, "..", "static", "llms.txt"), "utf8");
}

/**
 * Where a preset writes.
 *
 * The two modes mean different things by `--out`, because they publish to different places.
 * **-build** writes inside the product -- `--out ./packages/survey-core/build` is survey-core's
 * own build step -- so it keeps the rule every other generate-doc run has: a path resolved
 * against `--path`, defaulting to the package's docs folder.
 *
 * **-site** writes into the content repo, so `--out` is that repo's root, resolved like `--path`
 * and defaulting to the sibling checkout. The product's own folder inside it -- DocsLibrary,
 * DocsEditor -- is the preset's to know: it is named after the site rather than after the
 * product, so spelling it out at the command line only put the site's naming into every pipeline
 * that publishes to it, and made `--out` mean the repo in one command and a folder inside it in
 * the next.
 */
function presetOut(
  product: string, mode: "build" | "site", args: PresetArgs, root: string
): { out: string; content?: string } {
  if (mode === "build") {
    return { out: path.resolve(root, !!args.out ? args.out : docOut(product, root)) };
  }
  // The content root is kept alongside the product's folder in it: the docs go in DocsLibrary,
  // but the topics the preset also fills -- token tables, @@inject sections -- are siblings of
  // it, not inside it.
  const content = siteRoot(args.out);
  return { out: path.join(content, siteDocsDir(product)), content: content };
}

/**
 * Run a preset. Resolves to the exit code.
 *
 * Every -site preset ends by refreshing the @@inject topics of the content repo it wrote to --
 * paths.json's 'site.injectTopics', the way inject-docs does with no topics named -- so a site
 * publish cannot forget them. They are refreshed in the same content root as the product's docs,
 * and only once those succeeded: a failed product step is rerun anyway, and the rerun refreshes
 * them. A failed refresh fails the preset, but the product's docs are already written; the
 * refresh itself is all or nothing and writes no topic.
 */
export async function runPreset(preset: Preset, args: PresetArgs): Promise<number> {
  const { product, mode } = presetParts(preset);
  const root = docRoot(product, args.path);
  const { out, content } = presetOut(product, mode, args, root);
  const entries = docEntries(product, root);
  const docProduct = docProducts[product].docProduct;
  console.log(
    `${preset}: ${entries.map((entry) => path.relative(root, entry)).join(", ")} (under ${root}, out ${out})`
  );

  const code = product === SERIALIZER_PRODUCT
    ? runLibraryPreset(mode, args, root, entries, out, docProduct, content)
    : runBundlelessPreset(preset, mode, entries, out, docProduct, root);
  if (code !== 0 || mode !== "site") return code;
  console.log(`${preset}: refreshing the @@inject topics (site.injectTopics in ${PATHS_FILE})`);
  return runInjectDocs({ topics: [], out: content });
}

/**
 * The Form Library presets. Both emit the schema and the LLM guide -- both generated from
 * survey-core's built bundle, so it is required here, and loadDocBundle reports where it looked
 * when there is nothing built. build then copies survey-utils' static llms.txt; site adds
 * classes.json, pmes.json and the Markdown API reference.
 */
function runLibraryPreset(
  mode: "build" | "site", args: PresetArgs, root: string, entries: string[], out: string,
  docProduct: string, content?: string
): number {
  const bundle = loadDocBundle(
    { ...emptyDocArgs(), product: SERIALIZER_PRODUCT, path: args.path, jsonDefinition: "runtime", llmGuide: true },
    root
  );
  if (!bundle) return 1; // loadDocBundle throws when a needed bundle is missing; guard for the type.
  const serializer = bundle.Serializer;
  setJsonObj(serializer);
  const model = buildModel(entries, { target: ts.ScriptTarget.ES5, module: ts.ModuleKind.CommonJS }, root);
  if (!model) return 1;

  const files: FileMap = {};

  // surveyjs_definition.json in the out root -- both presets.
  files[path.join(resolveDir(out), "surveyjs_definition.json")] = buildJSONDefinitionRuntime(serializer);

  // survey-json-authoring.md in <out>/llms -- both presets. buildLLMGuide also emits llms.txt into
  // outputDir, but the presets manage llms.txt themselves (build copies the static one, site omits
  // it), so only the guide file is kept.
  const guide = buildLLMGuide(model, <any>bundle, {
    outputDir: out,
    guideOutputDir: path.join(out, llmGuideDir()),
    fileNames: entries,
    product: docProduct
  });
  Object.keys(guide.files).forEach((file) => {
    if (path.basename(file) === "llms.txt") return;
    files[file] = guide.files[file];
  });
  console.log(
    `LLM guide: ${(guide.bytes / 1024).toFixed(1)} KB, ~${guide.approxTokens} tokens; `
    + `${guide.facts.documented} documented properties, ${guide.facts.undocumented} without JSDoc.`
  );
  guide.warnings.forEach((warning) => console.warn("warning: " + warning));

  if (mode === "build") {
    // llms.txt in the out root, copied from survey-utils' own static file.
    files[path.join(resolveDir(out), "llms.txt")] = staticLlmsTxt();
  } else {
    // library-site: classes.json + pmes.json in the out root, and the Markdown API reference.
    Object.assign(files, buildDocModelJSON(model, out));
    Object.assign(files, buildMDFiles(model.classes, model.pmes, {
      product: docProduct,
      fileNames: entries,
      outputDir: path.join(out, apiReferenceDir())
    }));
  }

  const written = writeFiles(files);
  console.log(`${written.length} file(s) written.`);

  // The token tables are the rest of the same publish: the API reference, the schema and the
  // guide come from this survey-core build, and the token list comes from the theme in it. They
  // are filled here rather than by a second command so that the two cannot be run against
  // different checkouts, and so that one cannot be forgotten. The topics sit beside the docs
  // folder in the content repo, not inside it, which is why the content root is passed down.
  if (mode === "site" && !!content) return fillTokenTables({ path: args.path, out: content });
  return 0;
}

/**
 * The presets for a product without a built bundle -- Survey Creator and the PDF Generator. With
 * no bundle there is no schema and no LLM guide to emit; the docs are AST/JSDoc only. The -build
 * preset has nothing to ship and does nothing; the -site preset emits classes.json and pmes.json
 * in the out root and the Markdown API reference in <out>/api-reference.
 */
function runBundlelessPreset(
  preset: Preset, mode: "build" | "site", entries: string[], out: string, docProduct: string,
  root: string
): number {
  if (mode === "build") {
    console.log(`${preset}: nothing to build.`);
    return 0;
  }

  const model = buildModel(entries, {
    target: ts.ScriptTarget.ES5, module: ts.ModuleKind.CommonJS,
    ...docPaths(presetParts(preset).product, root)
  }, root);
  if (!model) return 1;

  const files: FileMap = {};
  Object.assign(files, buildDocModelJSON(model, out));
  Object.assign(files, buildMDFiles(model.classes, model.pmes, {
    product: docProduct,
    fileNames: entries,
    outputDir: path.join(out, apiReferenceDir())
  }));

  const written = writeFiles(files);
  console.log(`${written.length} file(s) written.`);
  return 0;
}

/** The DocArgs defaults, so a preset can hand loadDocBundle a well-formed value. */
function emptyDocArgs(): DocArgs {
  return {
    product: SERIALIZER_PRODUCT, entries: [], md: false, json: false, llmGuide: false,
    split: false, withMemberLinks: false, check: false
  };
}

function generateDoc(args: DocArgs): number {
  // The product's repo: --path, the working directory when the entries are already under it,
  // or the sibling checkout. Every relative path the caller passed resolves against it.
  const root = docRoot(args.product, args.path);
  const at = (target: string): string => path.resolve(root, target);

  // The product's own entries, unless the caller named others. Either way they are checked here,
  // before the serializer bundle is loaded, so a run that gets both wrong blames the entry.
  const entries = args.entries.length > 0
    ? args.entries.map((entry) => requireEntryFile(entry, root))
    : docEntries(args.product, root);
  console.log(
    `${args.product}: ${entries.map((entry) => path.relative(root, entry)).join(", ")} (under ${root})`
  );

  // Without --out the docs go to the package they document -- packages/survey-core/docs whether
  // the run started at the repo root or in the package itself, so both write the same folder.
  const out = at(!!args.out ? args.out : docOut(args.product, root));
  const mdOut = !!args.mdOut ? at(args.mdOut) : path.join(out, apiReferenceDir());

  const bundle = loadDocBundle(args, root);
  const serializer = bundle ? bundle.Serializer : null;
  const files: FileMap = {};
  // The front matter and the documentation URLs want the product's public name, not its key --
  // 'library' is "Form Library". The table holds both, so nothing is guessed off the entry path.
  const docProduct = docProducts[args.product].docProduct;

  const needsModel = args.md || args.json || args.jsonDefinition === "ast" || args.llmGuide;
  if (needsModel) {
    if (!!serializer) setJsonObj(serializer);
    const model = buildModel(entries, {
      target: ts.ScriptTarget.ES5, module: ts.ModuleKind.CommonJS, ...docPaths(args.product, root)
    }, root);
    if (!model) return 1;
    if (args.json) Object.assign(files, buildDocModelJSON(model, out));
    if (args.md) {
      Object.assign(files, buildMDFiles(model.classes, model.pmes, {
        product: docProduct,
        fileNames: entries,
        outputDir: mdOut,
        sourceBaseUrl: args.sourceBaseUrl
      }));
    }
    if (args.jsonDefinition === "ast") Object.assign(files, buildJSONDefinitionAST(model, out));
    if (args.llmGuide) {
      const guide = buildLLMGuide(model, <any>bundle, {
        outputDir: out,
        guideOutputDir: at(!!args.guideOut ? args.guideOut : llmGuideDir()),
        fileNames: entries,
        product: docProduct,
        sourceBaseUrl: args.sourceBaseUrl,
        maxBytes: args.maxBytes,
        split: args.split,
        withMemberLinks: args.withMemberLinks
      });
      Object.assign(files, guide.files);
      console.log(
        `LLM guide: ${(guide.bytes / 1024).toFixed(1)} KB, ~${guide.approxTokens} tokens; `
        + `${guide.facts.documented} documented properties, ${guide.facts.undocumented} without JSDoc.`
      );
      guide.warnings.forEach((warning) => console.warn("warning: " + warning));
    }
  }
  if (args.jsonDefinition === "runtime") {
    files[path.join(resolveDir(out), "surveyjs_definition.json")] =
      buildJSONDefinitionRuntime(serializer);
  }

  if (args.check) {
    const changed = diffFiles(files);
    console.log(`${Object.keys(files).length} file(s) generated, ${changed.length} differ from disk.`);
    changed.forEach((file) => console.error("differs: " + file));
    return changed.length > 0 ? 1 : 0;
  }
  const written = writeFiles(files);
  console.log(`${written.length} file(s) written.`);
  return 0;
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const command = argv[0];
  if (!command || command === "help" || command === "--help" || command === "-h") {
    console.log(USAGE);
    process.exit(command ? 0 : 2);
  }
  try {
    if (command === "generate-doc") {
      const rest = argv.slice(1);
      if (isPreset(rest[0])) {
        // Awaited before exiting: a -site preset ends by fetching the @@inject permalinks.
        process.exit(await runPreset(rest[0], parsePresetArgs(rest.slice(1))));
      }
      process.exit(generateDoc(parseDocArgs(rest)));
    }
    if (command === "check-strings") {
      process.exit(runCheckUnusedStrings(argv.slice(1)));
    }
    if (command === "translate") {
      // No process.exit on success: the translation requests are still in flight, and
      // exiting would kill them. Node ends the process once the event loop drains.
      const code = runTranslate(argv.slice(1));
      if (code !== 0) process.exit(code);
      return;
    }
    if (command === "inject-docs") {
      // Awaited before exiting: the permalinks are fetched over the network, and exiting with
      // the requests in flight would kill them. A rejection lands in the catch below.
      process.exit(await runInjectDocs(parseInjectDocsArgs(argv.slice(1))));
    }
    throw new UsageError("Unknown command: " + command);
  } catch (error) {
    // A path that is not there -- a --path, an entry file -- is the caller's mistake, and the
    // message names it: report it like a usage error, without the usage text or a stack.
    if (error instanceof PathError) {
      console.error(error.message);
      process.exit(2);
    }
    const usage = error instanceof UsageError || error instanceof TranslateUsageError;
    console.error(usage ? String(error.message) : String(error instanceof Error ? error.stack : error));
    // A self-contained usage error listed what the caller has to choose from: appending the
    // whole usage text below it would only push that list off the screen.
    const selfContained = error instanceof UsageError && error.selfContained;
    if (usage && !selfContained) console.error("\n" + USAGE);
    process.exit(usage ? 2 : 1);
  }
}

// Only when run as the bin: the tests import the argument parsers from here.
if (require.main === module) main();
