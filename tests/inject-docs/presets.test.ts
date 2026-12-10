import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { runPreset } from "../../src/cli";
import { loadInjectMarkdown } from "../../src/inject-docs/load";
import { injectTopicPaths, siteDocsDir } from "../../src/site-paths";

// The same stand-in as inject-docs.test.ts: ts-jest cannot load the ESM-only library.
jest.mock("../../src/inject-docs/load", () => ({ loadInjectMarkdown: jest.fn() }));

const ORIGINAL = "# Topic\n\n<!--- @@inject: ../DocsShared/common.md#heading=Run Forms --->\n";
const REFRESHED = ORIGINAL + "\n## Run Forms\n\nShared text.\n";

/** The topic whose refresh fails, by file name; none when undefined. */
let failing: string | undefined;
const injectMarkdown = jest.fn(async (document: { file: string; content: string }, _options: any) => {
  const failed = path.basename(document.file) === failing;
  return {
    document: { file: document.file, content: failed ? document.content : REFRESHED },
    updated: !failed,
    errors: [],
    warnings: failed ? [{ message: "Failed to read \"DocsShared/missing.md\"" }] : []
  };
});
(loadInjectMarkdown as jest.Mock).mockResolvedValue({ injectMarkdown });

let tmp: string;
let product: string;
let content: string;

function write(file: string, text: string): string {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
}

/** The Dashboard's layout as doc-products knows it: its package.json and src/index.ts. */
function analyticsRepo(dir: string): string {
  write(path.join(dir, "package.json"), JSON.stringify({ name: "survey-analytics" }));
  // The class sits behind a re-export: the model build visits an entry file twice.
  write(path.join(dir, "src", "index.ts"), "export * from \"./model\";\n");
  write(path.join(dir, "src", "model.ts"), [
    "/**",
    " * A visualizer.",
    " */",
    "export class Visualizer {",
    "  /**",
    "   * The title.",
    "   */",
    "  public title: string = \"\";",
    "}",
    ""
  ].join("\n"));
  return dir;
}

function topics(): string[] {
  return injectTopicPaths().map((topic) => write(path.join(content, topic), ORIGINAL));
}

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "presets-"));
  product = analyticsRepo(path.join(tmp, "survey-analytics"));
  content = path.join(tmp, "surveyjs-site-data");
  fs.mkdirSync(content);
  failing = undefined;
  injectMarkdown.mockClear();
  const quiet = () => undefined;
  jest.spyOn(console, "log").mockImplementation(quiet);
  jest.spyOn(console, "warn").mockImplementation(quiet);
  jest.spyOn(console, "error").mockImplementation(quiet);
});

afterEach(() => {
  jest.restoreAllMocks();
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe("-site presets refresh the @@inject topics", () => {
  test("after the product's docs, every default topic is refreshed in the same content repo", async () => {
    const files = topics();
    expect(await runPreset("analytics-site", { path: product, out: content })).toBe(0);
    expect(fs.existsSync(path.join(content, siteDocsDir("analytics"), "classes.json"))).toBe(true);
    expect(injectMarkdown.mock.calls.map((call) => call[0].file)).toEqual(files);
    files.forEach((file) => expect(fs.readFileSync(file, "utf8")).toEqual(REFRESHED));
  });

  test("a failed refresh fails the preset, keeps the product's docs and writes no topic", async () => {
    const files = topics();
    failing = path.basename(files[0]);
    expect(await runPreset("analytics-site", { path: product, out: content })).toBe(1);
    expect(fs.existsSync(path.join(content, siteDocsDir("analytics"), "classes.json"))).toBe(true);
    files.forEach((file) => expect(fs.readFileSync(file, "utf8")).toEqual(ORIGINAL));
  });

  test("a -build preset leaves the topics alone", async () => {
    topics();
    expect(await runPreset("analytics-build", { path: product, out: content })).toBe(0);
    expect(injectMarkdown).not.toHaveBeenCalled();
  });
});
