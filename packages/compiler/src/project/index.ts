/**
 * Compiling an app from its entries (`wiki/compiler/project.md`): the API a bundler plugin, a
 * command line or a test uses instead of collecting modules itself.
 */
export { createProject } from './project';
export type { CompiledProject, FailedProject, Project, ProjectBuild, ProjectOptions, ProjectUpdate } from './project';
export { fileSystemHost, normalizeProjectPath, projectPath } from './host';
export type { ProjectHost } from './host';
export { editorLocation } from './editor';
export { isPlainPath, isSourcePath } from './collect';
export { initialPage } from './page';
/** What a build ships, by route, package and module, and its budget (`wiki/compiler/project.md`, "Build report"). */
export {
  BUILD_REPORT_FILE, buildReport, checkBudget, formatReport, formatSize, pageFiles, parseSize, readBundleFile,
} from './report';
export type {
  BuildBudget, BuildReport, BundleFile, EmittedModule, Load, ModuleBytes, ModuleShare, PackageShare, ReportInput, RouteReport, Size,
} from './report';
export { VERCEL_HANDLER, writeVercelOutput, writeVercelStaticOutput, type VercelOutputOptions, type VercelStaticOutputOptions } from './vercel';
export { clearBuiltServer, readBuiltServer, runStartChild, startBuiltServer, writeBuiltServer, type BuiltServer } from './start';
export {
  CLOUDFLARE_BUILD_OUTPUT, CLOUDFLARE_SPA_CONFIG, configureCloudflareProject, finishCloudflareBuild,
  hasCloudflareWebSockets, usesCloudflareBuildOutput, writeCloudflareStaticOutput,
} from './cloudflare';
export type { CloudflareProjectConfig, CloudflareProjectOptions, CloudflareStaticOutputOptions } from './cloudflare';
export {
  detectDeployTarget, hasWranglerConfig, isDeployTarget, planDeployCommand, prepareSpaDeployOutput,
  requireDeployTarget, runDeploy,
} from './deploy';
export type { DeployCommand, DeployOptions, DeployTarget } from './deploy';
export { COMPILER_DIAGNOSTIC_CODE, COMPILER_DIAGNOSTIC_SOURCE, diagnoseModules } from './diagnose';
export type { CompilerDiagnostic } from './diagnose';
export { isStylesheetPath } from './stylesheets';
/** Native packages, which the project compiles as its own source (`wiki/compiler/linking.md`). */
export { nativePackageResolver, nativePackages } from './packages/native';
export type { LinkedImport, NativePackageResolver, NativePackages } from './packages/native';
export { writeLinkedTypes } from './packages/linked-types';
export { packageLibrary } from './packages/package';
export type { PackageOptions } from './packages/package';
export { publicEntries, readLibraryConfig } from './packages/library-config';
export type { LibraryConfig, PublicEntry } from './packages/library-config';
/** The paths a relative import may name, as the compiler probes them: a bundler plugin finds generated modules with it. */
export { importCandidates } from '../core/resolve/imports';
