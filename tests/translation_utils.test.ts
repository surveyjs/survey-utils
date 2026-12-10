import { ICommentInfo, IStringToTranslate, LocalizationUtils, setTranslationKey } from "../src/localization-utils";
import { test, expect, jest, describe, afterEach, afterAll } from '@jest/globals';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { dirname, join, resolve } from "path";
import { EnglishSourceError, getEnglishSource, translateFiles } from "../src/index";
import { getTranslateOptions, libraryRootForCreator, parseArgs, runTranslate, TranslateUsageError } from "../src/translate";

// .env holds the real Azure key and localization-utils loads it at import. translateFiles()
// creates its own LocalizationUtils, so only a prototype spy keeps every test off the network.
const translateStringsSpy = jest.spyOn(LocalizationUtils.prototype, "translateStrings")
  .mockImplementation(() => { throw new Error("network"); });

test("Check page adorner css on drag over", (): any => {
    const utils = new LocalizationUtils();
    const str1 = `export var loc = {
    // top comment
  "name": "test",
  "description": "A test localization file" // right comment
};`;
   expect(utils.readJsonComments(str1)).toEqual([
       { key: "name", comment: "top comment", position: "top" },
       { key: "description", comment: "right comment", position: "right" }
   ]);
   const str2 = `export var loc = {
  "name": "test",
  "a": {
    // nested comment
    "b": "c", // right comment
    "d": "e"
  }
 };`;
 expect(utils.readJsonComments(str2)).toEqual([
      { key: "a.b", comment: "nested comment", position: "top" },
      { key: "a.b", comment: "right comment", position: "right" }
   ]);
    const str3 = `export var loc = {
  // top comment
  c: "d",
    a: {
    // top comment
    // right comment
    }
  };`;
  expect(utils.readJsonComments(str3)).toEqual([
      { key: "c", comment: "top comment", position: "top" }]);

});
test("generate json vs comments", (): any => {
  const json1 = {
    a: "a",
    "true": "b",
    "false": "c"
  };
  expect(new LocalizationUtils().generateJsonText(json1, [])).toBe(`{
  a: "a",
  "true": "b",
  "false": "c"
}`);
const json2 = {
  a: "a",
  b: "b",
  c: "c"
};
const comments: any = [
  { key: "a", comment: "comment a", position: "top" },
  { key: "b", comment: "comment b", position: "right" }
];
expect(new LocalizationUtils().generateJsonText(json2, comments)).toBe(`{
  // comment a
  a: "a",
  b: "b", // comment b
  c: "c"
}`);
});
test("get strings needed for translation", (): any => {
  const englishJSON = {
    a: "aa",
    b: "bb",
    license: "license information",
    license2: "license information2",
    c: {
      d: "dd",
      e: "ee",
      f: {
        g: "gg",
        h: "hh",
        i: "ii"
      },
      k: "hh",
      m: "mm",
      twoLines: "two lines\nsecond line"
    }
  };
  const translationText = `
export var loc = {
  "a": "a1",
  "c": {
    // [Auto-translated] "dd"
    "d": "d1",
    // [Auto-translated] "eee"
    "e": "e1",
    "f": {
      // "gg"
      "g": "g1",
      //  "ii"
      "i": "i1"
    },
    // [Auto-translated] "mm"
    m: "mm1",
    // "two lines\\nsecond line"
    twoLines: "some text\\nsecond line"
  }
};`;
  const utils = new LocalizationUtils();
  const stringsToTranslate = utils.getStringsToTranslate(translationText, englishJSON);
  expect(stringsToTranslate.length).toBe(3);
  expect(stringsToTranslate[0].text).toBe("bb");
  expect(stringsToTranslate[0].keys).toEqual(["b"]);
  expect(stringsToTranslate[1].text).toBe("ee");
  expect(stringsToTranslate[1].keys).toEqual(["c.e"]);
  expect(stringsToTranslate[2].text).toBe("hh");
  expect(stringsToTranslate[2].keys).toEqual(["c.f.h", "c.k"]);
});
test("generate new json after translation", (): any => {
  const englishJSON = {
    a: "aa",
    b: "bb",
    c: {
      d: "dd",
      e: "ee",
      f: {
        g: "gg",
        h: "hh",
        i: "ii"
      },
      k: "hh",
      m: "mm"
    }
  };
  const translationText = `
export var loc = {
  "a": "a1",
  "c": {
    "f": {
      // "gg"
      "g": "g1",
      // "ii"
      "i": "i1"
    },
    // [Auto-translated] "eee"
    "e": "e1",
    // [Auto-translated] "dd"
    "d": "d1",
    // [Auto-translated] "mm"
    m: "mm1"
  }
};`;
  const utils = new LocalizationUtils();
  const stringsToTranslate: Array<IStringToTranslate> = [  { text: "bb", keys: ["b"], translation: "bb-2" },
  { text: "ee", keys: ["c.e"], translation: "ee-2" },
  { text: "hh", keys: ["c.f.h", "c.k"], translation: "hh-2" }
];
  const englishComments: Array<ICommentInfo> = [
    { key: "a", comment: "english: aa", position: "top" },
    { key: "a", comment: "english: aa-a", position: "right" },
    { key: "b", comment: "english: bb", position: "top" },
    { key: "b", comment: "english: bb-b", position: "right" },
    { key: "c.f.i", comment: "english: ii", position: "right" },
    { key: "c.e", comment: "eee", position: "top" }
  ];
  const res = utils.getJsonWithTranslation(translationText, englishJSON, stringsToTranslate, englishComments);
  expect(res).toEqual(`{
  // english: aa
  a: "a1", // english: aa-a
  // [Auto-translated] "bb"
  b: "bb-2", // english: bb-b
  c: {
    // [Auto-translated] "dd"
    d: "d1",
    // [Auto-translated] "ee"
    e: "ee-2",
    f: {
      // "gg"
      g: "g1",
      // [Auto-translated] "hh"
      h: "hh-2",
      // "ii"
      i: "i1" // english: ii
    },
    // [Auto-translated] "hh"
    k: "hh-2",
    // [Auto-translated] "mm"
    m: "mm1"
  }
}`);
});
test("Run the full translation process", (): any => {
  const englishJSON = {
    a: "aa",
    b: "bb",
    dd: "ddd",
    c: {
      d: "dd",
      e: "ee",
      f: {
        g: "gg",
        h: "hh",
        i: "ii"
      },
      k: "hh",
      m: "mm"
    }
  };
  const translationText = `
export var loc = {
  "a": "a1",
  "dd": "ddd-ee",
  "c": {
    "f": {
      // "gg"
      "g": "g1",
      // "ii"
      "i": "i1"
    },
    // [Auto-translated] "eee"
    "e": "e1",
    // [Auto-translated] "dd"
    "d": "d1",
    // [Auto-translated] "mm"
    m: "mm1"
  }
};
setupLocale({ localeCode: "de", strings: loc });
`;
  const englishComments: Array<ICommentInfo> = [
    { key: "a", comment: "english: aa", position: "top" },
    { key: "a", comment: "english: aa-a", position: "right" },
    { key: "b", comment: "english: bb", position: "top" },
    { key: "b", comment: "english: bb-b", position: "right" },
    { key: "c.f.i", comment: "english: ii", position: "right" },
    { key: "c.e", comment: "eee", position: "top" }
  ];
  const utils = new LocalizationUtils();
  utils.translateStrings = (locale: string, stringsToTranslate: IStringToTranslate[], onComplete: () => void) => {
    stringsToTranslate.forEach(item => {
      item.translation = item.text + "-"+ locale;
    });
    onComplete();
  };
  let res = "";
  utils.translateText(translationText, englishJSON, (newText: string) => {
    res = newText;
  }, "test.ts", englishComments);

  expect(res).toEqual(`
export var loc = {
  // english: aa
  a: "a1", // english: aa-a
  // [Auto-translated] "bb"
  b: "bb-de", // english: bb-b
  // "ddd"
  dd: "ddd-ee",
  c: {
    // [Auto-translated] "dd"
    d: "d1",
    // [Auto-translated] "ee"
    e: "ee-de",
    f: {
      // "gg"
      g: "g1",
      // [Auto-translated] "hh"
      h: "hh-de",
      // "ii"
      i: "i1" // english: ii
    },
    // [Auto-translated] "hh"
    k: "hh-de",
    // [Auto-translated] "mm"
    m: "mm1"
  }
};
setupLocale({ localeCode: "de", strings: loc });
`);
});
test("Create new nested object", (): any => {
  const englishJSON = {
    c: {
      f: {
        g: "gg",
      },
      m: "mm"
    }
  };
  const translationText = `
export var loc = {
  "c": {
    // [Auto-translated] "mm"
    m: "mm1"
  }
};
setupLocale({ localeCode: "de", strings: loc });
`;
  const englishComments: Array<ICommentInfo> = [];
  const utils = new LocalizationUtils();
  utils.translateStrings = (locale: string, stringsToTranslate: IStringToTranslate[], onComplete: () => void) => {
    stringsToTranslate.forEach(item => {
      item.translation = item.text + "-"+ locale;
    });
    onComplete();
  };
  let res = "";
  utils.translateText(translationText, englishJSON, (newText: string) => {
    res = newText;
  }, "test.ts", englishComments);

  expect(res).toEqual(`
export var loc = {
  c: {
    f: {
      // [Auto-translated] "gg"
      g: "gg-de"
    },
    // [Auto-translated] "mm"
    m: "mm1"
  }
};
setupLocale({ localeCode: "de", strings: loc });
`);
});
test("Remove a string in english", (): any => {
  const englishJSON = {
    c: {
      f: {
        g: "gg"
      },
      m: "mm"
    }
  };
  const translationText = `
export var loc = {
  c: {
    f: {
      // [Auto-translated] "gg"
      g: "gg-de",
      // [Auto-translated] "hh"
      h: "hh-de"
    },
    // [Auto-translated] "mm"
    m: "mm1"
  }
};
setupLocale({ localeCode: "de", strings: loc });
`;
  const utils = new LocalizationUtils();
  const res = utils.updateTranslatedText(translationText, englishJSON);

  expect(res).toEqual(`
export var loc = {
  c: {
    f: {
      // [Auto-translated] "gg"
      g: "gg-de"
    },
    // [Auto-translated] "mm"
    m: "mm1"
  }
};
setupLocale({ localeCode: "de", strings: loc });
`);
});
test("Translate key with English value and no auto-generated comment", (): any => {
  const englishJSON = {
    a: "aa",
    fileSizeUnits: "Bytes, KB, MB, GB, TB",
    b: "bb"
  };
  // Case 1: Key exists in translation with English value and no comment
  const translationText1 = `
export var loc = {
  a: "a1",
  fileSizeUnits: "Bytes, KB, MB, GB, TB",
  b: "b1"
};
setupLocale({ localeCode: "de", strings: loc });
`;
  const utils = new LocalizationUtils();
  const strings1 = utils.getStringsToTranslate(translationText1, englishJSON);
  expect(strings1.length).toBe(1);
  expect(strings1[0].text).toBe("Bytes, KB, MB, GB, TB");
  expect(strings1[0].keys).toEqual(["fileSizeUnits"]);

  // Case 2: Key exists with English value and English reference comment (from previous tool run)
  const translationText2 = `
export var loc = {
  a: "a1",
  // "Bytes, KB, MB, GB, TB"
  fileSizeUnits: "Bytes, KB, MB, GB, TB",
  b: "b1"
};
setupLocale({ localeCode: "de", strings: loc });
`;
  const strings2 = utils.getStringsToTranslate(translationText2, englishJSON);
  expect(strings2.length).toBe(1);
  expect(strings2[0].text).toBe("Bytes, KB, MB, GB, TB");

  // Case 3: Key exists with English value and auto-generated comment => should be skipped (up-to-date)
  const translationText3 = `
export var loc = {
  a: "a1",
  // [Auto-translated] "Bytes, KB, MB, GB, TB"
  fileSizeUnits: "Bytes, KB, MB, GB, TB",
  b: "b1"
};
setupLocale({ localeCode: "de", strings: loc });
`;
  const strings3 = utils.getStringsToTranslate(translationText3, englishJSON);
  expect(strings3.length).toBe(0);

  // Case 4: Key exists with a different (translated) value and no comment => should be skipped
  const translationText4 = `
export var loc = {
  a: "a1",
  fileSizeUnits: "Oktette, KB, MB, GB, TB",
  b: "b1"
};
setupLocale({ localeCode: "de", strings: loc });
`;
  const strings4 = utils.getStringsToTranslate(translationText4, englishJSON);
  expect(strings4.length).toBe(0);
});

test("[Do not translate] marker: marked keys are never queued for machine translation", (): any => {
  const englishJSON = {
    a: "aa",
    b: "bb",
    maskPlaceholderDay: "d",
    maskPlaceholderMonth: "m",
    maskPlaceholderMinute: "M"
  };
  const englishComments: Array<ICommentInfo> = [
    { key: "maskPlaceholderDay", comment: "[Do not translate]", position: "right" },
    { key: "maskPlaceholderMonth", comment: "[Do not translate]", position: "top" },
    { key: "maskPlaceholderMinute", comment: "[Do not translate] localized manually per locale", position: "right" }
  ];
  // maskPlaceholderDay holds a manual value; maskPlaceholderMonth and maskPlaceholderMinute are
  // absent and would be queued without the marker, like the unmarked "b" is
  const translationText = `
export var loc = {
  "a": "a1",
  maskPlaceholderDay: "T"
};`;
  const utils = new LocalizationUtils();
  const stringsToTranslate = utils.getStringsToTranslate(translationText, englishJSON, englishComments);
  expect(stringsToTranslate.length).toBe(1);
  expect(stringsToTranslate[0].text).toBe("bb");
  expect(stringsToTranslate[0].keys).toEqual(["b"]);
});

test("[Do not translate] marker: manual values survive and the marker is not copied into translated files", (): any => {
  const englishJSON = {
    a: "aa",
    b: "bb",
    maskPlaceholderDay: "d",
    maskPlaceholderMonth: "m"
  };
  const englishComments: Array<ICommentInfo> = [
    { key: "a", comment: "english: aa", position: "top" },
    { key: "maskPlaceholderDay", comment: "[Do not translate]", position: "right" },
    { key: "maskPlaceholderMonth", comment: "[Do not translate]", position: "right" }
  ];
  const translationText = `
export var loc = {
  "a": "a1",
  maskPlaceholderDay: "T"
};`;
  const stringsToTranslate: Array<IStringToTranslate> = [
    { text: "bb", keys: ["b"], translation: "bb-2" }
  ];
  const utils = new LocalizationUtils();
  const res = utils.getJsonWithTranslation(translationText, englishJSON, stringsToTranslate, englishComments);
  // the manual "T" is untouched, the marker did not propagate: maskPlaceholderDay gets the
  // standard english-original annotation instead of the [Do not translate] comment
  expect(res).toEqual(`{
  // english: aa
  a: "a1",
  // [Auto-translated] "bb"
  b: "bb-2",
  // "d"
  maskPlaceholderDay: "T"
}`);
});
test("English source comment escapes line breaks and quotes of a manually translated value", (): any => {
  const englishJSON = {
    multiline: "Format:\n\nid|option",
    quoted: "Value \"{0}\""
  };
  const translationText = `
export var loc = {
  multiline: "Formatua:\\n\\nid|aukera",
  quoted: "\\"{0}\\" balioa"
};`;
  const utils = new LocalizationUtils();
  const res = utils.getJsonWithTranslation(translationText, englishJSON, [], []);
  expect(res).toEqual(`{
  // "Format:\\n\\nid|option"
  multiline: "Formatua:\\n\\nid|aukera",
  // "Value \\"{0}\\""
  quoted: "\\"{0}\\" balioa"
}`);
  // each comment stays on one line and reads back as the English original
  const comments = utils.readJsonComments("export var loc = " + res + ";");
  expect(comments.map(c => [c.key, JSON.parse(c.comment)])).toEqual([["multiline", englishJSON.multiline], ["quoted", englishJSON.quoted]]);
});
test("Read comments from json with arrays", (): any => {
  const utils = new LocalizationUtils();
  const str1 = `export var loc = {
  // top comment
  defaultJson: {
    choices: [{ value: "item1", text: "Article 1" }, { value: "item2", text: "Article 2" }, { value: "item3", text: "Article 3" }],
    columns: [{ value: "column1", text: "Colonne 1" }, { value: "column2", text: "Colonne 2" }, { value: "column3", text: "Colonne 3" }],
    rows: [{ value: "row1", text: "Ligne 1" }, { value: "row2", text: "Ligne 2" }],
    matrixColumns: [{ name: "column1", title: "Colonne 1" }, { name: "column2", title: "Colonne 2" }, { name: "column3", title: "Colonne 3" }]
  },
  a: "b" // right comment
};`;
  expect(utils.readJsonComments(str1)).toEqual([
    { key: "defaultJson", comment: "top comment", position: "top" },
    { key: "a", comment: "right comment", position: "right" }
  ]);
  expect(utils.getJson(str1).defaultJson.rows).toEqual([{ value: "row1", text: "Ligne 1" }, { value: "row2", text: "Ligne 2" }]);
  const str2 = `export var loc = {
  list: [
    // first
    "one", // one right
    {
      // nested
      text: "two"
    },
    [1, true, null]
  ],
  b: "c"
};`;
  expect(utils.readJsonComments(str2)).toEqual([
    { key: "list.0", comment: "first", position: "top" },
    { key: "list.0", comment: "one right", position: "right" },
    { key: "list.1.text", comment: "nested", position: "top" }
  ]);
});
test("generate json with arrays", (): any => {
  const json = {
    choices: [{ value: "item1", text: "Item 1" }, { value: "item2", text: "Item 2" }],
    list: ["a", "b"],
    empty: []
  };
  const utils = new LocalizationUtils();
  expect(utils.generateJsonText(json, [])).toBe(`{
  choices: [{ value: "item1", text: "Item 1" }, { value: "item2", text: "Item 2" }],
  list: ["a", "b"],
  empty: []
}`);
  const comments: any = [
    { key: "choices.1.text", comment: "comment text", position: "top" },
    { key: "list.0", comment: "comment a", position: "right" }
  ];
  expect(utils.generateJsonText(json, comments)).toBe(`{
  choices: [
    { value: "item1", text: "Item 1" },
    {
      value: "item2",
      // comment text
      text: "Item 2"
    }
  ],
  list: [
    "a", // comment a
    "b"
  ],
  empty: []
}`);
});
test("Translate json with arrays, do not translate value and name", (): any => {
  const englishJSON = {
    a: "aa",
    defaultJson: {
      choices: [{ value: "item1", text: "Item 1" }, { value: "item2", text: "Item 2" }],
      matrixColumns: [{ name: "column1", title: "Column 1" }]
    }
  };
  const translationText = `
export var loc = {
  a: "a1",
  defaultJson: {
    choices: [{ value: "item1", text: "Article 1" }]
  }
};
setupLocale({ localeCode: "fr", strings: loc });
`;
  const utils = new LocalizationUtils();
  const stringsToTranslate = utils.getStringsToTranslate(translationText, englishJSON);
  expect(stringsToTranslate).toEqual([
    { text: "Item 2", keys: ["defaultJson.choices.1.text"] },
    { text: "Column 1", keys: ["defaultJson.matrixColumns.0.title"] }
  ]);
  utils.translateStrings = (locale: string, stringsToTranslate: IStringToTranslate[], onComplete: () => void) => {
    stringsToTranslate.forEach(item => {
      item.translation = item.text + "-" + locale;
    });
    onComplete();
  };
  let res = "";
  utils.translateText(translationText, englishJSON, (newText: string) => {
    res = newText;
  }, "test.ts", []);

  expect(res).toEqual(`
export var loc = {
  // "aa"
  a: "a1",
  defaultJson: {
    choices: [
      {
        value: "item1",
        // "Item 1"
        text: "Article 1"
      },
      {
        value: "item2",
        // [Auto-translated] "Item 2"
        text: "Item 2-fr"
      }
    ],
    matrixColumns: [
      {
        name: "column1",
        // [Auto-translated] "Column 1"
        title: "Column 1-fr"
      }
    ]
  }
};
setupLocale({ localeCode: "fr", strings: loc });
`);
  expect(utils.getStringsToTranslate(res, englishJSON)).toEqual([]);
});
test("Remove an array item in english", (): any => {
  const englishJSON = {
    defaultJson: {
      choices: [{ value: "item1", text: "Item 1" }]
    }
  };
  const translationText = `
export var loc = {
  defaultJson: {
    choices: [{ value: "item1", text: "Article 1" }, { value: "item2", text: "Article 2" }]
  }
};
setupLocale({ localeCode: "fr", strings: loc });
`;
  const utils = new LocalizationUtils();
  expect(utils.updateTranslatedText(translationText, englishJSON)).toEqual(`
export var loc = {
  defaultJson: {
    choices: [{ value: "item1", text: "Article 1" }]
  }
};
setupLocale({ localeCode: "fr", strings: loc });
`);
});

// survey-core's expressionFunctions: left out by the library, translated by the creator.

const coreEnglishText = `export var englishStrings = {
  // [Do not translate] Placeholder symbol.
  maskPlaceholder: "_",
  completeText: "Complete",
  expressionFunctions: {
    age: {
      description: "Calculates the number of full years since a birth date.",
      params: {
        birthdate: "The date of birth."
      }
    },
    iif: {
      // [Do not translate] Code.
      description: "iif(cond, a, b)",
      params: {
        condition: "A condition.",
        valueIfTrue: "The value if true."
      }
    }
  }
};
`;
const creatorEnglishText = `export var enStrings = {
  ed: {
    save: "Save",
    cancel: "Cancel"
  }
};
`;
const germanText = `export var germanTranslation = {
  ed: {
    save: "Speichern",
    // [Auto-translated] "Cancel"
    cancel: "Abbrechen"
  }
};

setupLocale({ localeCode: "de", strings: germanTranslation });
`;
const creatorLocalization = "packages/survey-creator-core/src/localization";
const coreLocalization = "packages/survey-core/src/localization";

const tempRoots: Array<string> = [];
afterAll(() => {
  tempRoots.forEach(dir => rmSync(dir, { recursive: true, force: true }));
});
function writeText(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text, "utf8");
}
/** `<tmp>/survey-creator` and `<tmp>/survey-library`, the layout of a local checkout. */
function makeCheckouts(files: { creatorEnglish?: string, coreEnglish?: string | null, german?: string, coreFrench?: string } = {}) {
  const root = mkdtempSync(join(tmpdir(), "survey-utils-ef-"));
  tempRoots.push(root);
  const creatorRoot = join(root, "survey-creator");
  const libraryRoot = join(root, "survey-library");
  const creatorDir = join(creatorRoot, creatorLocalization);
  const coreDir = join(libraryRoot, coreLocalization);
  writeText(join(creatorDir, "english.ts"), files.creatorEnglish ?? creatorEnglishText);
  writeText(join(creatorDir, "german.ts"), files.german ?? germanText);
  if (files.coreEnglish !== null) writeText(join(coreDir, "english.ts"), files.coreEnglish ?? coreEnglishText);
  if (files.coreFrench !== undefined) writeText(join(coreDir, "french.ts"), files.coreFrench);
  return { root, creatorRoot, libraryRoot, creatorDir, coreDir };
}
/** Every file under `dir`, path -> text, to check a failed run wrote nothing. */
function snapshot(dir: string): Record<string, string> {
  const res: Record<string, string> = {};
  const walk = (current: string) => readdirSync(current).forEach(name => {
    const file = join(current, name);
    if (statSync(file).isDirectory()) walk(file);
    else res[file] = readFileSync(file, "utf8");
  });
  walk(dir);
  return res;
}
/** A translator that answers at once with `<text>-<locale>`, for the duration of one test. */
function fakeTranslator(): void {
  translateStringsSpy.mockImplementation((locale: string, strings: IStringToTranslate[], onComplete: () => void) => {
    strings.forEach(item => { item.translation = item.text + "-" + locale; });
    onComplete();
  });
}
const consoleSpies: Array<{ mockRestore(): void }> = [];
function silenceConsole(): { errors: Array<string> } {
  const res = { errors: <Array<string>>[] };
  consoleSpies.push(jest.spyOn(console, "log").mockImplementation(() => { }));
  consoleSpies.push(jest.spyOn(console, "error").mockImplementation((msg: any) => { res.errors.push(String(msg)); }));
  return res;
}
afterEach(() => {
  // The guard stays for the whole file; only a test's fake translator is undone.
  translateStringsSpy.mockImplementation(() => { throw new Error("network"); });
  setTranslationKey("");
  consoleSpies.splice(0).forEach(spy => spy.mockRestore());
});

test("library: expressionFunctions is not offered for translation and is removed from a locale file", () => {
  const { libraryRoot, coreDir } = makeCheckouts();
  const options = getTranslateOptions("library", libraryRoot);
  expect(options).toEqual({ excludeKeys: ["expressionFunctions"] });
  const english = getEnglishSource(coreDir, options);
  expect(Object.keys(english.json)).toEqual(["maskPlaceholder", "completeText"]);
  expect(english.comments.map(c => c.key)).toEqual(["maskPlaceholder"]);

  const french = `export var frenchSurveyStrings = {
  completeText: "Terminer",
  expressionFunctions: {
    age: {
      description: "Calcule l'âge."
    }
  }
};
setupLocale({ localeCode: "fr", strings: frenchSurveyStrings });
`;
  const utils = new LocalizationUtils();
  expect(utils.getStringsToTranslate(french, english.json, english.comments)).toEqual([]);
  expect(utils.updateTranslatedText(french, english.json)).toEqual(`export var frenchSurveyStrings = {
  completeText: "Terminer"
};
setupLocale({ localeCode: "fr", strings: frenchSurveyStrings });
`);
});

test("library: translateFiles removes expressionFunctions from a locale file without a request", () => {
  const { libraryRoot, coreDir } = makeCheckouts({ coreFrench: `export var frenchSurveyStrings = {
  maskPlaceholder: "_",
  completeText: "Terminer",
  expressionFunctions: {
    age: {
      description: "Calcule l'âge."
    }
  }
};
setupLocale({ localeCode: "fr", strings: frenchSurveyStrings });
` });
  silenceConsole();
  translateFiles(coreDir, getTranslateOptions("library", libraryRoot));
  expect(readFileSync(join(coreDir, "french.ts"), "utf8")).not.toContain("expressionFunctions");
  expect(readFileSync(join(coreDir, "english.ts"), "utf8")).toEqual(coreEnglishText);
});

test("creator: survey-core's expressionFunctions is merged last, with only its own comments", () => {
  const { creatorRoot, creatorDir, libraryRoot } = makeCheckouts();
  const options = getTranslateOptions("creator", creatorRoot);
  expect(options).toEqual({
    extraSection: { file: join(libraryRoot, coreLocalization, "english.ts"), key: "expressionFunctions" }
  });
  const english = getEnglishSource(creatorDir, options);
  expect(Object.keys(english.json)).toEqual(["ed", "expressionFunctions"]);
  expect(english.json.expressionFunctions.age.params.birthdate).toEqual("The date of birth.");
  // The [Do not translate] marker comes along under its key path; maskPlaceholder's does not.
  expect(english.comments).toEqual([
    { key: "expressionFunctions.iif.description", comment: "[Do not translate] Code.", position: "top" }
  ]);

  const strings = new LocalizationUtils().getStringsToTranslate(germanText, english.json, english.comments);
  expect(strings).toEqual([
    { text: "Calculates the number of full years since a birth date.", keys: ["expressionFunctions.age.description"] },
    { text: "The date of birth.", keys: ["expressionFunctions.age.params.birthdate"] },
    { text: "A condition.", keys: ["expressionFunctions.iif.params.condition"] },
    { text: "The value if true.", keys: ["expressionFunctions.iif.params.valueIfTrue"] }
  ]);
});

test("creator: translated expressionFunctions get [Auto-translated] comments; a second pass finds nothing", () => {
  const { creatorRoot, creatorDir } = makeCheckouts();
  const english = getEnglishSource(creatorDir, getTranslateOptions("creator", creatorRoot));
  const utils = new LocalizationUtils();
  utils.translateStrings = (locale: string, strings: IStringToTranslate[], onComplete: () => void) => {
    strings.forEach(item => { item.translation = item.text + "-" + locale; });
    onComplete();
  };
  let res = "";
  utils.translateText(germanText, english.json, (text: string) => { res = text; }, "german.ts", english.comments);
  expect(res).toEqual(`export var germanTranslation = {
  ed: {
    // "Save"
    save: "Speichern",
    // [Auto-translated] "Cancel"
    cancel: "Abbrechen"
  },
  expressionFunctions: {
    age: {
      // [Auto-translated] "Calculates the number of full years since a birth date."
      description: "Calculates the number of full years since a birth date.-de",
      params: {
        // [Auto-translated] "The date of birth."
        birthdate: "The date of birth.-de"
      }
    },
    iif: {
      params: {
        // [Auto-translated] "A condition."
        condition: "A condition.-de",
        // [Auto-translated] "The value if true."
        valueIfTrue: "The value if true.-de"
      }
    }
  }
};

setupLocale({ localeCode: "de", strings: germanTranslation });
`);
  expect(utils.getStringsToTranslate(res, english.json, english.comments)).toEqual([]);
});

test("creator: an up-to-date translation is kept, a stale one is offered again, a manual one is kept", () => {
  const { creatorRoot, creatorDir } = makeCheckouts();
  const english = getEnglishSource(creatorDir, getTranslateOptions("creator", creatorRoot));
  const german = `export var germanTranslation = {
  ed: {
    save: "Speichern",
    cancel: "Abbrechen"
  },
  expressionFunctions: {
    age: {
      // [Auto-translated] "Calculates the number of full years since a birth date."
      description: "Berechnet das Alter.",
      params: {
        // [Auto-translated] "The old date of birth."
        birthdate: "Das alte Geburtsdatum."
      }
    },
    iif: {
      params: {
        condition: "Eine Bedingung (manuell).",
        valueIfTrue: "Der Wert, wenn wahr."
      }
    }
  }
};
setupLocale({ localeCode: "de", strings: germanTranslation });
`;
  expect(new LocalizationUtils().getStringsToTranslate(german, english.json, english.comments)).toEqual([
    { text: "The date of birth.", keys: ["expressionFunctions.age.params.birthdate"] }
  ]);
});

test("creator: translateFiles writes the section into the locale files, not into english.ts", () => {
  const { creatorRoot, creatorDir } = makeCheckouts();
  silenceConsole();
  fakeTranslator();
  translateFiles(creatorDir, getTranslateOptions("creator", creatorRoot));
  const german = readFileSync(join(creatorDir, "german.ts"), "utf8");
  expect(german).toContain(`    age: {
      // [Auto-translated] "Calculates the number of full years since a birth date."
      description: "Calculates the number of full years since a birth date.-de",`);
  expect(readFileSync(join(creatorDir, "english.ts"), "utf8")).toEqual(creatorEnglishText);
});

describe("creator: the run fails and writes nothing", () => {
  const cases: Array<[string, { creatorEnglish?: string, coreEnglish?: string | null }, RegExp]> = [
    ["survey-core's english.ts is missing", { coreEnglish: null }, /survey-core's english\.ts not found: .*\n.*--library-path/],
    ["the section is missing", { coreEnglish: `export var englishStrings = {\n  completeText: "Complete"\n};\n` },
      /has no "expressionFunctions" section/],
    ["the section is empty", { coreEnglish: `export var englishStrings = {\n  expressionFunctions: {}\n};\n` },
      /has no "expressionFunctions" section/],
    ["the section is not an object", { coreEnglish: `export var englishStrings = {\n  expressionFunctions: "x"\n};\n` },
      /has no "expressionFunctions" section/],
    ["the creator's english.ts has the key", {
      creatorEnglish: `export var enStrings = {\n  ed: { save: "Save" },\n  expressionFunctions: { age: { description: "Age" } }\n};\n`
    }, /english\.ts has a "expressionFunctions" key/],
  ];
  cases.forEach(([name, files, message]) => {
    test(name, () => {
      const { root, creatorRoot } = makeCheckouts(files);
      const before = snapshot(root);
      const console = silenceConsole();
      fakeTranslator();
      setTranslationKey("test-key");
      expect(runTranslate(["creator", "--path", creatorRoot])).toBe(1);
      expect(console.errors.join("\n")).toMatch(message);
      expect(snapshot(root)).toEqual(before);
    });
  });
  test("getEnglishSource throws EnglishSourceError for a missing extra file", () => {
    const { creatorDir, root } = makeCheckouts();
    expect(() => getEnglishSource(creatorDir, { extraSection: { file: join(root, "none.ts"), key: "expressionFunctions" } }))
      .toThrow(EnglishSourceError);
  });
});

test("--library-path is parsed, and is for the creator only", () => {
  expect(parseArgs(["creator", "--path", "a", "--library-path", "b"]))
    .toEqual({ product: "creator", path: "a", libraryPath: "b" });
  expect(() => parseArgs(["creator", "--library-path"])).toThrow(/--library-path needs a value/);
  expect(() => parseArgs(["library", "--library-path", "b"])).toThrow(TranslateUsageError);
  expect(() => parseArgs(["analytics", "--library-path", "b"])).toThrow(/creator only/);
});

test("the survey-library checkout defaults to the creator root's sibling, resolved first", () => {
  const base = resolve(tmpdir(), "checkouts");
  expect(libraryRootForCreator(join(base, "survey-creator"))).toEqual(join(base, "survey-library"));
  // The creator's own script runs from packages/survey-creator-core with --path ../..: dirname("../..") is "..".
  expect(libraryRootForCreator("../..")).toEqual(join(dirname(resolve("../..")), "survey-library"));
  expect(libraryRootForCreator(join(base, "survey-creator"), "lib")).toEqual(resolve("lib"));
});

test("runTranslate finds survey-library next to a relative --path, and --library-path overrides it", () => {
  const { creatorRoot, creatorDir, libraryRoot } = makeCheckouts();
  const cwd = process.cwd();
  silenceConsole();
  fakeTranslator();
  setTranslationKey("test-key");
  try {
    process.chdir(join(creatorRoot, "packages", "survey-creator-core"));
    expect(runTranslate(["creator", "--path", "../.."])).toBe(0);
  } finally {
    process.chdir(cwd);
  }
  expect(readFileSync(join(creatorDir, "german.ts"), "utf8")).toContain("expressionFunctions");

  const other = makeCheckouts({ coreEnglish: null });
  expect(existsSync(join(other.libraryRoot, coreLocalization, "english.ts"))).toBe(false);
  expect(runTranslate(["creator", "--path", other.creatorRoot, "--library-path", libraryRoot])).toBe(0);
  expect(readFileSync(join(other.creatorDir, "german.ts"), "utf8")).toContain("expressionFunctions");
});
