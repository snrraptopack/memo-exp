/**
 * The devtools' styles, inside their shadow root: the app's CSS cannot reach them, nor they the
 * app. Colours and type follow the website (`website/src/theme.auwla`), as the approved design
 * does (`wiki/devtools.md`).
 */
export const styles = `
:host { all: initial; }
* { box-sizing: border-box; }
.root { font: 13px/1.5 "Geist Variable", Geist, system-ui, sans-serif; color: #33241e; -webkit-font-smoothing: antialiased; }
.mono { font-family: "Geist Mono", ui-monospace, "Cascadia Code", "SFMono-Regular", Consolas, monospace; }
button { font: inherit; color: inherit; cursor: pointer; }
.launcher { position: fixed; right: 24px; bottom: 24px; display: flex; align-items: center; gap: 10px; height: 44px; padding: 0 14px 0 10px; border: 1px solid #e4d8cc; border-radius: 99px; background: #faf8f4; font-weight: 600; box-shadow: 0 12px 32px -14px rgb(51 36 30 / .45); z-index: 2147483646; }
.launcher .mono { font-weight: 400; color: #7a685e; }
.layer { position: fixed; inset: 0; pointer-events: none; z-index: 2147483645; }
.box { position: fixed; display: none; }
.box.hover { border: 1.5px solid #a43812; background: rgb(164 56 18 / .05); }
.box.parent { border: 1px dashed #d08a6a; }
.box.selected { border: 2px solid #a43812; }
.box.lit { border: 2px solid #c98a16; background: rgb(240 180 40 / .18); border-radius: 3px; }
.tag { position: fixed; display: none; gap: 6px; padding: 2px 8px; border-radius: 6px; background: #a43812; color: #fff; font: 500 11px "Geist Mono", ui-monospace, monospace; white-space: nowrap; }
.tag .dim { opacity: .75; }
.toolbar { position: fixed; top: 16px; left: 50%; transform: translateX(-50%); display: flex; align-items: center; gap: 6px; padding: 4px; border: 1px solid #e4d8cc; border-radius: 11px; background: #faf8f4; box-shadow: 0 12px 32px -18px rgb(51 36 30 / .4); z-index: 2147483646; }
.toolbar .mode { height: 32px; padding: 0 10px; border: 0; border-radius: 8px; background: transparent; color: #4a3a32; }
.toolbar .mode[aria-pressed="true"] { background: #fdfcf9; color: #33241e; font-weight: 500; box-shadow: 0 1px 2px rgb(51 36 30 / .14); }
.toolbar .key, .tip .key { font: 500 11px "Geist Mono", ui-monospace, monospace; }
.toolbar .key { color: #7a685e; }
.toolbar .mode.recording { background: #a43812; color: #fff; font-weight: 500; }
.toolbar .mode.recording .key { color: rgb(255 255 255 / .75); }
.tip .dot { display: inline-block; width: 8px; height: 8px; margin-right: 8px; border-radius: 50%; background: #f2895c; }
.turn { display: flex; flex-direction: column; gap: 4px; }
.turn-head { display: flex; justify-content: space-between; gap: 12px; font-weight: 600; }
.events { display: flex; flex-wrap: wrap; gap: 4px; }
.chip { padding: 0 6px; border: 1px solid #e4d8cc; border-radius: 5px; background: #faf8f4; font-size: 11px; color: #4a3a32; }
.panel nav { cursor: grab; user-select: none; }
.panel.floating { right: auto; bottom: auto; height: min(640px, calc(100vh - 32px)); border: 1px solid #e4d8cc; border-radius: 12px; box-shadow: 0 18px 48px -20px rgb(51 36 30 / .5); overflow: hidden; }
.mark { position: fixed; display: none; align-items: center; justify-content: center; width: 20px; height: 20px; border-radius: 50%; background: #a43812; color: #fff; font: 600 11px "Geist Mono", ui-monospace, monospace; box-shadow: 0 0 0 2px #fff, 0 4px 10px -2px rgb(51 36 30 / .5); }
.hint { color: #9a5b00; font-size: 12px; }
.changer { display: flex; align-items: center; gap: 10px; padding: 8px 10px; border-bottom: 1px solid #e4d8cc; }
.changer:last-child { border-bottom: 0; }
.changer .what { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.pin { flex: none; display: flex; align-items: center; justify-content: center; width: 20px; height: 20px; border-radius: 50%; background: #a43812; color: #fff; font: 600 11px "Geist Mono", ui-monospace, monospace; }
.do, .record-now { flex: none; height: 28px; padding: 0 10px; border: 1px solid #d6c6b7; border-radius: 7px; background: #fdfcf9; font-weight: 500; }
.record-now { width: 100%; margin-top: 8px; height: 32px; background: #a43812; border-color: #a43812; color: #fff; }
.name-line { display: flex; align-items: baseline; gap: 6px; flex-wrap: wrap; }
.kind { flex: none; padding: 0 6px; border-radius: 5px; background: #f1e7dc; color: #7a4a30; font-size: 10px; font-weight: 600; letter-spacing: .04em; text-transform: uppercase; }
.from { color: #7a685e; }
.turn + .turn { padding-top: 14px; border-top: 1px solid #e4d8cc; }
.head-actions { display: flex; align-items: center; gap: 6px; }
.review-bar { position: sticky; top: -16px; z-index: 1; margin: -16px -16px 0; padding: 16px 16px 10px; display: flex; flex-direction: column; gap: 6px; background: #faf8f4; border-bottom: 1px solid #e4d8cc; }
.turn.reviewed { scroll-margin-top: 130px; }
.stepper { display: flex; align-items: center; gap: 6px; }
.stepper .track { flex: 1; display: flex; align-items: center; gap: 3px; min-width: 0; overflow-x: auto; padding: 4px 0; }
.tick { flex: none; width: 10px; height: 18px; padding: 0; border: 0; border-radius: 3px; background: #e4d8cc; }
.tick.here { background: #a43812; }
.turn .trigger { padding: 0; border: 0; background: transparent; font-weight: 600; text-align: left; }
.turn.reviewed { border-left: 3px solid #a43812; padding-left: 8px; }
.box.review { border: 2px solid #2f6db3; background: rgb(47 109 179 / .1); border-radius: 3px; }
.box.review.gone { border-style: dashed; background: rgb(47 109 179 / .05); }
.review-tag { position: fixed; display: none; padding: 2px 8px; border-radius: 6px; background: #2f6db3; color: #fff; font: 500 11px/1.5 "Geist Mono", ui-monospace, monospace; white-space: pre; }
.turns-head { display: flex; justify-content: space-between; align-items: center; }
.clear { height: 26px; padding: 0 10px; border: 1px solid #d6c6b7; border-radius: 7px; background: #fdfcf9; }
.timeline { margin: 0; padding: 0 0 0 4px; list-style: none; }
.step { position: relative; display: flex; gap: 10px; padding: 0 0 10px 16px; border-left: 2px solid #e4d8cc; }
.step:last-child { padding-bottom: 0; }
.step::before { content: ''; position: absolute; left: -6px; top: 4px; width: 10px; height: 10px; border-radius: 50%; background: #fdfcf9; border: 2px solid #a43812; box-sizing: border-box; }
.step .kind { align-self: flex-start; width: 64px; text-align: center; }
.step .what { display: flex; flex-direction: column; min-width: 0; }
.step .what .name { color: #a43812; font-weight: 600; }
.step .values { color: #7a685e; overflow-wrap: anywhere; }
.turn .line { display: flex; gap: 10px; padding: 6px 10px; border-bottom: 1px solid #e4d8cc; }
.turn .label { flex: none; width: 72px; color: #7a685e; }
.turn .change { padding: 6px 10px; border-bottom: 1px solid #e4d8cc; }
.turn .change:last-child, .turn .line:last-child { border-bottom: 0; }
.turn .change .name { font-weight: 600; color: #a43812; }
.turn .change .values { color: #7a685e; overflow-wrap: anywhere; }
.tip { position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%); display: flex; align-items: center; gap: 10px; padding: 10px 16px; border-radius: 99px; background: #33241e; color: #f4f1ea; box-shadow: 0 12px 32px -12px rgb(51 36 30 / .5); z-index: 2147483646; }
.tip .key { padding: 1px 6px; border-radius: 5px; background: rgb(244 241 234 / .18); }
.panel { position: fixed; top: 0; right: 0; bottom: 0; width: min(420px, 100vw); display: flex; flex-direction: column; background: #faf8f4; border-left: 1px solid #e4d8cc; box-shadow: -12px 0 32px -24px rgb(51 36 30 / .4); z-index: 2147483646; }
.panel nav { display: flex; gap: 4px; padding: 10px 12px 0; border-bottom: 1px solid #e4d8cc; }
.panel nav .tab { padding: 8px 10px; border: 0; border-bottom: 2px solid transparent; background: transparent; color: #4a3a32; }
.panel nav .tab[aria-current="page"] { color: #33241e; font-weight: 600; border-bottom-color: #a43812; }
.panel .body { padding: 16px; display: flex; flex-direction: column; gap: 16px; overflow: auto; }
.crumbs { display: flex; flex-wrap: wrap; gap: 4px; font-size: 11px; color: #7a685e; }
.crumbs .here { color: #a43812; }
h1 { margin: 0; font-size: 18px; font-weight: 600; letter-spacing: -.01em; }
h2 { margin: 0 0 6px; font-size: 11px; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; color: #7a685e; }
.sub { font-size: 12px; color: #7a685e; }
.editor-notice { margin-top: 8px; }
.editor-notice a { display: block; width: fit-content; margin-top: 4px; color: inherit; }
.card { border: 1px solid #e4d8cc; border-radius: 9px; background: #fdfcf9; font-size: 12px; }
.kv { display: flex; justify-content: space-between; gap: 12px; padding: 8px 10px; border-bottom: 1px solid #e4d8cc; }
.kv:last-child { border-bottom: 0; }
.kv .value { color: #4a3a32; text-align: right; overflow-wrap: anywhere; }
.read { padding: 8px 10px; border-bottom: 1px solid #e4d8cc; }
.read:last-child { border-bottom: 0; }
.read .name { font-weight: 600; color: #a43812; }
.target { display: flex; justify-content: space-between; gap: 12px; padding-top: 2px; color: #4a3a32; }
.target .now { flex: none; max-width: 50%; text-align: right; color: #7a685e; overflow-wrap: anywhere; }
.target .runs { color: #7a685e; overflow-wrap: anywhere; }
.empty { padding: 14px; color: #7a685e; text-align: center; }
.element { padding: 10px; line-height: 1.7; }
.element .attr { color: #a43812; }
.close { margin-left: auto; height: 28px; padding: 0 10px; border: 1px solid #d6c6b7; border-radius: 7px; background: #fdfcf9; }
.heading { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; }
.open { flex: none; height: 32px; padding: 0 12px; border: 1px solid #d6c6b7; border-radius: 7px; background: #fdfcf9; font-weight: 500; }
[hidden] { display: none !important; }
@media (prefers-color-scheme: dark) {
  .launcher, .toolbar, .panel { background: #1e1814; border-color: #33291f; color: #f3ece3; }
  .root { color: #f3ece3; }
  .card, .close, .open, .toolbar .mode[aria-pressed="true"] { background: #241d18; border-color: #33291f; color: #f3ece3; }
  .kv, .read { border-color: #33291f; }
  .target { color: #ddd3c8; }
  .target .now, .target .runs { color: #ab9d91; }
  .read .name { color: #f2895c; }
  .kv .value, .panel nav .tab, .toolbar .mode { color: #ddd3c8; }
  .sub, h2, .crumbs, .empty, .launcher .mono, .toolbar .key { color: #ab9d91; }
  .panel nav { border-color: #33291f; }
  .panel nav .tab[aria-current="page"] { color: #f3ece3; border-color: #f2895c; }
  .turn .line, .turn .change, .chip, .panel.floating, .step, .clear { border-color: #33291f; }
  .kind { background: #33291f; color: #f2b18f; }
  .tick { background: #33291f; }
  .review-bar { background: #1e1814; border-color: #33291f; }
  .tick.here { background: #f2895c; }
  .changer, .turn + .turn { border-color: #33291f; }
  .hint { color: #e8b04a; }
  .do { background: #241d18; border-color: #33291f; color: #f3ece3; }
  .clear, .step::before { background: #241d18; }
  .from, .step .values { color: #ab9d91; }
  .chip { background: #1e1814; color: #ddd3c8; }
  .turn .label, .turn .change .values { color: #ab9d91; }
  .turn .change .name { color: #f2895c; }
  .crumbs .here, .element .attr { color: #f2895c; }
}
`;
