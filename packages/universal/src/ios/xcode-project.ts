/**
 * Xcode's own files for an app's project: which files it is made of and how it is built (`project.pbxproj`), and what "run"
 * means (a scheme). Xcode has no command that makes them, and the tools that do would be one more thing to install.
 *
 * The project is a list of objects, each with a number that the others know it by. The number is made of what the object is,
 * so the same app has the same project each time, and Xcode builds again only what changed.
 */
import { createHash } from 'node:crypto';

/** The version of Lynx, that of `android/app/build.gradle.kts`. */
export const LYNX_VERSION = '4.3.0';
const LYNX_PACKAGE = 'https://github.com/lynx-family/lynx-spm.git';

/** What the app uses of it: itself, what loads pictures, and its larger elements. */
const LYNX_PRODUCTS = ['Lynx-Framework', 'LynxService-Image', 'XElement-SVG'];

export interface XcodeProject {
  /** The name of the project, and of the app's file: letters, digits, `.`, `_` and `-`. */
  readonly name: string;
  /** The app's id: `com.yourcompany.myapp`. */
  readonly id: string;
  /** The files it is made of, by their paths from the project's folder. */
  readonly sources: readonly string[];
  /** What goes into the app as it is: files, folders with all that is in them, and the pictures and colors (`.xcassets`). */
  readonly resources: readonly string[];
  /** The team of the Apple account that signs it, for a real iPhone. */
  readonly team: string | undefined;
}

/** The project's files, by their paths from its folder. */
export function xcodeProject(project: XcodeProject): Map<string, string> {
  const folder = `${project.name}.xcodeproj`;
  return new Map([
    [`${folder}/project.pbxproj`, projectFile(project)],
    [`${folder}/xcshareddata/xcschemes/${project.name}.xcscheme`, scheme(project.name)],
  ]);
}

/** The number of an object, by what it is. */
function numberOf(what: string): string {
  return createHash('sha256').update(what).digest('hex').slice(0, 24).toUpperCase();
}

const APP = numberOf('target');

type Value = string | readonly Value[] | { readonly [key: string]: Value };

function projectFile({ name, id, sources, resources, team }: XcodeProject): string {
  const objects: Record<string, Value> = {};
  /** Put an object in the list, and give its number. */
  const add = (what: string, object: Record<string, Value>): string => {
    objects[numberOf(what)] = object;
    return numberOf(what);
  };

  const files = [...sources, ...resources, 'Info.plist'];
  const inPhase = (path: string) => add(`build ${path}`, { isa: 'PBXBuildFile', fileRef: numberOf(`file ${path}`) });
  for (const path of files) {
    add(`file ${path}`, { isa: 'PBXFileReference', lastKnownFileType: kindOf(path), path: path.split('/').at(-1)!, sourceTree: '<group>' });
  }
  const app = add('app', { isa: 'PBXFileReference', explicitFileType: 'wrapper.application', includeInIndex: '0', path: `${name}.app`, sourceTree: 'BUILT_PRODUCTS_DIR' });

  const lynx = add('lynx', { isa: 'XCRemoteSwiftPackageReference', repositoryURL: LYNX_PACKAGE, requirement: { kind: 'exactVersion', version: LYNX_VERSION } });
  const products = LYNX_PRODUCTS.map((product) => add(`product ${product}`, { isa: 'XCSwiftPackageProductDependency', package: lynx, productName: product }));

  const phase = (isa: string, buildFiles: readonly string[]) => add(isa, { isa, buildActionMask: '2147483647', files: buildFiles, runOnlyForDeploymentPostprocessing: '0' });
  const phases = [
    // Xcode finds the headers by their names. Only these are for the compiler.
    phase('PBXSourcesBuildPhase', sources.filter((path) => /\.(?:swift|m)$/.test(path)).map(inPhase)),
    phase('PBXFrameworksBuildPhase', products.map((product, index) => add(`link ${LYNX_PRODUCTS[index]}`, { isa: 'PBXBuildFile', productRef: product }))),
    phase('PBXResourcesBuildPhase', resources.map(inPhase)),
  ];

  const settings = (of: string, debug: Record<string, Value>, release: Record<string, Value>) => {
    const one = (kind: string, buildSettings: Record<string, Value>) => add(`${of} ${kind}`, { isa: 'XCBuildConfiguration', name: kind, buildSettings });
    return add(`${of} settings`, {
      isa: 'XCConfigurationList',
      buildConfigurations: [one('Debug', debug), one('Release', release)],
      defaultConfigurationIsVisible: '0',
      defaultConfigurationName: 'Release',
    });
  };

  add('target', {
    isa: 'PBXNativeTarget',
    buildConfigurationList: settings('target', appSettings(id, team), appSettings(id, team)),
    buildPhases: phases,
    buildRules: [],
    dependencies: [],
    name,
    packageProductDependencies: products,
    productName: name,
    productReference: app,
    productType: 'com.apple.product-type.application',
  });

  const root = add('project', {
    isa: 'PBXProject',
    attributes: { BuildIndependentTargetsInParallel: 'YES', LastUpgradeCheck: '2600' },
    buildConfigurationList: settings('project', { ...EVERYWHERE, ...DEBUG }, { ...EVERYWHERE, ...RELEASE }),
    compatibilityVersion: 'Xcode 14.0',
    developmentRegion: 'en',
    hasScannedForEncodings: '0',
    knownRegions: ['en', 'Base'],
    mainGroup: groups(files, app, add),
    packageReferences: [lynx],
    productRefGroup: numberOf('folder Products'),
    projectDirPath: '',
    projectRoot: '',
    targets: [APP],
  });

  return `// !$*UTF8*$!\n${written({ archiveVersion: '1', classes: {}, objectVersion: '56', objects, rootObject: root }, '')}\n`;
}

/** The folders as Xcode shows them, the ones of the files. Gives the number of the outermost. */
function groups(files: readonly string[], app: string, add: (what: string, object: Record<string, Value>) => string): string {
  const inside = new Map<string, Set<string>>([['', new Set()]]);
  for (const path of files) {
    let within = '';
    for (const part of path.split('/').slice(0, -1)) {
      const folder = within === '' ? part : `${within}/${part}`;
      inside.get(within)!.add(numberOf(`folder ${folder}`));
      if (!inside.has(folder)) {
        inside.set(folder, new Set());
      }
      within = folder;
    }
    inside.get(within)!.add(numberOf(`file ${path}`));
  }

  for (const [folder, children] of inside) {
    if (folder !== '') {
      add(`folder ${folder}`, { isa: 'PBXGroup', children: [...children], path: folder.split('/').at(-1)!, sourceTree: '<group>' });
    }
  }
  const built = add('folder Products', { isa: 'PBXGroup', children: [app], name: 'Products', sourceTree: '<group>' });
  return add('folder', { isa: 'PBXGroup', children: [...inside.get('')!, built], sourceTree: '<group>' });
}

/** What Xcode calls each kind of file. */
function kindOf(path: string): string {
  const kinds: Readonly<Record<string, string>> = {
    swift: 'sourcecode.swift',
    m: 'sourcecode.c.objc',
    h: 'sourcecode.c.h',
    js: 'sourcecode.javascript',
    plist: 'text.plist.xml',
    xcassets: 'folder.assetcatalog',
    xcprivacy: 'text.xml',
  };
  // Without an ending it is a folder, which goes in with its name and all that is in it.
  return kinds[path.split('.').at(-1)!] ?? 'folder';
}

/** How the app itself is built. */
function appSettings(id: string, team: string | undefined): Record<string, Value> {
  return {
    ASSETCATALOG_COMPILER_APPICON_NAME: 'AppIcon',
    CODE_SIGN_STYLE: 'Automatic',
    ...(team === undefined ? {} : { DEVELOPMENT_TEAM: team }),
    INFOPLIST_FILE: 'Info.plist',
    // Lynx comes with the app, in this folder of it.
    LD_RUNPATH_SEARCH_PATHS: ['$(inherited)', '@executable_path/Frameworks'],
    // Lynx's elements tell of themselves as they load, and nothing in the app names them.
    OTHER_LDFLAGS: ['$(inherited)', '-ObjC'],
    PRODUCT_BUNDLE_IDENTIFIER: id,
    // One name whatever the app is called, which may be that of something in it.
    PRODUCT_MODULE_NAME: 'Host',
    PRODUCT_NAME: '$(TARGET_NAME)',
    SWIFT_OBJC_BRIDGING_HEADER: 'App/ForSwift.h',
    TARGETED_DEVICE_FAMILY: '1,2',
  };
}

const EVERYWHERE: Record<string, Value> = {
  ALWAYS_SEARCH_USER_PATHS: 'NO',
  CLANG_ENABLE_MODULES: 'YES',
  CLANG_ENABLE_OBJC_ARC: 'YES',
  CLANG_ENABLE_OBJC_WEAK: 'YES',
  COPY_PHASE_STRIP: 'NO',
  ENABLE_STRICT_OBJC_MSGSEND: 'YES',
  GCC_C_LANGUAGE_STANDARD: 'gnu11',
  GCC_NO_COMMON_BLOCKS: 'YES',
  IPHONEOS_DEPLOYMENT_TARGET: '15.0',
  SDKROOT: 'iphoneos',
  SWIFT_VERSION: '5.0',
};
const DEBUG: Record<string, Value> = {
  DEBUG_INFORMATION_FORMAT: 'dwarf',
  ENABLE_TESTABILITY: 'YES',
  GCC_OPTIMIZATION_LEVEL: '0',
  GCC_PREPROCESSOR_DEFINITIONS: ['$(inherited)', 'DEBUG=1'],
  ONLY_ACTIVE_ARCH: 'YES',
  SWIFT_ACTIVE_COMPILATION_CONDITIONS: 'DEBUG',
  SWIFT_OPTIMIZATION_LEVEL: '-Onone',
};
const RELEASE: Record<string, Value> = {
  DEBUG_INFORMATION_FORMAT: 'dwarf-with-dsym',
  ENABLE_NS_ASSERTIONS: 'NO',
  SWIFT_COMPILATION_MODE: 'wholemodule',
  SWIFT_OPTIMIZATION_LEVEL: '-O',
  VALIDATE_PRODUCT: 'YES',
};

/** A value as a project's file has it: `{ name = "value"; }` and `( "one", "two" )`. */
function written(value: Value, indent: string): string {
  if (typeof value === 'string') {
    return `"${value.replace(/["\\]/g, (mark) => `\\${mark}`)}"`;
  }
  const deeper = `${indent}\t`;
  if (Array.isArray(value)) {
    return value.length === 0 ? '()' : `(\n${(value as readonly Value[]).map((one) => `${deeper}${written(one, deeper)},\n`).join('')}${indent})`;
  }
  const entries = Object.entries(value).map(([key, one]) => `${deeper}${/^\w+$/.test(key) ? key : `"${key}"`} = ${written(one, deeper)};\n`);
  return `{\n${entries.join('')}${indent}}`;
}

/** What Xcode's "Run" does, and `xcodebuild -scheme`. */
function scheme(name: string): string {
  const app = `<BuildableReference BuildableIdentifier="primary" BlueprintIdentifier="${APP}" BuildableName="${name}.app" BlueprintName="${name}" ReferencedContainer="container:${name}.xcodeproj" />`;
  const runs = `<BuildableProductRunnable runnableDebuggingMode="0">${app}</BuildableProductRunnable>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<Scheme LastUpgradeVersion="2600" version="1.3">
  <BuildAction parallelizeBuildables="YES" buildImplicitDependencies="YES">
    <BuildActionEntries>
      <BuildActionEntry buildForTesting="YES" buildForRunning="YES" buildForProfiling="YES" buildForArchiving="YES" buildForAnalyzing="YES">
        ${app}
      </BuildActionEntry>
    </BuildActionEntries>
  </BuildAction>
  <LaunchAction buildConfiguration="Debug" launchStyle="0" useCustomWorkingDirectory="NO" debugDocumentVersioning="YES">
    ${runs}
  </LaunchAction>
  <ProfileAction buildConfiguration="Release" shouldUseLaunchSchemeArgsEnv="YES" useCustomWorkingDirectory="NO" debugDocumentVersioning="YES">
    ${runs}
  </ProfileAction>
  <ArchiveAction buildConfiguration="Release" revealArchiveInOrganizer="YES" />
</Scheme>
`;
}
