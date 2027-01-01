/**
 * The devtools' styles, inside their shadow root: the app's CSS cannot reach them, nor they the app. Colours and type
 * follow the website (`website/src/theme.auwla`).
 */
export const styles = `
:host { all: initial; }
* { box-sizing: border-box; }
[hidden] { display: none !important; }

.root {
  --ground: #faf8f4; --raised: #fdfcf9; --line: #e4d8cc; --edge: #d6c6b7; --soft: #f1e7dc;
  --ink: #33241e; --quiet: #4a3a32; --faint: #75635a; --accent: #a43812; --on-accent: #fff; --kind: #7a4a30;
  --warning: #8f5400; --bad: #b3261e; --bad-soft: #fbeae7; --page: #2f6db3;
  --mono: "Geist Mono", ui-monospace, "Cascadia Code", "SFMono-Regular", Consolas, monospace;
  font: 13px/1.5 "Geist Variable", Geist, system-ui, sans-serif; color: var(--ink); -webkit-font-smoothing: antialiased;
}
@media (prefers-color-scheme: dark) {
  .root {
    --ground: #1e1814; --raised: #261f19; --line: #392e24; --edge: #4a3c30; --soft: #392e24;
    --ink: #f3ece3; --quiet: #ddd3c8; --faint: #ab9d91; --accent: #f2895c; --on-accent: #25150d; --kind: #f2b18f;
    --warning: #e8b04a; --bad: #ff9d8f; --bad-soft: #3b211c; --page: #6ea5e4;
  }
}

.mono { font-family: var(--mono); font-size: 12px; }
button { font: inherit; color: inherit; cursor: pointer; }
button:focus-visible, textarea:focus-visible, a:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
h1 { margin: 0; font-size: 17px; font-weight: 600; line-height: 1.3; letter-spacing: -.01em; overflow-wrap: anywhere; }
h2 { margin: 0 0 6px; font-size: 12px; font-weight: 600; color: var(--faint); }
pre { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.sub { font-size: 12px; color: var(--faint); }
.key { margin-left: 3px; font: 500 11px var(--mono); color: var(--faint); }

/* On the page: what is pointed at, selected, changed. */
.layer { position: fixed; inset: 0; pointer-events: none; z-index: 2147483645; }
.box { position: fixed; display: none; border-radius: 3px; }
.box.hover { border: 1.5px solid #a43812; background: rgb(164 56 18 / .05); }
.box.parent { border: 1px dashed #d08a6a; }
.box.selected { border: 2px solid #a43812; }
.box.pointed { border: 2px solid #2f6db3; background: rgb(47 109 179 / .12); }
.box.lit { border: 2px solid #c98a16; background: rgb(240 180 40 / .18); }
.box.review { border: 2px solid #2f6db3; background: rgb(47 109 179 / .1); }
.box.review.gone { border-style: dashed; background: rgb(47 109 179 / .05); }
.tag, .review-tag { position: fixed; display: none; padding: 2px 8px; border-radius: 6px; color: #fff; font: 500 11px/1.5 var(--mono); white-space: nowrap; }
.tag { gap: 6px; background: #a43812; }
.tag .dim { opacity: .8; }
.review-tag { max-width: 360px; overflow: hidden; text-overflow: ellipsis; background: #2f6db3; white-space: pre; }
.mark { position: fixed; display: none; align-items: center; justify-content: center; width: 20px; height: 20px; border-radius: 50%; background: #a43812; color: #fff; font: 600 11px var(--mono); box-shadow: 0 0 0 2px #fff; }

/* The card, in a corner. */
.launcher, .dock { position: fixed; z-index: 2147483646; border: 1px solid var(--line); background: var(--ground); color: var(--ink); box-shadow: 0 16px 40px -18px rgb(30 20 14 / .55); }
.launcher { display: flex; align-items: center; gap: 8px; height: 36px; padding: 0 12px 0 10px; border-radius: 18px; font-weight: 600; }
.leaf { width: 16px; height: 16px; fill: var(--accent); }
.dock { display: flex; flex-direction: column; max-width: calc(100vw - 32px); border-radius: 12px; overflow: hidden; }
.bottom { bottom: 16px; }
.top { top: 16px; }
.right { right: 16px; }
.left { left: 16px; }
.dock.top { flex-direction: column-reverse; }
.dock.held { cursor: grabbing; user-select: none; }

.bar { flex: none; display: flex; flex-direction: column; gap: 4px; padding: 8px; cursor: grab; user-select: none; }
.tip { padding: 0 6px; font-size: 12px; color: var(--quiet); }
.panel ~ .bar .tip { max-width: 384px; }
.tip a { margin-left: 8px; color: var(--accent); }
.tip .dot { display: inline-block; width: 8px; height: 8px; margin-right: 6px; border-radius: 50%; background: var(--accent); }
.toolbar { display: flex; align-items: center; gap: 4px; }
.space { flex: 1; min-width: 12px; }
.mode { height: 30px; padding: 0 10px; border: 0; border-radius: 8px; background: transparent; color: var(--quiet); font-weight: 500; }
.mode:hover { background: var(--soft); }
.mode[aria-pressed="true"] { background: var(--soft); color: var(--ink); }
.mode.observing { background: var(--accent); color: var(--on-accent); }
.mode.observing .key { color: inherit; }

.panel { display: flex; flex-direction: column; width: 400px; max-width: 100%; height: min(600px, calc(100vh - 116px)); border-bottom: 1px solid var(--line); }
.dock.top .panel { border-bottom: 0; border-top: 1px solid var(--line); }
.panel nav { flex: none; display: flex; gap: 2px; padding: 6px 8px 0; border-bottom: 1px solid var(--line); cursor: grab; user-select: none; }
.tab { padding: 6px 10px 8px; border: 0; border-bottom: 2px solid transparent; background: transparent; color: var(--quiet); }
.tab[aria-current="page"] { border-bottom-color: var(--accent); color: var(--ink); font-weight: 600; }
.tab.errors { margin-left: auto; color: var(--bad); font-weight: 600; }
.body { flex: 1; min-height: 0; padding: 14px; display: flex; flex-direction: column; gap: 16px; overflow: auto; overscroll-behavior: contain; }
.body > * { flex: none; }
.panel footer { flex: none; display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 14px; border-top: 1px solid var(--line); }
.copy { flex: none; height: 32px; padding: 0 12px; border: 0; border-radius: 8px; background: var(--accent); color: var(--on-accent); font-weight: 600; }
.copy .key { color: inherit; }

/* The parts in the report. */
.picks { flex: none; display: flex; flex-wrap: wrap; gap: 6px; padding: 10px 14px 0; }
.chip { display: flex; align-items: center; max-width: 100%; border: 1px solid var(--line); border-radius: 7px; background: var(--raised); font-size: 12px; }
.chip.here { border-color: var(--accent); }
.chip button { padding: 2px 6px; border: 0; background: transparent; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.chip button:last-child { flex: none; color: var(--faint); }
.number { color: var(--accent); font-weight: 600; }

/* A selected part. */
.heading { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; }
.title { min-width: 0; }
.crumbs { font-size: 11px; color: var(--faint); overflow-wrap: anywhere; }
.steps, .head-actions { flex: none; display: flex; gap: 4px; }
.small { flex: none; height: 28px; padding: 0 9px; border: 1px solid var(--edge); border-radius: 7px; background: var(--raised); color: var(--ink); font-size: 12px; font-weight: 500; }
.small:hover { background: var(--soft); }
.observe-now { margin-top: 8px; }
.at { max-width: 100%; padding: 0; border: 0; background: transparent; color: var(--faint); font: 11px/1.5 var(--mono); text-align: left; text-decoration: underline; text-decoration-color: var(--edge); text-underline-offset: 2px; overflow-wrap: anywhere; }
.at:hover { color: var(--accent); }
.ask { display: block; width: 100%; min-height: 52px; padding: 8px 10px; border: 1px solid var(--edge); border-radius: 8px; background: var(--raised); color: var(--ink); font: inherit; resize: vertical; }
.ask::placeholder { color: var(--faint); opacity: 1; }
.card { border: 1px solid var(--line); border-radius: 9px; background: var(--raised); font-size: 12px; }
.card > * { padding: 8px 10px; border-bottom: 1px solid var(--line); }
.card > :last-child { border-bottom: 0; }
.name-line { display: flex; align-items: baseline; gap: 6px; flex-wrap: wrap; }
.name { font-weight: 600; color: var(--accent); overflow-wrap: anywhere; }
.from { color: var(--faint); overflow-wrap: anywhere; }
.kind { flex: none; padding: 0 6px; border-radius: 5px; background: var(--soft); color: var(--kind); font-size: 11px; font-weight: 500; }
.target { display: grid; grid-template-columns: 1fr auto; gap: 0 12px; padding-top: 4px; color: var(--quiet); }
.target .now { max-width: 190px; text-align: right; overflow-wrap: anywhere; }
.target .at { grid-column: 1 / -1; }
.value { padding-top: 2px; overflow-wrap: anywhere; }
.unfold { padding: 0; border: 0; background: transparent; text-align: left; overflow-wrap: anywhere; }
.turned { color: var(--faint); }
.whole { max-height: 260px; margin-top: 4px; padding: 8px; border-radius: 6px; background: var(--ground); overflow: auto; }
.changer { display: flex; align-items: flex-start; gap: 10px; }
.changer:hover { background: var(--soft); }
.changer .what { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.html { overflow-wrap: anywhere; }
.kv { display: flex; justify-content: space-between; gap: 12px; }
.kv .mono { text-align: right; overflow-wrap: anywhere; }
.empty { padding: 12px; color: var(--faint); text-align: center; }
.empty .observe-now { display: block; margin: 12px auto 0; }

/* What was observed. */
.list-head { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
.problem { padding: 6px 8px; border-radius: 6px; background: var(--bad-soft); color: var(--bad); }
.problem + .problem { margin-top: 6px; }
.turn { display: flex; flex-direction: column; gap: 4px; }
.turn + .turn { padding-top: 14px; border-top: 1px solid var(--line); }
.turn.reviewed { padding: 10px; margin: 0 -10px; border: 0; border-radius: 9px; background: var(--raised); box-shadow: 0 0 0 1px var(--page); }
.turn-head { display: flex; align-items: baseline; gap: 8px; }
.turn-head .ms { flex: none; margin-left: auto; }
.trigger { min-width: 0; padding: 0; border: 0; background: transparent; font-weight: 600; text-align: left; overflow-wrap: anywhere; }
.trigger:hover { text-decoration: underline; text-underline-offset: 3px; }
.detail { overflow-wrap: anywhere; }
.turn > .at { align-self: flex-start; }
.timeline { margin: 6px 0 0; padding: 0; list-style: none; }
.step { display: flex; gap: 10px; padding-bottom: 8px; }
.step:last-child { padding-bottom: 0; }
.step .kind { align-self: flex-start; width: 58px; text-align: center; line-height: 18px; }
.step .what { flex: 1; display: flex; flex-direction: column; min-width: 0; overflow-wrap: anywhere; }
.step .call { font-weight: 600; }
.step.broken .kind { background: var(--bad-soft); color: var(--bad); }
.step.broken .outcome { color: var(--bad); }
.hint { color: var(--warning); font-size: 12px; }
.turn-foot { display: flex; gap: 14px; margin-top: 4px; }
.link { padding: 0; border: 0; background: transparent; color: var(--accent); font-size: 12px; text-decoration: underline; text-underline-offset: 3px; }
`;
